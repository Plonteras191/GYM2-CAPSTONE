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
from collections import deque

import numpy as np

# joint_angle and measured_angle live in pose_features (the posture checks
# use them too) and are re-exported here.
from pose_features import (  # noqa: F401
    L_ANKLE, L_EAR, L_ELBOW, L_FOOT_INDEX, L_HIP, L_KNEE, L_SHOULDER, L_WRIST,
    R_ANKLE, R_EAR, R_ELBOW, R_FOOT_INDEX, R_HIP, R_KNEE, R_SHOULDER, R_WRIST,
    MIN_VISIBILITY, joint_angle, measured_angle, torso_length,
)

_ELBOW = ((L_SHOULDER, L_ELBOW, L_WRIST), (R_SHOULDER, R_ELBOW, R_WRIST))
_SHOULDER = ((L_HIP, L_SHOULDER, L_ELBOW), (R_HIP, R_SHOULDER, R_ELBOW))
_HIP = ((L_SHOULDER, L_HIP, L_KNEE), (R_SHOULDER, R_HIP, R_KNEE))
_KNEE = ((L_HIP, L_KNEE, L_ANKLE), (R_HIP, R_KNEE, R_ANKLE))
# A shrug lifts the shoulder towards the ear; a calf raise points the foot.
# Both angles move too little to count with, so these two are counted by how
# far the body rises instead (LIFT_RULES); the angles only describe them.
_NECK = ((L_EAR, L_SHOULDER, L_HIP), (R_EAR, R_SHOULDER, R_HIP))
_ANKLE = ((L_KNEE, L_ANKLE, L_FOOT_INDEX), (R_KNEE, R_ANKLE, R_FOOT_INDEX))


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
    # NEW_CLASSES (pose_features): first guesses until their recordings are
    # trained; scripts/train_model.py measures the real limits of each side.
    'DUMBBELL FLY': _rule(_SHOULDER, 60.0, 90.0),
    'DUMBBELL INCLINE FLY': _rule(_SHOULDER, 60.0, 90.0),
    # The arms hang straight down while the body bends forward, so the angle
    # between body and arm opens (extended = bent forward). The hip angle, as
    # for the Deadlift, would not move on the side of the lifted leg, which
    # stays in line with the body.
    'DUMBBELL SINGLE LEG DEADLIFT': _rule(_SHOULDER, 30.0, 60.0),
    'DUMBBELL DEADLIFT': _rule(_HIP, 115.0, 155.0),
    'DUMBBELL SHRUG': _rule(_NECK, 150.0, 165.0),
    'DUMBBELL REAR LATERAL RAISE': _rule(_SHOULDER, 60.0, 90.0),
    'DUMBBELL FRONT RAISE': _rule(_SHOULDER, 35.0, 70.0),
    'DUMBBELL UPRIGHT ROW': _rule(_ELBOW, 90.0, 145.0),
    'DUMBBELL ARNOLD PRESS': _rule(_ELBOW, 100.0, 145.0),
    'DUMBBELL CONCENTRATION CURL': _rule(_ELBOW, 70.0, 145.0),
    'DUMBBELL BICEPS CURL': _rule(_ELBOW, 70.0, 145.0),
    'DUMBBELL STANDING TRICEPS EXTENSION': _rule(_ELBOW, 90.0, 145.0),
    'DUMBBELL STEP UP': _rule(_KNEE, 115.0, 155.0),
    'DUMBBELL STANDING CALF RAISE': _rule(_ANKLE, 105.0, 125.0),
}

# Exercises counted by how far the body rises, not by a joint angle: the rise
# (in torso lengths) one repetition must reach, and what is measured. Only the
# change matters, so the same rule holds from the front and from the sides.
# From the recordings (2026-12-14): 5 to 16 calf raises and 2 to 8 shrugs in 15 s.
LIFT_RULES = {
    'DUMBBELL STANDING CALF RAISE': {'rise': 0.05, 'measure': 'body above the toes'},
    'DUMBBELL SHRUG': {'rise': 0.03, 'measure': 'shoulders towards the ears'},
}


def lift_height(exercise, points):
    """What LIFT_RULES measures, growing as the body (or shoulders) rises.

    In image units; None when a joint it needs is hidden. Image y grows
    downwards.
    """
    def middle(*joints):
        seen = [float(points[joint, 1]) for joint in joints if points[joint, 3] >= MIN_VISIBILITY]
        return sum(seen) / len(seen) if seen else None

    if exercise == 'DUMBBELL SHRUG':
        low, high = middle(L_EAR, R_EAR), middle(L_SHOULDER, R_SHOULDER)
        return None if low is None or high is None else low - high
    body, toes = middle(L_SHOULDER, R_SHOULDER, L_HIP, R_HIP), middle(L_FOOT_INDEX, R_FOOT_INDEX)
    return None if body is None or toes is None else toes - body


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
    if exercise in LIFT_RULES:
        return True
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
# The same for LIFT_RULES: a rise is small, so a wobble inside one is likelier.
MIN_LIFT_SECONDS = 0.8
LIFT_TORSO_FRAMES = 15  # the torso length is the middle one of this many frames


class RepCounter:
    """Counts full repetitions of one exercise from successive landmark frames.

    phase is 'up' (joint extended, between reps) or 'down' (joint flexed,
    in the middle of a rep). A rep is counted when the joint straightens
    again after having been flexed.

    Rest between sets (asked by the coach, 2026-12-13): with reps_per_set and
    rest_seconds, every finished set starts a rest. A repetition done before
    the member has rested rest_seconds is not counted, and the rest starts
    over. So a 9th repetition of an 8-repetition set never becomes the first
    repetition of the next set: the member has to stop and rest first.
    """

    def __init__(self, exercise, start=0, reps_per_set=None, rest_seconds=0.0):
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
        self.reps_per_set = max(0, int(reps_per_set or 0))
        self.rest_seconds = max(0.0, float(rest_seconds or 0.0))
        self.rest_until = None      # no repetition counts before this time
        self.not_counted = 0        # repetitions done during a rest
        self.last_not_counted_at = None
        self.lift = LIFT_RULES.get(self.exercise)
        self.torsos = deque(maxlen=LIFT_TORSO_FRAMES)
        self.height = None          # smoothed, in torso lengths
        self.lowest = self.highest = None
        self.raised = False

    @property
    def phase(self):
        return self.tracks[0]['phase']

    def rest_left(self, now):
        """Seconds of rest still needed before a repetition counts (0 = none)."""
        if self.rest_until is None:
            return 0.0
        return max(0.0, self.rest_until - now)

    def _repetition(self, now):
        """One full repetition at time `now`: count it, or not during a rest."""
        if self.rest_until is not None and now < self.rest_until:
            # Did not rest: not counted, and the rest starts over.
            self.rest_until = max(self.rest_until, now + self.rest_seconds)
            self.not_counted += 1
            self.last_not_counted_at = now
            return
        self.count += 1
        if self.reps_per_set and self.rest_seconds and self.count % self.reps_per_set == 0:
            self.rest_until = now + self.rest_seconds  # a set is finished: rest

    def update(self, points, now=0.0, aspect=1.0):
        """Feed one frame of landmarks; returns the count so far."""
        if self.lift:
            return self._update_lift(points, now)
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
                    self._repetition(now)
                    self.last_rep_at = now
                    self.last_rep_frame = self.frame
        return self.count


    def _update_lift(self, points, now):
        """LIFT_RULES: a repetition is a rise of `rise` torso lengths from the
        lowest point, then the same way down from the highest."""
        torso, height = torso_length(points), lift_height(self.exercise, points)
        if torso is None or height is None:
            return self.count
        self.torsos.append(torso)
        height /= float(np.median(self.torsos))
        self.frame += 1
        if self.height is None:
            self.height = self.lowest = self.highest = height
            return self.count
        self.height = ANGLE_SMOOTHING * self.height + (1.0 - ANGLE_SMOOTHING) * height
        rise = self.lift['rise']
        if self.raised:
            self.highest = max(self.highest, self.height)
            if self.height <= self.highest - rise:
                self.raised, self.lowest = False, self.height
                if self.last_rep_at is None or now - self.last_rep_at >= MIN_LIFT_SECONDS:
                    self._repetition(now)
                    self.last_rep_at = now
                    self.last_rep_frame = self.frame
        else:
            self.lowest = min(self.lowest, self.height)
            if self.height >= self.lowest + rise:
                self.raised, self.highest = True, self.height
        return self.count


def set_rest_seconds_from_env():
    """Rest needed between sets, from SET_REST_SECONDS (default 5; 0 = off)."""
    raw = os.getenv('SET_REST_SECONDS', '').strip()
    try:
        return max(0.0, float(raw)) if raw else 5.0
    except ValueError:
        print(f"[WARNING] SET_REST_SECONDS must be a number of seconds, not '{raw}'. Using 5.")
        return 5.0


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
