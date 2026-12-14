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
L_EAR, R_EAR = 7, 8
L_SHOULDER, R_SHOULDER = 11, 12
L_ELBOW, R_ELBOW = 13, 14
L_WRIST, R_WRIST = 15, 16
L_HIP, R_HIP = 23, 24
L_KNEE, R_KNEE = 25, 26
L_ANKLE, R_ANKLE = 27, 28
L_FOOT_INDEX, R_FOOT_INDEX = 31, 32

# The camera classes: the Training Plan exercises the camera checks. They
# are the gesture_class values in frontend/public/dataset/data/exercises.json
# (its other exercises have none: the coach checks them) and
# WorkoutController::GESTURE_CLASSES in the backend.
WORKOUT_CLASSES = (
    'INCLINE DUMBBELL PRESS', 'FLAT BENCH DUMBBELL PRESS', 'DUMBBELL PULLOVER',
    'DUMBBELL ROW', 'DUMBBELL ROMANIAN DEADLIFT', 'STANDING OVERHEAD PRESS',
    'DUMBBELL KICKBACK', 'DUMBBELL HAMMER CURL', 'GOBLET SQUAT',
    'DUMBBELL LUNGE', 'DUMBBELL LATERAL RAISE',
    # Switched on 2026-12-12 after 3 people (and the Lateral Raise re-recorded).
    'DUMBBELL FRONT RAISE',
    # Switched on 2026-12-14: 4 people, 10 of 12 recordings named, none wrongly.
    'DUMBBELL STEP UP',
)
# The library's other exercises (their labels in exercises.json, which have no
# gesture_class yet). They can be recorded (scripts/collect_data.py) and
# trained (scripts/train_model.py), but the camera does not check them, so a
# half-learned exercise never marks a member's task done; the coach presses
# Verify. When one is recorded well enough, let the camera check it: move it
# to WORKOUT_CLASSES, set its gesture_class in both exercises.json files
# (frontend/public/dataset/data and backend/database/data) and add it to
# WorkoutController::GESTURE_CLASSES.
# With WORKOUT_CLASSES: 5 per body part. On 2026-12-13 the Palm Rotational Row
# left (it looks the same as the Dumbbell Row to the camera: only the palms
# turn) and the One Arm Row became the Single Leg Deadlift (standing, no
# pull, one leg lifts straight back).
NEW_CLASSES = (
    'DUMBBELL FLY', 'DUMBBELL INCLINE FLY', 'DUMBBELL SINGLE LEG DEADLIFT',
    'DUMBBELL DEADLIFT', 'DUMBBELL SHRUG', 'DUMBBELL REAR LATERAL RAISE',
    'DUMBBELL UPRIGHT ROW',
    'DUMBBELL ARNOLD PRESS', 'DUMBBELL CONCENTRATION CURL', 'DUMBBELL BICEPS CURL',
    'DUMBBELL STANDING TRICEPS EXTENSION', 'DUMBBELL STANDING CALF RAISE',
)
# Every exercise that can be recorded and trained.
RECORDED_CLASSES = WORKOUT_CLASSES + NEW_CLASSES
# Exercises that differ only in what body points cannot show: the grip. When
# a member has both today, the camera leaves them to the coach (COACH VERIFY)
# instead of guessing which one it saw.
LOOK_ALIKE_PAIRS = (
    ('DUMBBELL HAMMER CURL', 'DUMBBELL BICEPS CURL'),  # palms in vs palms up
)
# Exercises that hardly move the body: a calf raise lifts it a few centimeters
# (about 0.08 torso lengths) and a shrug only the shoulders (about 0.12). Both
# stayed under MOTION_MIN, so the monitor said "NOT MOVING" and the model was
# never asked. They have their own, lower limit, and a lower confidence is
# enough to name them because the coach still presses Verify: never move one
# to WORKOUT_CLASSES without testing that again. Replayed 2026-12-14 on people
# the model had not seen: each named in 5 of 9 recordings (0 before), and
# named wrongly in none of the others.
SMALL_MOVEMENT_EXERCISES = frozenset({'DUMBBELL STANDING CALF RAISE', 'DUMBBELL SHRUG'})
SMALL_MOTION_MIN = 0.04
SMALL_MOVEMENT_CONFIDENCE = 0.50


def checkable_at_motion(exercises, motion, motion_min):
    """The exercises worth checking while the body moves this much.

    motion: MotionTracker.motion() (None: not enough history yet, so all).
    """
    if motion is None or motion >= motion_min:
        return set(exercises)
    if motion >= SMALL_MOTION_MIN:
        return set(exercises) & SMALL_MOVEMENT_EXERCISES
    return set()


def confidence_needed(exercise, default):
    """Confidence a steady reading of this exercise must reach."""
    return SMALL_MOVEMENT_CONFIDENCE if exercise in SMALL_MOVEMENT_EXERCISES else default


# Sides a person is recorded from: the side of the body the camera sees.
VIEWS = ('FRONT', 'LEFT', 'RIGHT')
# Recorded "not exercising" frames (standing, walking, resting). Never
# assigned, so the model can answer "none of the tasks". Always last.
IDLE_LABEL = 'IDLE'
TRAINING_LABELS = RECORDED_CLASSES + (IDLE_LABEL,)


def _class_key(label):
    """Letters and digits only, upper case: 'Dumbbell Row' -> 'DUMBBELLROW'."""
    return ''.join(character for character in str(label).upper() if character.isalnum())


def camera_classes_by_key(model_classes):
    """{_class_key: label} of the model's classes the camera checks.

    The live engine matches a member's task to these. Exercises the model
    learned that are not in WORKOUT_CLASSES yet (NEW_CLASSES) are left out, so
    their tasks stay with the coach.
    """
    checked = set(WORKOUT_CLASSES)
    labels = (str(label).upper() for label in (model_classes if model_classes is not None else []))
    return {_class_key(label): label for label in labels if label in checked}


def not_checked_classes(model_classes):
    """The model's exercise classes the camera does not check yet (not IDLE).

    The live engine leaves them out of its answer, the way it leaves out
    exercises the body cannot be doing: while one of them is still learning,
    it cannot make the camera unsure about the ones it checks. When the model is
    mostly sure the member is doing one of them, nothing is verified.
    """
    labels = {str(label).upper() for label in (model_classes if model_classes is not None else [])}
    return labels - set(WORKOUT_CLASSES) - {IDLE_LABEL}


def look_alike_conflicts(planned):
    """The exercises in `planned` (task names, any spelling) whose look-alike
    in LOOK_ALIKE_PAIRS is planned too: the camera cannot tell which of the
    two a member is doing, so the coach verifies both."""
    keys = {_class_key(label) for label in planned}
    return {
        label
        for pair in LOOK_ALIKE_PAIRS
        if all(_class_key(item) in keys for item in pair)
        for label in pair
    }

# Torso length (mid-shoulder to mid-hip, normalized image units) the rows
# recorded by scripts/collect_data.py are rescaled to.
TRAIN_TORSO_FALLBACK = 0.2206
MIN_VISIBILITY = 0.5
BODY_JOINTS = list(range(L_SHOULDER, L_ANKLE + 1))

# Joint pairs (left, right) each exercise needs. One side of each pair is
# enough, since side-on views hide the far side.
_LEGS = [(L_HIP, R_HIP), (L_KNEE, R_KNEE), (L_ANKLE, R_ANKLE)]
_ARMS = [(L_SHOULDER, R_SHOULDER), (L_ELBOW, R_ELBOW), (L_WRIST, R_WRIST)]
_HIPS = [(L_HIP, R_HIP)]
REQUIRED_JOINTS = {
    'INCLINE DUMBBELL PRESS': _ARMS + _HIPS,
    'FLAT BENCH DUMBBELL PRESS': _ARMS + _HIPS,
    'DUMBBELL PULLOVER': _ARMS + _HIPS,
    'DUMBBELL ROW': _ARMS + _HIPS,
    'DUMBBELL ROMANIAN DEADLIFT': [(L_SHOULDER, R_SHOULDER)] + _LEGS,
    'STANDING OVERHEAD PRESS': _ARMS + _HIPS,
    'DUMBBELL KICKBACK': _ARMS + _HIPS,
    'DUMBBELL HAMMER CURL': _ARMS,
    'GOBLET SQUAT': _LEGS,
    'DUMBBELL LUNGE': _LEGS,
    'DUMBBELL LATERAL RAISE': _ARMS + _HIPS,
    # NEW_CLASSES
    'DUMBBELL FLY': _ARMS + _HIPS,
    'DUMBBELL INCLINE FLY': _ARMS + _HIPS,
    # The arms its repetitions are measured with, and the legs (one lifts).
    'DUMBBELL SINGLE LEG DEADLIFT': _ARMS + _LEGS,
    'DUMBBELL DEADLIFT': [(L_SHOULDER, R_SHOULDER)] + _LEGS,
    'DUMBBELL SHRUG': _ARMS + _HIPS,
    'DUMBBELL REAR LATERAL RAISE': _ARMS + _HIPS,
    'DUMBBELL FRONT RAISE': _ARMS + _HIPS,
    'DUMBBELL UPRIGHT ROW': _ARMS + _HIPS,
    'DUMBBELL ARNOLD PRESS': _ARMS + _HIPS,
    'DUMBBELL CONCENTRATION CURL': _ARMS,
    'DUMBBELL BICEPS CURL': _ARMS,
    'DUMBBELL STANDING TRICEPS EXTENSION': _ARMS,
    'DUMBBELL STEP UP': _LEGS,
    'DUMBBELL STANDING CALF RAISE': _LEGS,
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


# Movement: the model judges the last MOVEMENT_SECONDS, not one still frame.
# One frame of a lateral raise with the arms down looks like standing (IDLE),
# and one frame of a flat bench press can look like a pullover; how the joints
# moved just before tells them apart (tested 2026-12-02 on the gym's own
# recordings: 51.0% -> 73.0% on people the model never saw).
MOVEMENT_SECONDS = 1.5
MOVEMENT_FRAMES = 15  # recordings keep 10 frames a second (AI_MAX_FPS)
MOVEMENT_JOINTS = (NOSE, L_SHOULDER, R_SHOULDER, L_ELBOW, R_ELBOW, L_WRIST, R_WRIST,
                   L_HIP, R_HIP, L_KNEE, R_KNEE, L_ANKLE, R_ANKLE)
FRAME_INPUTS = 33 * 4
MOVEMENT_INPUTS = len(MOVEMENT_JOINTS) * 3 * 3
MODEL_INPUTS = FRAME_INPUTS + MOVEMENT_INPUTS


def movement_features(rows):
    """How the main joints moved over `rows`, (n, 132) model rows, oldest first.

    For each joint and axis (x, y, z): the range it covered, how much it
    moved back and forth (standard deviation), and where it went (last minus
    first). A single row gives zeros.
    """
    window = np.asarray(rows, dtype=np.float32).reshape(len(rows), 33, 4)[:, MOVEMENT_JOINTS, :3]
    return np.concatenate([
        (window.max(axis=0) - window.min(axis=0)).ravel(),
        window.std(axis=0).ravel(),
        (window[-1] - window[0]).ravel(),
    ]).astype(np.float32)


def model_input_from_rows(rows):
    """(1, MODEL_INPUTS): the newest row plus the movement over all `rows`."""
    rows = np.asarray(rows, dtype=np.float32).reshape(len(rows), FRAME_INPUTS)
    return np.concatenate([rows[-1], movement_features(rows)]).reshape(1, -1)


def model_input(window, train_torso, inputs=MODEL_INPUTS):
    """Model input for the live engine; `window` is the last points, oldest first.

    window: (33, 4) landmark arrays covering about MOVEMENT_SECONDS, the last
    one being now. inputs: how many the loaded model expects; a model trained
    before movement features (FRAME_INPUTS) gets the newest frame only.
    Returns None when the torso cannot be measured now.
    """
    current = scaled_model_input(window[-1], train_torso)
    if current is None:
        return None
    if inputs == FRAME_INPUTS:
        return current
    rows = [row for row in (scaled_model_input(points, train_torso) for points in window[:-1]) if row is not None]
    return model_input_from_rows([row[0] for row in rows] + [current[0]])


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
# time, so on its own it can mistake, say, a curl for a bent-over row; these
# checks rule out classes whose body position does not fit.
# Bench and bent-over exercises have no rule: their torso looks upright or
# flat depending on the side the camera sees.
UPRIGHT_EXERCISES = {
    'STANDING OVERHEAD PRESS', 'DUMBBELL HAMMER CURL', 'GOBLET SQUAT',
    'DUMBBELL LUNGE', 'DUMBBELL LATERAL RAISE',
    # NEW_CLASSES done standing up straight (seated ones have no rule).
    'DUMBBELL SHRUG', 'DUMBBELL FRONT RAISE', 'DUMBBELL UPRIGHT ROW',
    'DUMBBELL BICEPS CURL', 'DUMBBELL STANDING TRICEPS EXTENSION',
    'DUMBBELL STEP UP', 'DUMBBELL STANDING CALF RAISE',
}
# Torso tilt from vertical, in degrees: 0 = standing straight, 90 = flat.
UPRIGHT_MAX_TILT = 50.0     # squats lean forward a little
# How far the hips are above the feet, in torso lengths. On the floor they
# are about level; standing they are well above (about 1.6 standing
# straight, still about 0.8 at the bottom of a squat).
STANDING_MIN_HIP_HEIGHT = 0.45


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

    The standing exercises need the torso near upright with the hips well
    above the feet. Exercises without a rule, and bodies whose torso is
    hidden, always fit: the visibility checks handle hidden joints. A rule
    whose joints are out of view is skipped, not failed.
    """
    if str(exercise).upper() not in UPRIGHT_EXERCISES:
        return True
    tilt = torso_tilt(points, aspect)
    if tilt is None:
        return True
    if tilt > UPRIGHT_MAX_TILT:
        return False
    hip_height = _hip_height(points, aspect)
    return hip_height is None or hip_height >= STANDING_MIN_HIP_HEIGHT


def body_view(points):
    """Side of the body the camera sees: FRONT, LEFT, RIGHT, BACK, or None.

    Read from the shoulders: side by side in the image = front (or back, when
    swapped); one behind the other = side on, and the nearer one is the side
    facing the camera. MediaPipe's z is on the same scale as x, with smaller
    values nearer to the camera.
    """
    if not _visible(points, L_SHOULDER, R_SHOULDER):
        return None
    across = float(points[L_SHOULDER, 0] - points[R_SHOULDER, 0])
    depth = float(points[L_SHOULDER, 2] - points[R_SHOULDER, 2])
    if abs(across) < 1e-6 and abs(depth) < 1e-6:
        return None
    if abs(depth) > abs(across):
        return 'LEFT' if depth < 0 else 'RIGHT'
    return 'FRONT' if across > 0 else 'BACK'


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
    raw = os.getenv('STATIC_EXERCISES', '')
    return {item.strip().upper() for item in raw.split(',') if item.strip()}
