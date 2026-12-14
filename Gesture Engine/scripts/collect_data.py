"""Record real people doing an exercise, for training the workout model.

    python scripts/collect_data.py "GOBLET SQUAT" --person john
    python scripts/collect_data.py "GOBLET SQUAT" --person john --view left
    python scripts/collect_data.py "GOBLET SQUAT" --person john --view left --redo
    python scripts/collect_data.py IDLE --person john --camera webcam

One session (one person, several exercises, every view, then training):

    python scripts/collect_data.py "DUMBBELL LATERAL RAISE" IDLE --person rodel --train
    python scripts/collect_data.py ALL --person rodel --train
    python scripts/collect_data.py NEW --person rodel   # only the exercises the camera does not check yet

Exercises run one after another with a longer pause (--rest, 20 s) when the
exercise changes. Views a person already finished are skipped, so running
the same command again after Q continues where it stopped. When a recording
finishes, the model is trained and the accuracy is written to reports\
(accuracy_report.csv, and one new row in accuracy_history.csv); not after Q,
and not with --no-train.

Labels: the 26 Training Plan exercises and IDLE (standing, walking,
stretching, resting between sets: anything that is not an exercise). The
camera checks some of them (pose_features.WORKOUT_CLASSES); the others
(pose_features.NEW_CLASSES) are recorded and trained, but the coach verifies
them until they are moved into WORKOUT_CLASSES. ALL records every label, NEW
only those others.

Each label is recorded from three sides, one after another: FRONT (facing the
camera), LEFT (left side of the body towards the camera) and RIGHT. The side
is read from the shoulders and only frames showing the right side are saved
(IDLE is not checked: people turn while resting). Record each label with at
least 2 different people, from where the gym camera really is.

Frames are processed exactly like the live engine (same pose model, frame
size, brightness fix, landmark smoothing and body rescaling), and only
frames where the joints the exercise needs are visible are kept. Rows are
appended to datasets/real_workout_dataset.csv with the person and the view,
so scripts/train_model.py can report the accuracy of each view on people the
model never saw. Each view is saved as soon as it is finished.
Press Q to stop early; frames recorded so far are kept.
"""

import argparse
import csv
import os
import re
import subprocess
import sys
import time

ENGINE_DIR = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, ENGINE_DIR)
import env_loader  # noqa: E402,F401  (loads the camera URLs from Gesture Engine/.env)
import camera_finder  # noqa: E402  (finds a CCTV whose IP changed, like the engine)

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
    NEW_CLASSES,
    TRAIN_TORSO_FALLBACK,
    TRAINING_LABELS,
    VIEWS,
    body_view,
    joints_visible_for,
    landmarks_array,
    scaled_model_input,
)
from smoothing import LandmarkSmoother  # noqa: E402

DATASET_PATH = os.path.join(ENGINE_DIR, 'datasets', 'real_workout_dataset.csv')
# Same as the live engine (gesture_engine.py).
DETECTION_MAX_WIDTH = 1280
AI_MAX_FPS = float(os.getenv('AI_MAX_FPS', '10'))
COLUMNS = [f'{axis}{i}' for i in range(1, 34) for axis in 'xyzv'] + ['class_label', 'person', 'view', 'aspect']
VIEW_HELP = {
    'FRONT': 'FACE THE CAMERA',
    'LEFT': 'TURN: LEFT SIDE TO THE CAMERA',
    'RIGHT': 'TURN: RIGHT SIDE TO THE CAMERA',
}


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
        url = names[source].strip()
        if not url:
            sys.exit(f"{source.upper()}_URL is not set in Gesture Engine/.env.")
        if source.startswith('cctv'):
            # Same as the engine: when the CCTV's IP changed (another router,
            # a restart), find it by its MAC or its user name and password.
            mac = camera_finder.camera_macs(os.environ).get(source, '')
            url, note = camera_finder.resolve(url, mac)
            if note:
                print(f"[CAMERA] {source.upper()} {note}")
        return url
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


def recorded_frames(label, person, view):
    """How many frames this person already has for the label and view."""
    if not os.path.exists(DATASET_PATH):
        return 0
    with open(DATASET_PATH, newline='', encoding='utf-8') as dataset:
        return sum(
            (row['class_label'], row['person'], row['view']) == (label, person, view)
            for row in csv.DictReader(dataset)
        )


def remove_recorded(label, person, view):
    """Drop this person's earlier frames of the label and view (--redo)."""
    with open(DATASET_PATH, newline='', encoding='utf-8') as dataset:
        rows = list(csv.reader(dataset))
    kept = [row for row in rows if row[-4:-1] != [label, person, view]]
    temporary = DATASET_PATH + '.tmp'
    with open(temporary, 'w', newline='', encoding='utf-8') as dataset:
        csv.writer(dataset).writerows(kept)
    os.replace(temporary, DATASET_PATH)


def frame_problem(label, view, points, check_view=True):
    """Why this frame cannot be saved, or None."""
    if points is None:
        return "NOBODY IN VIEW"
    if label != IDLE_LABEL:
        if not joints_visible_for(label, points):
            return "BODY NOT FULLY VISIBLE - STEP INTO VIEW"
        if check_view:
            seen = body_view(points)
            if seen != view:
                return f"{VIEW_HELP[view]} (I see {seen or 'no shoulders'})"
    if scaled_model_input(points, TRAIN_TORSO_FALLBACK) is None:
        return "BODY NOT FULLY VISIBLE - STEP INTO VIEW"
    return None


def expand_label(item):
    """The labels one command-line word stands for: ALL (every exercise, then
    IDLE), NEW (the exercises the camera does not check yet) or one label."""
    name = item.strip().upper()
    if name == 'ALL':
        return TRAINING_LABELS
    if name == 'NEW':
        return NEW_CLASSES
    return (name,)


def session_plan(labels, person, view='all', redo=False, frames=300, recorded=None):
    """[(label, [views to record])] for one session, in the order given.

    labels may contain ALL or NEW (expand_label). Without --redo, views this
    person already finished are skipped, so a session that was stopped
    continues where it left off.
    """
    recorded = recorded or recorded_frames
    chosen = []
    for item in labels:
        for label in expand_label(item):
            if label not in TRAINING_LABELS:
                raise ValueError(f"Unknown label '{item}'. Use ALL, NEW or one of: {', '.join(TRAINING_LABELS)}")
            if label not in chosen:
                chosen.append(label)
    views = VIEWS if view == 'all' else (view.upper(),)
    plan = []
    for label in chosen:
        todo = [v for v in views if redo or view != 'all' or recorded(label, person, v) < frames]
        if todo:
            plan.append((label, todo))
    return plan


def record_view(cap, landmarker, clock_start, label, person, view, args, countdown=None):
    """Record one view; returns (rows, finished). finished is False after Q."""
    countdown = args.countdown if countdown is None else countdown
    smoother = LandmarkSmoother()
    rows = []
    start = time.monotonic()
    last_kept = 0.0
    print(f"\n{label} - {view}: {VIEW_HELP[view].lower()}. Starts in {countdown} s. Q stops.")
    while len(rows) < args.frames:
        ok, raw = cap.read()
        if not ok or raw is None:
            print("Camera stopped sending frames.")
            return rows, False
        frame = prepare(raw)
        now = time.monotonic()
        rgb = cv2.cvtColor(frame, cv2.COLOR_BGR2RGB)
        result = landmarker.detect_for_video(
            mp.Image(image_format=mp.ImageFormat.SRGB, data=rgb), int((now - clock_start) * 1000)
        )
        points = None
        if result.pose_landmarks:
            points = smoother(landmarks_array(result.pose_landmarks[0]), now)

        if now - start < countdown:
            left = int(countdown - (now - start)) + 1
            status, color = f"{view}: {VIEW_HELP[view]} - {label} in {left}", (0, 215, 255)
        else:
            problem = frame_problem(label, view, points, not args.no_view_check)
            if problem:
                status, color = problem, (80, 80, 255)
            else:
                status, color = f"RECORDING {label} {view} ({person}): {len(rows)}/{args.frames}", (100, 255, 100)
                # At most AI_MAX_FPS rows a second, like the live engine,
                # so 300 frames cover ~30 s of real movement.
                if now - last_kept >= 1.0 / AI_MAX_FPS:
                    row = scaled_model_input(points, TRAIN_TORSO_FALLBACK)
                    aspect = frame.shape[1] / frame.shape[0]
                    rows.append([f'{value:.6f}' for value in row[0]] + [label, person, view, f'{aspect:.4f}'])
                    last_kept = now

        draw(frame, points, status, color)
        cv2.imshow('Workout recorder', frame)
        if cv2.waitKey(1) & 0xFF in (ord('q'), ord('Q')):
            return rows, False
    return rows, True


def main():
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument('labels', nargs='+', metavar='label',
                        help=f"One or more of: {', '.join(TRAINING_LABELS)}; or ALL (every exercise, then IDLE) "
                             "or NEW (the exercises the camera does not check yet; none now).")
    parser.add_argument('--person', required=True, help="Who is recording (letters, digits, - or _).")
    parser.add_argument('--train', action='store_true',
                        help="Train even if nothing new was recorded (training runs by itself after a recording).")
    parser.add_argument('--no-train', action='store_true',
                        help="Do not train after recording (by default it trains, updating reports/ and the model).")
    parser.add_argument('--rest', type=int, default=20,
                        help="Seconds to get ready when the exercise changes (default 20).")
    parser.add_argument('--view', default='all', choices=['all'] + [view.lower() for view in VIEWS],
                        help="Side of the body the camera sees (default all three, one after another).")
    parser.add_argument('--redo', action='store_true',
                        help="Replace what this person already recorded for this label and view.")
    parser.add_argument('--no-view-check', action='store_true',
                        help="Save frames even if the side looks wrong (only if the check misjudges a pose).")
    parser.add_argument('--frames', type=int, default=300, help="Frames to keep per view (default 300, ~30 s).")
    parser.add_argument('--camera', default=os.getenv('CAMERA_SOURCE', 'webcam').lower(),
                        help="cctv, cctv_2, cctv_3, phone, webcam, a webcam index or a video file.")
    parser.add_argument('--countdown', type=int, default=8, help="Seconds to get ready per view (default 8).")
    args = parser.parse_args()

    person = args.person.strip().lower()
    if not re.fullmatch(r'[a-z0-9_-]+', person):
        sys.exit("--person may only contain letters, digits, - and _.")
    if args.view == 'all' and os.path.isfile(args.camera):
        sys.exit("A video file shows one side: add --view front, --view left or --view right.")
    try:
        plan = session_plan(args.labels, person, args.view, args.redo, args.frames)
    except ValueError as error:
        sys.exit(str(error))
    asked = {label for label, _ in plan}
    for item in args.labels:
        for label in expand_label(item):
            if label not in asked:
                print(f"'{person}' already recorded all views of {label}: skipped (use --redo to record again).")
    if not plan and not args.train:
        sys.exit("Nothing left to record.")
    if plan:
        print(f"\nSession for '{person}': " + ' -> '.join(
            f"{label} ({'/'.join(v.lower() for v in views)})" for label, views in plan))

    stopped = False
    if plan:
        cap = open_camera(args.camera)
        landmarker = make_pose_landmarker()
        clock_start = time.monotonic()
        try:
            for index, (label, views) in enumerate(plan):
                for view_index, view in enumerate(views):
                    # More time when a new exercise starts (change dumbbells).
                    countdown = args.rest if index and not view_index else None
                    rows, finished = record_view(
                        cap, landmarker, clock_start, label, person, view, args, countdown)
                    if rows:
                        if args.redo and recorded_frames(label, person, view):
                            remove_recorded(label, person, view)
                        save(rows)
                        print(f"Saved {len(rows)} frames of {label} {view} by '{person}'.")
                    else:
                        print(f"No frames saved for {label} {view}. Make sure the whole body is in view.")
                    if not finished:
                        stopped = True
                        break
                if stopped:
                    break
        finally:
            cap.release()
            cv2.destroyAllWindows()
            landmarker.close()

    print(f"\nRecorded by '{person}':")
    for label, _ in plan:
        print(f"  {label}: " + ', '.join(f"{view} {recorded_frames(label, person, view)}" for view in VIEWS))

    # After every finished recording the model is trained, so the accuracy in
    # reports\ (accuracy_report.csv, accuracy_history.csv) is always current.
    if args.train or (plan and not args.no_train):
        if stopped:
            print("\nSession stopped early (Q): not training. Run the same command again to continue.")
            return
        print("\nTraining the model and updating the accuracy in reports\\ ...")
        subprocess.run([sys.executable, os.path.join(ENGINE_DIR, 'scripts', 'train_model.py'), '--allow-small'],
                       check=False)


if __name__ == '__main__':
    main()
