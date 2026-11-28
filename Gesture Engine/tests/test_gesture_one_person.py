"""One person at a time (monitoring.FocusLock) and body-position checks
(pose_features.posture_fits)."""
import unittest

import numpy as np

from monitoring import FocusLock
from pose_features import (
    IDLE_LABEL,
    TRAINING_LABELS,
    WORKOUT_CLASSES,
    posture_fits,
    torso_tilt,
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
PUSH_UP_TOP = mirrored({
    'nose': (0.20, 0.50), 'shoulder': (0.25, 0.52), 'elbow': (0.25, 0.62), 'wrist': (0.25, 0.72),
    'hip': (0.47, 0.56), 'knee': (0.62, 0.60), 'ankle': (0.77, 0.64),
})
SIT_UP_LYING = mirrored({
    'nose': (0.20, 0.70), 'shoulder': (0.25, 0.71), 'elbow': (0.22, 0.66), 'wrist': (0.20, 0.68),
    'hip': (0.45, 0.72), 'knee': (0.55, 0.60), 'ankle': (0.66, 0.72),
})
SIT_UP_TOP = mirrored({
    'nose': (0.42, 0.45), 'shoulder': (0.42, 0.52), 'elbow': (0.46, 0.58), 'wrist': (0.50, 0.58),
    'hip': (0.45, 0.72), 'knee': (0.55, 0.60), 'ankle': (0.66, 0.72),
})


class PostureTests(unittest.TestCase):
    def test_torso_tilt(self):
        self.assertAlmostEqual(torso_tilt(STANDING), 0.0, places=3)
        self.assertGreater(torso_tilt(PUSH_UP_TOP), 75.0)

    def test_standing_fits_only_standing_exercises(self):
        for exercise in ('CURL', 'SQUAT', 'LUNGE'):
            self.assertTrue(posture_fits(exercise, STANDING), exercise)
        for exercise in ('PUSH UP', 'MOUNTAIN CLIMBER', 'SIT UP', 'CRUNCH'):
            self.assertFalse(posture_fits(exercise, STANDING), exercise)

    def test_bottom_of_a_squat_still_counts_as_standing(self):
        self.assertTrue(posture_fits('SQUAT', SQUAT_BOTTOM))
        self.assertFalse(posture_fits('SIT UP', SQUAT_BOTTOM))

    def test_push_up_position(self):
        self.assertTrue(posture_fits('PUSH UP', PUSH_UP_TOP))
        self.assertTrue(posture_fits('MOUNTAIN CLIMBER', PUSH_UP_TOP))
        for exercise in ('CURL', 'SQUAT', 'LUNGE', 'SIT UP', 'CRUNCH'):
            self.assertFalse(posture_fits(exercise, PUSH_UP_TOP), exercise)

    def test_sit_up_lying_and_sitting_up(self):
        for points in (SIT_UP_LYING, SIT_UP_TOP):
            self.assertTrue(posture_fits('SIT UP', points))
            self.assertTrue(posture_fits('CRUNCH', points))
            self.assertFalse(posture_fits('PUSH UP', points))  # knees bent
            self.assertFalse(posture_fits('CURL', points))     # hips on the floor
            self.assertFalse(posture_fits('SQUAT', points))

    def test_aspect_ratio_is_applied(self):
        # Shoulders 0.1 to the side of the hips and 0.15 above: 34 degrees in
        # normalized units, but 50 degrees on a 16:9 frame.
        leaning = STANDING.copy()
        leaning[[11, 12], :2] = (0.60, 0.37)
        self.assertLess(torso_tilt(leaning), 40.0)
        self.assertGreater(torso_tilt(leaning, aspect=16 / 9), 49.0)

    def test_hidden_torso_or_unknown_exercise_always_fits(self):
        hidden = PUSH_UP_TOP.copy()
        hidden[[11, 12, 23, 24], 3] = 0.1
        self.assertTrue(posture_fits('CURL', hidden))
        self.assertTrue(posture_fits('BURPEE', STANDING))

    def test_feet_out_of_view_skips_the_feet_rule(self):
        no_feet = SIT_UP_LYING.copy()
        no_feet[[27, 28], 3] = 0.1
        self.assertTrue(posture_fits('SIT UP', no_feet))  # lying: tilt is enough
        standing_no_feet = STANDING.copy()
        standing_no_feet[[25, 26, 27, 28], 3] = 0.1
        self.assertTrue(posture_fits('CURL', standing_no_feet))

    def test_training_labels(self):
        self.assertEqual(len(WORKOUT_CLASSES), 7)
        self.assertIn(IDLE_LABEL, TRAINING_LABELS)
        self.assertNotIn(IDLE_LABEL, WORKOUT_CLASSES)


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


if __name__ == '__main__':
    unittest.main()
