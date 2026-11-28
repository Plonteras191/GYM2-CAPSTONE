"""Distance-independent pose input for the existing workout model.

The model (models/workout_model.pkl) was trained on 33 nose-relative joint
positions (x, y, z, visibility), mostly from large, near bodies. A person far
from the camera produces much smaller offsets, which the model reads as a
different pose. These helpers rescale each live body to the training data's
typical size, and add two checks the model cannot do itself: whether the
person is moving at all, and whether the joints an exercise needs are visible.
"""

import csv
import math
import os
import time
from collections import deque

import numpy as np

# MediaPipe pose landmark indices.
NOSE = 0
L_SHOULDER, R_SHOULDER = 11, 12
L_ELBOW, R_ELBOW = 13, 14
L_WRIST, R_WRIST = 15, 16
L_HIP, R_HIP = 23, 24
L_KNEE, R_KNEE = 25, 26
L_ANKLE, R_ANKLE = 27, 28

# The camera classes the gym's Training Plan uses: all 17 exercises in the
# library map to one of these (gestureClassFor in MemberProfileModal.jsx).
WORKOUT_CLASSES = ('CRUNCH', 'CURL', 'LUNGE', 'MOUNTAIN CLIMBER', 'PUSH UP', 'SIT UP', 'SQUAT')
# Recorded "not exercising" frames (standing, walking, resting). Never
# assigned, so the model can answer "none of the tasks".
IDLE_LABEL = 'IDLE'
TRAINING_LABELS = WORKOUT_CLASSES + (IDLE_LABEL,)

# Median torso length (mid-shoulder to mid-hip, normalized image units) of
# datasets/custom_workout_dataset.csv. Used when the CSV is not available.
# Rows recorded by scripts/collect_data.py are rescaled to this size.
TRAIN_TORSO_FALLBACK = 0.2206
MIN_VISIBILITY = 0.5
BODY_JOINTS = list(range(L_SHOULDER, L_ANKLE + 1))

# Joint pairs (left, right) each exercise needs. One side of each pair is
# enough, since side-on views hide the far side.
_LEGS = [(L_HIP, R_HIP), (L_KNEE, R_KNEE), (L_ANKLE, R_ANKLE)]
_ARMS = [(L_SHOULDER, R_SHOULDER), (L_ELBOW, R_ELBOW), (L_WRIST, R_WRIST)]
_CORE = [(L_SHOULDER, R_SHOULDER), (L_HIP, R_HIP), (L_KNEE, R_KNEE)]
REQUIRED_JOINTS = {
    'SQUAT': _LEGS,
    'LUNGE': _LEGS,
    'HIGH KNEE': _LEGS,
    'DEADLIFT': _LEGS + [(L_WRIST, R_WRIST)],
    'BURPEE': _LEGS + [(L_WRIST, R_WRIST)],
    'MOUNTAIN CLIMBER': _LEGS + [(L_WRIST, R_WRIST)],
    'CURL': _ARMS,
    'PUSH UP': _ARMS + [(L_HIP, R_HIP)],
    'PLANK': _ARMS + [(L_HIP, R_HIP)],
    'SIT UP': _CORE,
    'CRUNCH': _CORE,
    'RUSSIAN TWIST': _CORE,
}


def _value(point, name):
    value = getattr(point, name, None)
    return 0.0 if value is None else float(value)


def landmarks_array(landmarks):
    """33 landmarks -> (33, 4) array of x, y, z, visibility."""
    return np.array(
        [[_value(p, 'x'), _value(p, 'y'), _value(p, 'z'), _value(p, 'visibility')] for p in landmarks],
        dtype=np.float32,
    )


def load_train_torso(dataset_path):
    """Median torso length in the training CSV, or the built-in fallback."""
    try:
        lengths = []
        with open(dataset_path, newline='') as dataset_file:
            for row in csv.DictReader(dataset_file):
                # CSV columns are 1-based: landmark i is column i + 1.
                shoulder_x = (float(row['x12']) + float(row['x13'])) / 2
                shoulder_y = (float(row['y12']) + float(row['y13'])) / 2
                hip_x = (float(row['x24']) + float(row['x25'])) / 2
                hip_y = (float(row['y24']) + float(row['y25'])) / 2
                lengths.append(float(np.hypot(shoulder_x - hip_x, shoulder_y - hip_y)))
        if lengths:
            median = float(np.median(lengths))
            if median > 0:
                return median
    except (OSError, KeyError, ValueError):
        pass
    return TRAIN_TORSO_FALLBACK


def torso_length(points):
    """Mid-shoulder to mid-hip distance, or None if those joints are hidden."""
    torso = points[[L_SHOULDER, R_SHOULDER, L_HIP, R_HIP]]
    if (torso[:, 3] < MIN_VISIBILITY).any():
        return None
    shoulders = (points[L_SHOULDER, :2] + points[R_SHOULDER, :2]) / 2
    hips = (points[L_HIP, :2] + points[R_HIP, :2]) / 2
    length = float(np.linalg.norm(shoulders - hips))
    return length if length > 1e-4 else None


def scaled_model_input(points, train_torso):
    """Model input row (1, 132) with the body rescaled to the training size.

    Same layout as training: nose-relative x, y, z plus raw visibility.
    Returns None when the torso cannot be measured.
    """
    length = torso_length(points)
    if length is None:
        return None
    scale = float(np.clip(train_torso / length, 0.2, 20.0))
    relative = points[:, :3] - points[NOSE, :3]
    row = np.column_stack([relative * scale, points[:, 3]])
    return row.astype(np.float32).reshape(1, -1)


def joints_visible_for(exercise, points):
    """True if one side of every joint pair the exercise needs is visible."""
    pairs = REQUIRED_JOINTS.get(exercise)
    if not pairs:
        return True
    return all(max(points[left, 3], points[right, 3]) >= MIN_VISIBILITY for left, right in pairs)


def joint_angle(first, middle, last):
    """Angle in degrees at `middle` between the lines to `first` and `last`."""
    a = np.asarray(first, dtype=np.float64) - np.asarray(middle, dtype=np.float64)
    b = np.asarray(last, dtype=np.float64) - np.asarray(middle, dtype=np.float64)
    norm = np.linalg.norm(a) * np.linalg.norm(b)
    if norm < 1e-9:
        return None
    cosine = float(np.clip(np.dot(a, b) / norm, -1.0, 1.0))
    return math.degrees(math.acos(cosine))


def measured_angle(points, triples, aspect=1.0):
    """Angle of the better-seen side, or None if no side is fully visible.

    points: (33, 4) array of x, y, z, visibility with x and y normalized to
    the frame. aspect = frame width / height, so angles are measured in
    real proportions rather than the squashed normalized ones.
    """
    best = None
    for triple in triples:
        visibility = min(float(points[index, 3]) for index in triple)
        if visibility < MIN_VISIBILITY:
            continue
        if best is None or visibility > best[0]:
            best = (visibility, triple)
    if best is None:
        return None
    first, middle, last = (points[index, :2] * (aspect, 1.0) for index in best[1])
    return joint_angle(first, middle, last)


# Body position each exercise is done in. The model only sees one frame at a
# time, so on its own it can mistake, say, a curl for a push-up; these
# checks rule out classes whose body position does not fit.
HORIZONTAL_EXERCISES = {'PUSH UP', 'MOUNTAIN CLIMBER', 'PLANK'}
STRAIGHT_LEG_EXERCISES = {'PUSH UP', 'PLANK'}  # also tells them from lying sit-ups
UPRIGHT_EXERCISES = {'CURL', 'SQUAT', 'LUNGE'}
FLOOR_EXERCISES = {'SIT UP', 'CRUNCH', 'RUSSIAN TWIST'}
# Torso tilt from vertical, in degrees: 0 = standing straight, 90 = flat.
UPRIGHT_MAX_TILT = 50.0     # squats lean forward a little
HORIZONTAL_MIN_TILT = 55.0
FLOOR_SEATED_MIN_TILT = 35.0  # used when the feet are out of view
# Knee angle above which the legs count as straight (sit-ups and crunches
# are done with bent knees, push-ups with straight legs).
KNEES_BENT_MAX = 150.0
PUSH_UP_MIN_KNEE = 140.0
# How far the hips are above the feet, in torso lengths. On the floor they
# are about level; standing they are well above (about 1.6 standing
# straight, still about 0.8 at the bottom of a squat).
FLOOR_MAX_HIP_HEIGHT = 0.6
STANDING_MIN_HIP_HEIGHT = 0.45
_KNEES = ((L_HIP, L_KNEE, L_ANKLE), (R_HIP, R_KNEE, R_ANKLE))


def _visible(points, *indices):
    return all(points[index, 3] >= MIN_VISIBILITY for index in indices)


def torso_tilt(points, aspect=1.0):
    """Torso angle from vertical in degrees, or None if the torso is hidden."""
    if not _visible(points, L_SHOULDER, R_SHOULDER, L_HIP, R_HIP):
        return None
    scale = np.array([aspect, 1.0])
    shoulders = (points[L_SHOULDER, :2] + points[R_SHOULDER, :2]) / 2 * scale
    hips = (points[L_HIP, :2] + points[R_HIP, :2]) / 2 * scale
    dx, dy = shoulders - hips
    if abs(dx) < 1e-6 and abs(dy) < 1e-6:
        return None
    return math.degrees(math.atan2(abs(dx), abs(dy)))


def _hip_height(points, aspect):
    """How far the hips are above the feet, in torso lengths (None if unseen)."""
    sides = [(hip, ankle) for hip, ankle in ((L_HIP, L_ANKLE), (R_HIP, R_ANKLE))
             if _visible(points, hip, ankle)]
    if not sides:
        return None
    scale = np.array([aspect, 1.0])
    shoulders = (points[L_SHOULDER, :2] + points[R_SHOULDER, :2]) / 2 * scale
    hips = (points[L_HIP, :2] + points[R_HIP, :2]) / 2 * scale
    torso = float(np.linalg.norm(shoulders - hips))
    if torso < 1e-6:
        return None
    # Image y grows downwards, so "above" is ankle y minus hip y.
    return max(float(points[ankle, 1] - points[hip, 1]) for hip, ankle in sides) / torso


def posture_fits(exercise, points, aspect=1.0):
    """True if the body position fits the exercise (or cannot be judged).

    Push-ups and mountain climbers need the torso near horizontal (push-ups
    also straight legs); curls, squats and lunges need it near upright with
    the hips well above the feet; sit-ups and crunches need the hips on the
    floor with the knees bent. Exercises without a rule, and bodies whose
    torso is hidden, always fit: the visibility checks handle hidden joints.
    A rule whose joints are out of view is skipped, not failed.
    """
    exercise = str(exercise).upper()
    tilt = torso_tilt(points, aspect)
    if tilt is None:
        return True
    knee = measured_angle(points, _KNEES, aspect)
    hip_height = _hip_height(points, aspect)
    if exercise in HORIZONTAL_EXERCISES:
        if tilt < HORIZONTAL_MIN_TILT:
            return False
        return not (exercise in STRAIGHT_LEG_EXERCISES and knee is not None and knee < PUSH_UP_MIN_KNEE)
    if exercise in UPRIGHT_EXERCISES:
        if tilt > UPRIGHT_MAX_TILT:
            return False
        return hip_height is None or hip_height >= STANDING_MIN_HIP_HEIGHT
    if exercise in FLOOR_EXERCISES:
        if knee is not None and knee > KNEES_BENT_MAX:
            return False
        if hip_height is None:
            return tilt >= FLOOR_SEATED_MIN_TILT
        return hip_height <= FLOOR_MAX_HIP_HEIGHT
    return True


class MotionTracker:
    """How much a body moved over the last `window` seconds, in torso lengths.

    Motion is the mean of the three largest per-joint position ranges, so
    exercises that move only the arms (curls) still count as moving, while
    landmark jitter on a still body stays well below MOTION_MIN.
    """

    def __init__(self, window=1.5, min_span=0.8):
        self.window = window
        self.min_span = min_span
        self.samples = deque()

    def add(self, points, now=None):
        now = time.monotonic() if now is None else now
        length = torso_length(points)
        if length is None:
            return
        center = (points[L_HIP, :2] + points[R_HIP, :2]) / 2
        normalized = (points[BODY_JOINTS, :2] - center) / length
        visible = points[BODY_JOINTS, 3] >= MIN_VISIBILITY
        self.samples.append((now, normalized, visible))
        while self.samples and now - self.samples[0][0] > self.window:
            self.samples.popleft()

    def motion(self):
        """Motion in torso lengths, or None until enough history exists."""
        if len(self.samples) < 3 or self.samples[-1][0] - self.samples[0][0] < self.min_span:
            return None
        positions = np.stack([s[1] for s in self.samples])
        visible = np.stack([s[2] for s in self.samples]).all(axis=0)
        if not visible.any():
            return None
        ranges = np.linalg.norm(positions.max(axis=0) - positions.min(axis=0), axis=1)[visible]
        top = np.sort(ranges)[-3:]
        return float(top.mean())


# Plain names for the joint pairs, used to tell members what to bring into view.
BODY_PART_NAMES = {
    (L_SHOULDER, R_SHOULDER): 'shoulders',
    (L_ELBOW, R_ELBOW): 'arms',
    (L_WRIST, R_WRIST): 'hands',
    (L_HIP, R_HIP): 'hips',
    (L_KNEE, R_KNEE): 'legs',
    (L_ANKLE, R_ANKLE): 'feet',
}


def hidden_body_parts(exercises, points):
    """Body parts not visible for the exercise that is closest to checkable.

    For each exercise, lists the joint pairs it needs where neither side is
    visible; returns the shortest such list (the exercise the member is
    closest to showing), as plain names like ['legs', 'feet']. An empty list
    means at least one of the exercises can be checked.
    """
    best = None
    for exercise in exercises:
        pairs = REQUIRED_JOINTS.get(exercise, [])
        hidden = [
            BODY_PART_NAMES.get((left, right), 'body')
            for left, right in pairs
            if max(points[left, 3], points[right, 3]) < MIN_VISIBILITY
        ]
        if best is None or len(hidden) < len(best):
            best = hidden
    return list(dict.fromkeys(best or []))


def static_exercises_from_env():
    raw = os.getenv('STATIC_EXERCISES', 'PLANK')
    return {item.strip().upper() for item in raw.split(',') if item.strip()}
