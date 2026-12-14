"""Tell a member's pending exercises apart, in whatever order they do them.

Every pending task of today is a candidate all the time; the plan's order is
never used. Pure numpy, so it can be unit-tested without a camera.
"""

import numpy as np

from pose_features import MIN_VISIBILITY, body_view, joint_angle, joints_visible_for, posture_fits
from rep_counter import EXERCISE_ANGLES, LIFT_RULES, RepCounter, limits_for, view_is_countable

# How much recent movement is looked at, and the least needed to judge it.
MOVEMENT_SECONDS = 3.0
MOVEMENT_MIN_SPAN = 0.8
MOVEMENT_MIN_SAMPLES = 4
# The joint must bend to about where a repetition is counted (within this
# many degrees) and cover at least this much of the way back.
FLEXED_MARGIN = 15.0
MIN_JOINT_RANGE = 20.0
MIN_RANGE_SHARE = 0.5


def movement_fits(exercise, history, aspect=1.0):
    """True if the joint this exercise bends has really been bending.

    history: (time, points) samples, oldest first. A curl bends the elbow
    with straight knees, a lunge bends the knee, so a curl is never taken
    for a lunge (or the reverse) because of one look-alike frame. Exercises
    without a repetition rule, and those that bend no joint (LIFT_RULES),
    always fit.
    """
    rule = EXERCISE_ANGLES.get(str(exercise).upper())
    if rule is None or str(exercise).upper() in LIFT_RULES:
        return True
    if not history:
        return False
    newest = history[-1][0]
    recent = [(when, points) for when, points in history if newest - when <= MOVEMENT_SECONDS]
    if recent[-1][0] - recent[0][0] < MOVEMENT_MIN_SPAN:
        return False
    exercise = str(exercise).upper()
    if not view_is_countable(exercise, body_view(recent[-1][1])):
        return True  # the joint's movement cannot be seen from this side
    limits = limits_for(exercise)
    # Each side on its own: switching sides would look like movement.
    for triple in rule['joints']:
        angles = []
        for _, points in recent:
            if min(points[index, 3] for index in triple) < MIN_VISIBILITY:
                continue
            angle = joint_angle(*(points[index, :2] * (aspect, 1.0) for index in triple))
            if angle is not None:
                angles.append(angle)
        if len(angles) < MOVEMENT_MIN_SAMPLES:
            continue
        low, high = np.percentile(angles, [5, 95])  # ignore single-frame glitches
        for flexed, extended in limits:
            needed_range = max(MIN_JOINT_RANGE, MIN_RANGE_SHARE * (extended - flexed))
            if low <= flexed + FLEXED_MARGIN and high - low >= needed_range:
                return True
    return False


def possible_exercises(expected, history, aspect=1.0):
    """Pending exercises the body could be doing right now: the joints are
    visible, the body position fits and the right joint is moving."""
    if not history:
        return set()
    points = history[-1][1]
    return {
        exercise for exercise in expected
        if joints_visible_for(exercise, points)
        and posture_fits(exercise, points, aspect)
        and movement_fits(exercise, history, aspect)
    }


class RepSession:
    """Repetition counts of one tracked member, one count per pending exercise.

    Only the confirmed exercise counts. Switching to another one needs its
    own confirmation, so a stray reading neither counts repetitions nor
    blocks the exercise the member is really doing. Counts are kept per
    exercise, so the member may switch back and continue.

    Rest (rest_seconds, see RepCounter): after every finished set, of any
    exercise, the member rests before the next repetition counts, so the
    member cannot go straight on to the next set or the next exercise either.
    rest_until carries a rest that started before this session (the member
    was out of view for a moment).
    """

    def __init__(self, rest_seconds=0.0, rest_until=None):
        self.entries = {}
        self.confirmed = None  # the exercise being counted
        self.current = None    # the exercise last read (confirmed or not)
        self.current_since = None
        self.rest_seconds = rest_seconds
        self.rest_until = rest_until

    def rest_left(self, now):
        """Seconds of rest still needed before any repetition counts (0 = none)."""
        return 0.0 if self.rest_until is None else max(0.0, self.rest_until - now)

    def step(self, exercise, is_confirmed, history, total, saved=0, resume=False,
             aspect=1.0, lead_in=0.0, longest_replay=0.0, not_before=None, reps_per_set=None):
        """One frame in which `exercise` was read; returns its entry.

        history: (time, points), oldest first, ending with this frame.
        saved: repetitions already known. resume: continue without a new
        confirmation (only safe when no other task could be meant).
        When an exercise becomes confirmed, the repetitions done since it was
        first read (and up to lead_in seconds before) are counted too, never
        from frames already counted (up to not_before).
        reps_per_set: repetitions of one set (a rest follows each set).
        """
        now = history[-1][0]
        if exercise != self.current:
            self.current, self.current_since = exercise, now
        entry = self.entries.get(exercise)
        if entry is None:
            counter = RepCounter(exercise, start=saved, reps_per_set=reps_per_set,
                                 rest_seconds=self.rest_seconds)
            entry = self.entries[exercise] = {
                'counter': counter,
                'fed_until': not_before,
                'reported': saved,
                'reported_at': 0.0,
                'done': counter.count >= total,
            }
        was_confirmed = self.confirmed == exercise
        if is_confirmed or (resume and self.confirmed is None):
            self.confirmed = exercise
        if self.confirmed == exercise and not entry['done']:
            counter = entry['counter']
            # A rest started on another exercise (or before this session)
            # holds for this one too.
            if self.rest_until is not None and (counter.rest_until is None or counter.rest_until < self.rest_until):
                counter.rest_until = self.rest_until
            # Already confirmed: only catch up on a short gap in the reading,
            # not on whatever the member did during a rest.
            since = now - lead_in if was_confirmed else max(
                self.current_since - lead_in, now - longest_replay)
            for when, points in history:
                if when < since and when != now:
                    continue
                if entry['fed_until'] is not None and when <= entry['fed_until']:
                    continue
                counter.update(points, when, aspect=aspect)
                entry['fed_until'] = when
            if counter.rest_until is not None and (self.rest_until is None or counter.rest_until > self.rest_until):
                self.rest_until = counter.rest_until
        return entry
