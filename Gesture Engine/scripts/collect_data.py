"""Record real people doing an exercise, for training the workout model.

    python scripts/collect_data.py "PUSH UP" --person john
    python scripts/collect_data.py IDLE --person john --frames 400
    python scripts/collect_data.py CURL --person ana --camera webcam

Labels: the 7 camera classes the Training Plan uses (CRUNCH, CURL, LUNGE,
MOUNTAIN CLIMBER, PUSH UP, SIT UP, SQUAT) and IDLE (standing, walking,
stretching, resting between sets: anything that is not one of the 7).

Record each label with at least 2 different people, from where the gym
camera really is, so the model learns real bodies instead of cartoons.

Frames are processed exactly like the live engine (same pose model, frame
size, brightness fix, landmark smoothing and body rescaling), and only
frames where the joints the exercise needs are visible are kept. Rows are
appended to datasets/real_workout_dataset.csv with the person's name, so
scripts/train_model.py can test on people the model never saw.
Press Q to stop early; frames recorded so far are kept.
"""

import argparse
import csv
import os
import re
import sys
import time

ENGINE_DIR = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, ENGINE_DIR)
import env_loader  # noqa: E402,F401  (loads the camera URLs from Gesture Engine/.env)

os.environ.setdefault(
    "OPENCV_FFMPEG_CAPTURE_OPTIONS",
    "rtsp_transport;tcp|fflags;nobuffer|flags;low_delay|max_delay;500000|reorder_queue_size;0",
)

import cv2  # noqa: E402
import mediapipe as mp  # noqa: E402
from mediapipe.tasks import python as mp_python  # noqa: E402
from mediapipe.tasks.python import vision as mp_vision  # noqa: E402

from pose_features import (  # noqa: E402
    IDLE_LABEL,
    TRAIN_TORSO_FALLBACK,
    TRAINING_LABELS,
    joints_visible_for,
    landmarks_array,
    scaled_model_input,
)
from smoothing import LandmarkSmoother  # noqa: E402

DATASET_PATH = os.path.join(ENGINE_DIR, 'datasets', 'real_workout_dataset.csv')
# Same as the live engine (gesture_engine.py).
DETECTION_MAX_WIDTH = 1280
AI_MAX_FPS = float(os.getenv('AI_MAX_FPS', '10'))
COLUMNS = [f'{axis}{i}' for i in range(1, 34) for axis in 'xyzv'] + ['class_label', 'person']


def camera_url(source):
    """Camera to open: a source name from .env, a webcam index, or a URL/file."""
    names = {
        'cctv': os.getenv('CCTV_URL', ''),
        'cctv_2': os.getenv('CCTV_2_URL', ''),
        'cctv_3': os.getenv('CCTV_3_URL', ''),
        'phone': os.getenv('PHONE_CAMERA_URL', ''),
    }
    if source == 'webcam':
        return int(os.getenv('WEBCAM_INDEX', '0'))
    if source in names:
        if not names[source].strip():
            sys.exit(f"{source.upper()}_URL is not set in Gesture Engine/.env.")
        return names[source].strip()
    return int(source) if source.isdigit() else source


def open_camera(source):
    target = camera_url(source)
    if isinstance(target, int):
        cap = cv2.VideoCapture(target, cv2.CAP_DSHOW if sys.platform == 'win32' else cv2.CAP_ANY)
        cap.set(cv2.CAP_PROP_FRAME_WIDTH, int(os.getenv('WEBCAM_WIDTH', '1280')))
        cap.set(cv2.CAP_PROP_FRAME_HEIGHT, int(os.getenv('WEBCAM_HEIGHT', '720')))
    else:
        cap = cv2.VideoCapture(target, cv2.CAP_FFMPEG)
        cap.set(cv2.CAP_PROP_BUFFERSIZE, 1)
    if not cap.isOpened():
        sys.exit(f"Could not open camera '{source}'. Is it online? (For the CCTV, check its IP in .env.)")
    return cap


def make_pose_landmarker():
    model = os.getenv('POSE_MODEL', 'full').strip().lower()
    path = os.path.join(ENGINE_DIR, 'models', f'pose_landmarker_{model}.task')
    if not os.path.exists(path):
        path = os.path.join(ENGINE_DIR, 'models', 'pose_landmarker_lite.task')
    print(f"Pose model: {os.path.basename(path)}")
    return mp_vision.PoseLandmarker.create_from_options(
        mp_vision.PoseLandmarkerOptions(
            base_options=mp_python.BaseOptions(model_asset_path=path),
            running_mode=mp_vision.RunningMode.VIDEO,
            num_poses=1,  # one person is recorded at a time
            min_pose_detection_confidence=0.5,
            min_pose_presence_confidence=0.5,
            min_tracking_confidence=0.5,
        )
    )


def prepare(frame):
    """The frame as the live engine's skeleton loop sees it."""
    if frame.shape[1] > DETECTION_MAX_WIDTH:
        scale = DETECTION_MAX_WIDTH / frame.shape[1]
        frame = cv2.resize(frame, (0, 0), fx=scale, fy=scale)
    if frame[::4, ::4].mean() < 90:
        frame = cv2.convertScaleAbs(frame, alpha=1.2, beta=30)
    return frame


def draw(frame, points, status, color):
    height, width = frame.shape[:2]
    if points is not None:
        for start, end in mp.solutions.pose.POSE_CONNECTIONS:
            if points[start, 3] >= 0.5 and points[end, 3] >= 0.5:
                cv2.line(frame,
                         (int(points[start, 0] * width), int(points[start, 1] * height)),
                         (int(points[end, 0] * width), int(points[end, 1] * height)),
                         (255, 255, 255), 2)
    cv2.rectangle(frame, (0, 0), (width, 48), (24, 25, 33), cv2.FILLED)
    cv2.putText(frame, status, (12, 32), cv2.FONT_HERSHEY_DUPLEX, 0.8, color, 1)


def save(rows):
    os.makedirs(os.path.dirname(DATASET_PATH), exist_ok=True)
    new_file = not os.path.exists(DATASET_PATH)
    with open(DATASET_PATH, 'a', newline='', encoding='utf-8') as dataset:
        writer = csv.writer(dataset)
        if new_file:
            writer.writerow(COLUMNS)
        writer.writerows(rows)


def main():
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument('label', help=f"One of: {', '.join(TRAINING_LABELS)}")
    parser.add_argument('--person', required=True, help="Who is recording (letters, digits, - or _).")
    parser.add_argument('--frames', type=int, default=300, help="Frames to keep (default 300, ~30 s).")
    parser.add_argument('--camera', default=os.getenv('CAMERA_SOURCE', 'webcam').lower(),
                        help="cctv, cctv_2, cctv_3, phone, webcam, a webcam index or a video file.")
    parser.add_argument('--countdown', type=int, default=5, help="Seconds to get ready (default 5).")
    args = parser.parse_args()

    label = args.label.strip().upper()
    if label not in TRAINING_LABELS:
        sys.exit(f"Unknown label '{args.label}'. Use one of: {', '.join(TRAINING_LABELS)}")
    person = args.person.strip().lower()
    if not re.fullmatch(r'[a-z0-9_-]+', person):
        sys.exit("--person may only contain letters, digits, - and _.")

    cap = open_camera(args.camera)
    landmarker = make_pose_landmarker()
    smoother = LandmarkSmoother()
    rows = []
    start = time.monotonic()
    last_kept = 0.0
    print(f"Recording {label} for '{person}'. Get into view; recording starts in {args.countdown} s. Q stops.")

    try:
        while len(rows) < args.frames:
            ok, raw = cap.read()
            if not ok or raw is None:
                print("Camera stopped sending frames.")
                break
            frame = prepare(raw)
            now = time.monotonic()
            rgb = cv2.cvtColor(frame, cv2.COLOR_BGR2RGB)
            result = landmarker.detect_for_video(
                mp.Image(image_format=mp.ImageFormat.SRGB, data=rgb), int(now * 1000)
            )
            points = None
            if result.pose_landmarks:
                points = smoother(landmarks_array(result.pose_landmarks[0]), now)

            waiting = now - start < args.countdown
            if waiting:
                status, color = f"GET READY: {label} starts in {int(args.countdown - (now - start)) + 1}", (0, 215, 255)
            elif points is None:
                status, color = "NOBODY IN VIEW", (80, 80, 255)
            else:
                visible = label == IDLE_LABEL or joints_visible_for(label, points)
                row = scaled_model_input(points, TRAIN_TORSO_FALLBACK) if visible else None
                if row is None:
                    status, color = "BODY NOT FULLY VISIBLE - STEP INTO VIEW", (80, 80, 255)
                else:
                    status, color = f"RECORDING {label} ({person}): {len(rows)}/{args.frames}", (100, 255, 100)
                    # At most AI_MAX_FPS rows a second, like the live engine,
                    # so 300 frames cover ~30 s of real movement.
                    if now - last_kept >= 1.0 / AI_MAX_FPS:
                        rows.append([f'{value:.6f}' for value in row[0]] + [label, person])
                        last_kept = now

            draw(frame, points, status, color)
            cv2.imshow('Workout recorder', frame)
            if cv2.waitKey(1) & 0xFF in (ord('q'), ord('Q')):
                break
    finally:
        cap.release()
        cv2.destroyAllWindows()
        landmarker.close()

    if rows:
        save(rows)
        print(f"Saved {len(rows)} frames of {label} by '{person}' to {DATASET_PATH}")
    else:
        print("No frames saved. Make sure the whole body is in view.")


if __name__ == '__main__':
    main()
