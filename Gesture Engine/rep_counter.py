"""Count exercise repetitions from pose landmarks.

Each exercise is counted from the angle of one joint that bends and
straightens once per repetition: the elbow for presses, rows and curls, the
knee for squats and lunges, the hip for deadlifts, the shoulder for pullovers
and raises. A repetition is one full bend (angle below the "flexed" limit)
followed by a straighten (angle above the "extended" limit). The gap between
the two limits stops a small wobble near one limit from counting.

The same movement spans different angles from the front and from the side, so
scripts/train_model.py measures the limits of each view from the recordings
(models/rep_limits.json). A repetition seen by any of them counts once.

Pure numpy, so it can be unit-tested without a camera or MediaPipe.
"""

import json
import os

# joint_angle and measured_angle live in pose_features (the posture checks
# use them too) and are re-exported here.
from pose_features import (  # noqa: F401
    L_ANKLE, L_ELBOW, L_HIP, L_KNEE, L_SHOULDER, L_WRIST,
    R_ANKLE, R_ELBOW, R_HIP, R_KNEE, R_SHOULDER, R_WRIST,
    joint_angle, measured_angle,
)

_ELBOW = ((L_SHOULDER, L_ELBOW, L_WRIST), (R_SHOULDER, R_ELBOW, R_WRIST))
_SHOULDER = ((L_HIP, L_SHOULDER, L_ELBOW), (R_HIP, R_SHOULDER, R_ELBOW))
_HIP = ((L_SHOULDER, L_HIP, L_KNEE), (R_SHOULDER, R_HIP, R_KNEE))
_KNEE = ((L_HIP, L_KNEE, L_ANKLE), (R_HIP, R_KNEE, R_ANKLE))


def _rule(joints, flexed, extended):
    return {'joints': joints, 'flexed': flexed, 'extended': extended}


# Exercises the counter supports: the joint triple (first, middle, last)
# whose angle at the middle joint is measured, one triple per body side, and
# starting angle limits in degrees, used until the recordings replace them.
EXERCISE_ANGLES = {
    'INCLINE DUMBBELL PRESS': _rule(_ELBOW, 100.0, 145.0),
    'FLAT BENCH DUMBBELL PRESS': _rule(_ELBOW, 100.0, 145.0),
    'DUMBBELL PULLOVER': _rule(_SHOULDER, 115.0, 145.0),     # extended = arms overhead
    'DUMBBELL ROW': _rule(_ELBOW, 105.0, 150.0),
    'DUMBBELL ROMANIAN DEADLIFT': _rule(_HIP, 115.0, 155.0),
    'STANDING OVERHEAD PRESS': _rule(_ELBOW, 100.0, 145.0),
    'DUMBBELL KICKBACK': _rule(_ELBOW, 120.0, 155.0),
    'DUMBBELL HAMMER CURL': _rule(_ELBOW, 70.0, 145.0),
    'GOBLET SQUAT': _rule(_KNEE, 110.0, 155.0),
    'DUMBBELL LUNGE': _rule(_KNEE, 115.0, 155.0),
    'DUMBBELL LATERAL RAISE': _rule(_SHOULDER, 35.0, 70.0),  # extended = arms raised
}

REP_LIMITS_PATH = os.path.join(os.path.dirname(os.path.abspath(__file__)), 'models', 'rep_limits.json')


def load_rep_limits(path=REP_LIMITS_PATH):
    """{exercise: {view: [flexed, extended] or None}} measured when training."""
    try:
        with open(path, encoding='utf-8') as limits_file:
            return json.load(limits_file)
    except (OSError, ValueError):
        return {}


REP_LIMITS = load_rep_limits()


def limits_for(exercise):
    """The (flexed, extended) limits to count with, one per calibrated view."""
    measured = [tuple(limits) for limits in REP_LIMITS.get(exercise, {}).values() if limits]
    rule = EXERCISE_ANGLES[exercise]
    return measured or [(rule['flexed'], rule['extended'])]


def view_is_countable(exercise, view):
    """False when training found too little joint movement visible from there."""
    views = REP_LIMITS.get(exercise, {})
    return view not in views or views[view] is not None


def uncounted_view_note(exercise, view):
    """Monitor message when repetitions cannot be counted from this side, or None."""
    if view_is_countable(exercise, view):
        return None
    better = [name for name, limits in REP_LIMITS[exercise].items() if limits]
    if not better:
        return "REPS NOT COUNTED - COACH CONFIRMS BY HAND"
    return f"REPS NOT COUNTED FROM THE {view} - SHOW {' OR '.join(better)}"


# Two repetitions closer together than this are a landmark glitch, not a rep.
MIN_REP_SECONDS = 0.4
# Smoothing of the measured angle (0 = none, 1 = ignore new readings).
ANGLE_SMOOTHING = 0.4


class RepCounter:
    """Counts full repetitions of one exercise from successive landmark frames.

    phase is 'up' (joint extended, between reps) or 'down' (joint flexed,
    in the middle of a rep). A rep is counted when the joint straightens
    again after having been flexed.
    """

    def __init__(self, exercise, start=0):
        config = EXERCISE_ANGLES.get(str(exercise).upper())
        if config is None:
            raise ValueError(f"No repetition rule for exercise '{exercise}'.")
        self.exercise = str(exercise).upper()
        self.joints = config['joints']
        self.tracks = [
            {'flexed': flexed, 'extended': extended, 'phase': 'up', 'down_frame': None}
            for flexed, extended in limits_for(self.exercise)
        ]
        self.count = max(0, int(start or 0))
        self.angle = None
        self.frame = 0
        self.last_rep_at = None
        self.last_rep_frame = None

    @property
    def phase(self):
        return self.tracks[0]['phase']

    def update(self, points, now=0.0, aspect=1.0):
        """Feed one frame of landmarks; returns the count so far."""
        angle = measured_angle(points, self.joints, aspect)
        if angle is None:
            return self.count  # joint hidden this frame: keep the state
        self.frame += 1
        if self.angle is None:
            self.angle = angle
        else:
            self.angle = ANGLE_SMOOTHING * self.angle + (1.0 - ANGLE_SMOOTHING) * angle

        for track in self.tracks:
            if track['phase'] == 'up' and self.angle <= track['flexed']:
                track['phase'], track['down_frame'] = 'down', self.frame
            elif track['phase'] == 'down' and self.angle >= track['extended']:
                track['phase'] = 'up'
                # Another view's limits may already have counted this bend.
                if self.last_rep_frame is not None and track['down_frame'] <= self.last_rep_frame:
                    continue
                if self.last_rep_at is None or now - self.last_rep_at >= MIN_REP_SECONDS:
                    self.count += 1
                    self.last_rep_at = now
                    self.last_rep_frame = self.frame
        return self.count


def countable_exercises_from_env():
    """Exercises to count, from REP_EXERCISES (default: every supported one)."""
    raw = os.getenv('REP_EXERCISES', '').strip()
    if not raw:
        return set(EXERCISE_ANGLES)
    chosen = {item.strip().upper() for item in raw.split(',') if item.strip()}
    unsupported = sorted(chosen - set(EXERCISE_ANGLES))
    if unsupported:
        print(f"[WARNING] REP_EXERCISES has no repetition rule for: {', '.join(unsupported)}. "
              f"Supported: {', '.join(sorted(EXERCISE_ANGLES))}.")
    return chosen & set(EXERCISE_ANGLES)
