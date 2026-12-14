import math
import os
import unittest
from unittest import mock

import numpy as np

from pose_features import (
    L_ANKLE, L_ELBOW, L_HIP, L_KNEE, L_SHOULDER, L_WRIST, NOSE,
    R_ANKLE, R_ELBOW, R_HIP, R_KNEE, R_SHOULDER, R_WRIST,
)
from rep_counter import (
    EXERCISE_ANGLES,
    LIFT_RULES,
    MIN_REP_SECONDS,
    RepCounter,
    limits_for,
    uncounted_view_note,
    view_is_countable,
    countable_exercises_from_env,
    joint_angle,
    measured_angle,
    set_rest_seconds_from_env,
)


def body_with_angle(exercise, degrees, side='left', visibility=0.9, other_side_visibility=0.0):
    """(33, 4) points where the exercise's joint on `side` is bent to `degrees`.

    The first joint sits straight above the middle joint; the last joint is
    rotated so the angle at the middle joint equals `degrees`.
    """
    points = np.zeros((33, 4), dtype=np.float32)
    points[:, :2] = 0.5
    left_triple, right_triple = EXERCISE_ANGLES[exercise]['joints']
    for triple, is_chosen in ((left_triple, side == 'left'), (right_triple, side == 'right')):
        first, middle, last = triple
        points[middle, :2] = (0.5, 0.5)
        points[first, :2] = (0.5, 0.3)
        radians = math.radians(degrees)
        points[last, :2] = (0.5 + 0.2 * math.sin(radians), 0.5 - 0.2 * math.cos(radians))
        points[[first, middle, last], 3] = visibility if is_chosen else other_side_visibility
    return points


def perform_reps(counter, exercise, reps, frames_per_phase=4, start_time=0.0):
    """Drive the counter through `reps` full bend-and-straighten cycles."""
    now = start_time
    flexed, extended = EXERCISE_ANGLES[exercise]['flexed'], EXERCISE_ANGLES[exercise]['extended']
    for _ in range(reps):
        for _ in range(frames_per_phase):
            now += 0.1
            counter.update(body_with_angle(exercise, flexed - 20), now)
        for _ in range(frames_per_phase):
            now += 0.1
            counter.update(body_with_angle(exercise, extended + 15), now)
    return now


class JointAngleTests(unittest.TestCase):
    def test_straight_line_is_180_degrees(self):
        self.assertAlmostEqual(joint_angle((0, 0), (0, 1), (0, 2)), 180.0, places=5)

    def test_right_angle(self):
        self.assertAlmostEqual(joint_angle((0, 0), (0, 1), (1, 1)), 90.0, places=5)

    def test_coincident_points_give_none(self):
        self.assertIsNone(joint_angle((1, 1), (1, 1), (2, 2)))

    def test_measured_angle_uses_the_frame_aspect_ratio(self):
        # A 16:9 frame squashes x in normalized units. The lower leg here
        # points 45 degrees from vertical in real pixels (a 135 degree knee),
        # which only reads as 135 once x is scaled back by the aspect ratio.
        points = np.zeros((33, 4), dtype=np.float32)
        points[:, 3] = 0.9
        points[L_HIP, :2] = (0.5, 0.3)
        points[L_KNEE, :2] = (0.5, 0.5)
        leg = 0.2 * math.sin(math.radians(45))
        points[L_ANKLE, :2] = (0.5 + leg * 9 / 16, 0.5 + leg)
        triples = EXERCISE_ANGLES['GOBLET SQUAT']['joints']
        self.assertAlmostEqual(measured_angle(points, triples, aspect=16 / 9), 135.0, places=3)
        self.assertGreater(measured_angle(points, triples, aspect=1.0), 140.0)


class MeasuredAngleTests(unittest.TestCase):
    def test_hidden_joints_give_none(self):
        points = body_with_angle('GOBLET SQUAT', 90, visibility=0.2)
        self.assertIsNone(measured_angle(points, EXERCISE_ANGLES['GOBLET SQUAT']['joints']))

    def test_better_seen_side_is_used(self):
        points = body_with_angle('GOBLET SQUAT', 90, side='left', visibility=0.95, other_side_visibility=0.6)
        # Right side is straight (its last joint sits at the default position).
        points[R_HIP, :2], points[R_KNEE, :2], points[R_ANKLE, :2] = (0.7, 0.3), (0.7, 0.5), (0.7, 0.7)
        self.assertAlmostEqual(measured_angle(points, EXERCISE_ANGLES['GOBLET SQUAT']['joints']), 90.0, places=3)
        points[[L_HIP, L_KNEE, L_ANKLE], 3] = 0.55
        points[[R_HIP, R_KNEE, R_ANKLE], 3] = 0.95
        self.assertAlmostEqual(measured_angle(points, EXERCISE_ANGLES['GOBLET SQUAT']['joints']), 180.0, places=3)


class RepCounterTests(unittest.TestCase):
    def test_counts_each_full_squat(self):
        counter = RepCounter('GOBLET SQUAT')
        perform_reps(counter, 'GOBLET SQUAT', 5)
        self.assertEqual(counter.count, 5)
        self.assertEqual(counter.phase, 'up')

    def test_every_supported_exercise_counts(self):
        # The starting rules only: limits measured from the gym's recordings
        # (models/rep_limits.json) differ and are tested in ViewLimitsTests.
        with mock.patch('rep_counter.REP_LIMITS', {}):
            for exercise in set(EXERCISE_ANGLES) - set(LIFT_RULES):  # those: test_small_movement.py
                counter = RepCounter(exercise)
                perform_reps(counter, exercise, 3)
                self.assertEqual(counter.count, 3, exercise)

    def test_half_a_rep_is_not_counted(self):
        counter = RepCounter('DUMBBELL ROW')
        flexed = EXERCISE_ANGLES['DUMBBELL ROW']['flexed']
        for frame in range(6):
            counter.update(body_with_angle('DUMBBELL ROW', flexed - 20), frame * 0.1)
        self.assertEqual(counter.count, 0)
        self.assertEqual(counter.phase, 'down')

    def test_wobble_between_the_limits_does_not_count(self):
        counter = RepCounter('DUMBBELL HAMMER CURL')
        flexed, extended = EXERCISE_ANGLES['DUMBBELL HAMMER CURL']['flexed'], EXERCISE_ANGLES['DUMBBELL HAMMER CURL']['extended']
        now = perform_reps(counter, 'DUMBBELL HAMMER CURL', 1)
        # Hover in the dead zone between the two limits.
        for frame in range(20):
            now += 0.1
            counter.update(body_with_angle('DUMBBELL HAMMER CURL', (flexed + extended) / 2 + (5 if frame % 2 else -5)), now)
        self.assertEqual(counter.count, 1)

    def test_too_fast_double_count_is_ignored(self):
        counter = RepCounter('DUMBBELL LUNGE')
        flexed, extended = EXERCISE_ANGLES['DUMBBELL LUNGE']['flexed'], EXERCISE_ANGLES['DUMBBELL LUNGE']['extended']
        with mock.patch('rep_counter.ANGLE_SMOOTHING', 0.0):
            counter.update(body_with_angle('DUMBBELL LUNGE', flexed - 20), 0.0)
            counter.update(body_with_angle('DUMBBELL LUNGE', extended + 15), 0.1)
            counter.update(body_with_angle('DUMBBELL LUNGE', flexed - 20), 0.15)
            counter.update(body_with_angle('DUMBBELL LUNGE', extended + 15), 0.2)  # a glitch, < MIN_REP_SECONDS later
            counter.update(body_with_angle('DUMBBELL LUNGE', flexed - 20), 0.2 + MIN_REP_SECONDS)
            counter.update(body_with_angle('DUMBBELL LUNGE', extended + 15), 0.3 + MIN_REP_SECONDS)
        self.assertEqual(counter.count, 2)

    def test_hidden_joint_frames_keep_the_count_and_phase(self):
        counter = RepCounter('GOBLET SQUAT')
        now = perform_reps(counter, 'GOBLET SQUAT', 2)
        flexed = EXERCISE_ANGLES['GOBLET SQUAT']['flexed']
        for frame in range(1, 5):
            counter.update(body_with_angle('GOBLET SQUAT', flexed - 20), now + 0.1 * frame)
        self.assertEqual(counter.phase, 'down')
        counter.update(body_with_angle('GOBLET SQUAT', 180, visibility=0.1), now + 0.6)
        self.assertEqual((counter.count, counter.phase), (2, 'down'))

    def test_starts_from_a_saved_count(self):
        counter = RepCounter('GOBLET SQUAT', start=12)
        perform_reps(counter, 'GOBLET SQUAT', 1)
        self.assertEqual(counter.count, 13)

    def test_unknown_exercise_is_rejected(self):
        with self.assertRaises(ValueError):
            RepCounter('PLANK')


def stand_still(counter, exercise, seconds, start_time):
    """Feed `seconds` of frames with the joint straight (resting)."""
    now = start_time
    extended = EXERCISE_ANGLES[exercise]['extended']
    for _ in range(int(round(seconds * 10))):
        now += 0.1
        counter.update(body_with_angle(exercise, extended + 15), now)
    return now


class RestBetweenSetsTests(unittest.TestCase):
    """The coach's rule (2026-12-13): rest after every set before the next one counts."""

    SQUAT = 'GOBLET SQUAT'

    def counter(self):
        return RepCounter(self.SQUAT, reps_per_set=8, rest_seconds=5.0)

    def test_a_ninth_rep_right_after_a_set_of_eight_does_not_count(self):
        counter = self.counter()
        now = perform_reps(counter, self.SQUAT, 9)
        self.assertEqual(counter.count, 8)
        self.assertEqual(counter.not_counted, 1)
        self.assertGreater(counter.rest_left(now), 0.0)

    def test_after_resting_the_next_set_counts(self):
        counter = self.counter()
        now = perform_reps(counter, self.SQUAT, 8)
        now = stand_still(counter, self.SQUAT, 5.5, now)
        self.assertEqual(counter.rest_left(now), 0.0)
        perform_reps(counter, self.SQUAT, 2, start_time=now)
        self.assertEqual(counter.count, 10)
        self.assertEqual(counter.not_counted, 0)

    def test_a_rep_during_the_rest_starts_the_rest_over(self):
        counter = self.counter()
        now = perform_reps(counter, self.SQUAT, 8)
        now = stand_still(counter, self.SQUAT, 3.0, now)
        now = perform_reps(counter, self.SQUAT, 1, start_time=now)   # 3.8 s after the set: too soon
        now = stand_still(counter, self.SQUAT, 3.0, now)              # 6.8 s after the set, 3 s after that rep
        self.assertGreater(counter.rest_left(now), 0.0)
        now = perform_reps(counter, self.SQUAT, 1, start_time=now)   # still too soon
        self.assertEqual(counter.count, 8)
        now = stand_still(counter, self.SQUAT, 5.5, now)
        perform_reps(counter, self.SQUAT, 1, start_time=now)
        self.assertEqual(counter.count, 9)
        self.assertEqual(counter.not_counted, 2)

    def test_the_last_set_also_starts_a_rest(self):
        counter = RepCounter(self.SQUAT, reps_per_set=2, rest_seconds=5.0)
        now = perform_reps(counter, self.SQUAT, 4)   # sets of 2, no rest in between
        self.assertEqual(counter.count, 2)
        self.assertGreater(counter.rest_left(now), 0.0)

    def test_without_sets_or_rest_every_rep_counts(self):
        for counter in (RepCounter(self.SQUAT), RepCounter(self.SQUAT, reps_per_set=8),
                        RepCounter(self.SQUAT, reps_per_set=8, rest_seconds=0.0)):
            now = perform_reps(counter, self.SQUAT, 9)
            self.assertEqual(counter.count, 9)
            self.assertEqual(counter.rest_left(now), 0.0)

    def test_rest_seconds_from_env(self):
        with mock.patch.dict(os.environ, {'SET_REST_SECONDS': ''}):
            self.assertEqual(set_rest_seconds_from_env(), 5.0)
        with mock.patch.dict(os.environ, {'SET_REST_SECONDS': '0'}):
            self.assertEqual(set_rest_seconds_from_env(), 0.0)
        with mock.patch.dict(os.environ, {'SET_REST_SECONDS': '30'}):
            self.assertEqual(set_rest_seconds_from_env(), 30.0)
        with mock.patch.dict(os.environ, {'SET_REST_SECONDS': 'five'}):
            self.assertEqual(set_rest_seconds_from_env(), 5.0)


class ViewLimitsTests(unittest.TestCase):
    """Limits measured per view when training (models/rep_limits.json)."""

    LIMITS = {'GOBLET SQUAT': {'FRONT': [130.0, 160.0], 'LEFT': [100.0, 150.0], 'RIGHT': None}}

    def setUp(self):
        patcher = mock.patch('rep_counter.REP_LIMITS', self.LIMITS)
        patcher.start()
        self.addCleanup(patcher.stop)

    def _squats(self, counter, bottom, top, reps, now=0.0):
        for _ in range(reps):
            for degrees in (bottom, top):
                for _ in range(6):
                    now += 0.1
                    counter.update(body_with_angle('GOBLET SQUAT', degrees), now)
        return now

    def test_a_rep_seen_by_both_limits_counts_once(self):
        counter = RepCounter('GOBLET SQUAT')
        self._squats(counter, 80, 175, 5)
        self.assertEqual(counter.count, 5)

    def test_shallower_looking_front_reps_count_too(self):
        counter = RepCounter('GOBLET SQUAT')
        self._squats(counter, 120, 175, 5)
        self.assertEqual(counter.count, 5)

    def test_the_count_continues_when_the_member_turns(self):
        counter = RepCounter('GOBLET SQUAT')
        now = self._squats(counter, 120, 175, 3)
        self._squats(counter, 80, 155, 4, now)
        self.assertEqual(counter.count, 7)

    def test_the_coach_is_told_which_side_is_not_counted(self):
        self.assertEqual(uncounted_view_note('GOBLET SQUAT', 'RIGHT'),
                         'REPS NOT COUNTED FROM THE RIGHT - SHOW FRONT OR LEFT')
        self.assertIsNone(uncounted_view_note('GOBLET SQUAT', 'FRONT'))
        self.assertIsNone(uncounted_view_note('DUMBBELL ROW', 'RIGHT'))

    def test_countable_views(self):
        self.assertEqual(limits_for('GOBLET SQUAT'), [(130.0, 160.0), (100.0, 150.0)])
        self.assertFalse(view_is_countable('GOBLET SQUAT', 'RIGHT'))
        self.assertTrue(view_is_countable('GOBLET SQUAT', 'LEFT'))
        self.assertTrue(view_is_countable('DUMBBELL ROW', 'RIGHT'))  # not measured: built-in limits
        self.assertEqual(limits_for('DUMBBELL ROW'), [(105.0, 150.0)])


def single_leg_deadlift_body(bend, lifted='right', better_seen='left'):
    """(33, 4) side view: the body bent `bend` degrees forward (0 = standing, 90 = flat).

    The arms hang straight down; the lifted leg stays in line with the body,
    the other leg stands straight. better_seen: the side nearer the camera.
    """
    points = np.zeros((33, 4), dtype=np.float32)
    points[:, 3] = 0.8
    near = [L_SHOULDER, L_ELBOW, L_WRIST, L_HIP, L_KNEE, L_ANKLE] if better_seen == 'left' else \
        [R_SHOULDER, R_ELBOW, R_WRIST, R_HIP, R_KNEE, R_ANKLE]
    points[near, 3] = 0.95
    forward = np.array([math.sin(math.radians(bend)), -math.cos(math.radians(bend))])  # hip -> shoulder
    hip = np.array([0.5, 0.55])
    shoulder = hip + 0.25 * forward
    points[NOSE, :2] = shoulder + 0.08 * forward
    for hip_index, shoulder_index, elbow, wrist in ((L_HIP, L_SHOULDER, L_ELBOW, L_WRIST),
                                                    (R_HIP, R_SHOULDER, R_ELBOW, R_WRIST)):
        points[hip_index, :2] = hip
        points[shoulder_index, :2] = shoulder
        points[elbow, :2] = shoulder + (0.0, 0.13)
        points[wrist, :2] = shoulder + (0.0, 0.26)
    for side, knee, ankle in (('left', L_KNEE, L_ANKLE), ('right', R_KNEE, R_ANKLE)):
        leg = -forward if side == lifted else np.array([0.0, 1.0])
        points[knee, :2] = hip + 0.2 * leg
        points[ankle, :2] = hip + 0.4 * leg
    return points


class SingleLegDeadliftTests(unittest.TestCase):
    """Dumbbell Single Leg Deadlift (2026-12-13): counted whichever leg lifts."""

    def test_counted_whichever_leg_lifts_and_whichever_side_is_seen(self):
        with mock.patch('rep_counter.REP_LIMITS', {}):
            for lifted in ('left', 'right'):
                for seen in ('left', 'right'):
                    counter = RepCounter('DUMBBELL SINGLE LEG DEADLIFT')
                    now = 0.0
                    for bend in (0, 80, 0, 80, 0):
                        for _ in range(4):
                            now += 0.1
                            counter.update(single_leg_deadlift_body(bend, lifted, seen), now)
                    self.assertEqual(counter.count, 2, (lifted, seen))

    def test_the_hip_angle_would_miss_the_lifted_leg_side(self):
        # Why it is not counted like the Deadlift: the lifted leg stays in line with the body.
        body = single_leg_deadlift_body(80, lifted='left')
        self.assertGreater(joint_angle(body[L_SHOULDER, :2], body[L_HIP, :2], body[L_KNEE, :2]), 175.0)
        self.assertLess(joint_angle(body[R_SHOULDER, :2], body[R_HIP, :2], body[R_KNEE, :2]), 110.0)


class CountableExercisesTests(unittest.TestCase):
    def test_default_is_every_supported_exercise(self):
        with mock.patch.dict(os.environ, {'REP_EXERCISES': ''}):
            self.assertEqual(countable_exercises_from_env(), set(EXERCISE_ANGLES))

    def test_env_selects_and_drops_unsupported(self):
        with mock.patch.dict(os.environ, {'REP_EXERCISES': 'goblet squat, Dumbbell Row ,PLANK'}):
            self.assertEqual(countable_exercises_from_env(), {'GOBLET SQUAT', 'DUMBBELL ROW'})


if __name__ == '__main__':
    unittest.main()
