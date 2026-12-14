"""One person at a time (monitoring.FocusLock) and body-position checks
(pose_features.posture_fits)."""
import json
import os
import unittest
from unittest import mock

import numpy as np

from monitoring import FocusLock
from pose_features import (
    IDLE_LABEL,
    NEW_CLASSES,
    RECORDED_CLASSES,
    REQUIRED_JOINTS,
    TRAINING_LABELS,
    WORKOUT_CLASSES,
    body_view,
    camera_classes_by_key,
    not_checked_classes,
    posture_fits,
    torso_tilt,
)
from rep_counter import EXERCISE_ANGLES
from workout_prediction import select_assigned_prediction

STANDING_EXERCISES = (
    'STANDING OVERHEAD PRESS', 'DUMBBELL HAMMER CURL', 'GOBLET SQUAT',
    'DUMBBELL LUNGE', 'DUMBBELL LATERAL RAISE',
    'DUMBBELL SHRUG', 'DUMBBELL FRONT RAISE', 'DUMBBELL UPRIGHT ROW',
    'DUMBBELL BICEPS CURL', 'DUMBBELL STANDING TRICEPS EXTENSION',
    'DUMBBELL STEP UP', 'DUMBBELL STANDING CALF RAISE',
)


def body(layout):
    """(33, 4) points from {landmark index: (x, y)}; the rest sit at the nose."""
    points = np.zeros((33, 4), dtype=np.float32)
    for index in range(33):
        x, y = layout.get(index, layout[0])
        points[index] = (x, y, 0.0, 0.95)
    return points


def mirrored(left_side):
    """Side view: both body sides at the same spot (the far side is hidden behind)."""
    layout = {0: left_side['nose']}
    for name, (left, right) in {
        'shoulder': (11, 12), 'elbow': (13, 14), 'wrist': (15, 16),
        'hip': (23, 24), 'knee': (25, 26), 'ankle': (27, 28),
    }.items():
        layout[left] = layout[right] = left_side[name]
    return body(layout)


STANDING = mirrored({
    'nose': (0.50, 0.20), 'shoulder': (0.50, 0.30), 'elbow': (0.50, 0.42), 'wrist': (0.50, 0.53),
    'hip': (0.50, 0.52), 'knee': (0.50, 0.70), 'ankle': (0.50, 0.88),
})
SQUAT_BOTTOM = mirrored({
    'nose': (0.42, 0.42), 'shoulder': (0.44, 0.50), 'elbow': (0.36, 0.52), 'wrist': (0.30, 0.52),
    'hip': (0.55, 0.69), 'knee': (0.40, 0.72), 'ankle': (0.45, 0.88),
})
# Lying flat, seen from the side.
LYING = mirrored({
    'nose': (0.20, 0.50), 'shoulder': (0.25, 0.52), 'elbow': (0.25, 0.62), 'wrist': (0.25, 0.72),
    'hip': (0.47, 0.56), 'knee': (0.62, 0.60), 'ankle': (0.77, 0.64),
})

class PostureTests(unittest.TestCase):
    def test_torso_tilt(self):
        self.assertAlmostEqual(torso_tilt(STANDING), 0.0, places=3)
        self.assertGreater(torso_tilt(LYING), 75.0)

    def test_standing_exercises_fit_only_a_standing_body(self):
        for exercise in STANDING_EXERCISES:
            self.assertTrue(posture_fits(exercise, STANDING), exercise)
            self.assertFalse(posture_fits(exercise, LYING), exercise)

    def test_bottom_of_a_squat_still_counts_as_standing(self):
        self.assertTrue(posture_fits('GOBLET SQUAT', SQUAT_BOTTOM))

    def test_bench_and_bent_over_exercises_have_no_position_rule(self):
        for exercise in set(RECORDED_CLASSES) - set(STANDING_EXERCISES):
            for points in (STANDING, LYING):
                self.assertTrue(posture_fits(exercise, points), exercise)

    def test_aspect_ratio_is_applied(self):
        # Shoulders 0.1 to the side of the hips and 0.15 above: 34 degrees in
        # normalized units, but 50 degrees on a 16:9 frame.
        leaning = STANDING.copy()
        leaning[[11, 12], :2] = (0.60, 0.37)
        self.assertLess(torso_tilt(leaning), 40.0)
        self.assertGreater(torso_tilt(leaning, aspect=16 / 9), 49.0)

    def test_hidden_torso_or_unknown_exercise_always_fits(self):
        hidden = LYING.copy()
        hidden[[11, 12, 23, 24], 3] = 0.1
        self.assertTrue(posture_fits('DUMBBELL HAMMER CURL', hidden))
        self.assertTrue(posture_fits('BURPEE', LYING))

    def test_feet_out_of_view_skips_the_feet_rule(self):
        no_feet = STANDING.copy()
        no_feet[[25, 26, 27, 28], 3] = 0.1
        self.assertTrue(posture_fits('DUMBBELL HAMMER CURL', no_feet))

    def test_training_labels(self):
        self.assertEqual(len(WORKOUT_CLASSES), 25)  # the camera checks all of them since 2026-12-14
        self.assertEqual(len(NEW_CLASSES), 0)
        self.assertFalse(set(WORKOUT_CLASSES) & set(NEW_CLASSES))
        self.assertEqual(len(set(RECORDED_CLASSES)), 25)  # 5 per body part
        # Every exercise that can be recorded can be checked and counted once it goes live.
        self.assertEqual(set(REQUIRED_JOINTS), set(RECORDED_CLASSES))
        self.assertEqual(set(EXERCISE_ANGLES), set(RECORDED_CLASSES))
        self.assertEqual(TRAINING_LABELS[-1], IDLE_LABEL)
        self.assertNotIn(IDLE_LABEL, RECORDED_CLASSES)
        # The engine matches tasks by letters and digits only: no two may look alike.
        keys = {''.join(c for c in label if c.isalnum()) for label in RECORDED_CLASSES}
        self.assertEqual(len(keys), len(RECORDED_CLASSES))

    def test_same_labels_as_the_training_plan_library(self):
        library = os.path.join(os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__)))),
                               'frontend', 'public', 'dataset', 'data', 'exercises.json')
        with open(library, encoding='utf-8') as library_file:
            exercises = json.load(library_file)
        # Exercises the camera has not learned have no class: the coach checks them.
        camera_classes = {exercise['gesture_class'] for exercise in exercises if exercise['gesture_class']}
        self.assertEqual(camera_classes, set(WORKOUT_CLASSES))
        # ...and they are the ones that can be recorded and trained (NEW_CLASSES).
        coach_checked = {exercise['label'] for exercise in exercises if not exercise['gesture_class']}
        self.assertEqual(coach_checked, set(NEW_CLASSES))


class NotCheckedYetTests(unittest.TestCase):
    """A trained NEW_CLASSES exercise stays with the coach until it goes live,
    but competes in every answer (the stricter rule, 2026-12-13)."""

    MODEL_CLASSES = ['DUMBBELL BICEPS CURL', 'DUMBBELL HAMMER CURL', 'GOBLET SQUAT', 'IDLE']

    def setUp(self):
        # The camera checks every exercise since 2026-12-14: as if the Biceps
        # Curl had been given back to the coach.
        checked = tuple(label for label in WORKOUT_CLASSES if label != 'DUMBBELL BICEPS CURL')
        patcher = mock.patch('pose_features.WORKOUT_CLASSES', checked)
        patcher.start()
        self.addCleanup(patcher.stop)

    def test_tasks_only_match_exercises_the_camera_checks(self):
        self.assertEqual(camera_classes_by_key(self.MODEL_CLASSES),
                         {'DUMBBELLHAMMERCURL': 'DUMBBELL HAMMER CURL', 'GOBLETSQUAT': 'GOBLET SQUAT'})
        self.assertEqual(camera_classes_by_key(None), {})

    def test_not_checked_classes(self):
        self.assertEqual(not_checked_classes(self.MODEL_CLASSES), {'DUMBBELL BICEPS CURL'})
        self.assertEqual(not_checked_classes(['GOBLET SQUAT', 'IDLE']), set())
        self.assertEqual(not_checked_classes(None), set())

    def test_the_coachs_exercise_competes_with_the_camera_ones(self):
        # Split between the hammer curl and the coach's biceps curl: the
        # strongest answer wins at any percentage (since 2026-12-14; 40% was
        # below the old limit of 45%).
        answer = select_assigned_prediction([0.30, 0.40, 0.10, 0.20], self.MODEL_CLASSES,
                                            {'DUMBBELL HAMMER CURL'})
        self.assertEqual(answer[0], 'DUMBBELL HAMMER CURL')
        # Mostly sure it is the coach's exercise: the hammer curl task is not verified.
        answer = select_assigned_prediction([0.80, 0.10, 0.05, 0.05], self.MODEL_CLASSES,
                                            {'DUMBBELL HAMMER CURL'})
        self.assertEqual(answer[0], 'WAITING')
        answer = select_assigned_prediction([0.40, 0.30, 0.10, 0.20], self.MODEL_CLASSES,
                                            {'DUMBBELL HAMMER CURL'})
        self.assertEqual(answer[0], 'WAITING')
        # Clearly the hammer curl: verified as before.
        answer = select_assigned_prediction([0.10, 0.80, 0.05, 0.05], self.MODEL_CLASSES,
                                            {'DUMBBELL HAMMER CURL'})
        self.assertEqual(answer[0], 'DUMBBELL HAMMER CURL')


class BodyViewTests(unittest.TestCase):
    def shoulders(self, across, depth, visibility=0.9):
        """Left minus right shoulder: across the image, and in depth."""
        points = np.zeros((33, 4), dtype=np.float32)
        points[11] = (0.5 + across / 2, 0.3, depth / 2, visibility)
        points[12] = (0.5 - across / 2, 0.3, -depth / 2, visibility)
        return points

    def test_views(self):
        # The values measured on the gym's own recordings (2026-12-01).
        self.assertEqual(body_view(self.shoulders(0.08, -0.01)), 'FRONT')
        self.assertEqual(body_view(self.shoulders(0.01, -0.30)), 'LEFT')
        self.assertEqual(body_view(self.shoulders(0.01, 0.30)), 'RIGHT')
        self.assertEqual(body_view(self.shoulders(-0.08, 0.01)), 'BACK')

    def test_hidden_shoulders(self):
        self.assertIsNone(body_view(self.shoulders(0.08, 0.0, visibility=0.1)))


class FocusLockTests(unittest.TestCase):
    def test_nobody_in_view(self):
        self.assertIsNone(FocusLock().choose([], now=0.0))

    def test_prefers_a_member_with_a_plan_then_the_largest_body(self):
        lock = FocusLock()
        self.assertEqual(lock.choose([(1, False, 9000), (2, True, 100), (3, True, 500)], now=0.0), 3)

    def test_keeps_the_same_member_while_in_view(self):
        lock = FocusLock()
        lock.choose([(1, True, 100)], now=0.0)
        # A closer member with a plan walks in: the first keeps the turn.
        self.assertEqual(lock.choose([(1, True, 100), (2, True, 9000)], now=1.0), 1)
        self.assertEqual(lock.choose([(1, True, 100), (2, True, 9000)], now=10.0), 1)

    def test_keeps_the_turn_for_a_moment_after_leaving_view(self):
        lock = FocusLock(release_seconds=3.0)
        lock.choose([(1, True, 100)], now=0.0)
        self.assertEqual(lock.choose([(2, True, 100)], now=2.0), 1)   # still their turn
        self.assertEqual(lock.choose([(1, True, 100), (2, True, 100)], now=2.5), 1)  # back in view
        self.assertEqual(lock.choose([(2, True, 100)], now=5.0), 1)   # 2.5 s gone
        self.assertEqual(lock.choose([(2, True, 100)], now=5.6), 2)   # 3.1 s gone: next member

    def test_released_when_everyone_leaves(self):
        lock = FocusLock(release_seconds=3.0)
        lock.choose([(1, True, 100)], now=0.0)
        self.assertIsNone(lock.choose([], now=4.0))
        self.assertEqual(lock.choose([(2, False, 100)], now=4.1), 2)


class SubscriptionTagTests(unittest.TestCase):
    def test_only_expired_members_are_asked_to_renew(self):
        from monitoring import subscription_tag

        self.assertEqual(
            [subscription_tag(status) for status in ('active', 'paused', 'expired', 'none', None)],
            ['', ' - PAUSED', ' - RENEW', '', ''],
        )


if __name__ == '__main__':
    unittest.main()
