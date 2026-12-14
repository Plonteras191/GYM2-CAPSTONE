"""Calf raises and shrugs hardly move the body: they must not be "NOT MOVING"."""
import os
import sys
import unittest

import numpy as np
import pandas as pd

ENGINE_DIR = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, ENGINE_DIR)
sys.path.insert(0, os.path.join(ENGINE_DIR, 'scripts'))
import train_model  # noqa: E402
from pose_features import (  # noqa: E402
    NEW_CLASSES, SMALL_MOVEMENT_EXERCISES, checkable_at_motion, confidence_needed,
)

CALF, SQUAT = 'DUMBBELL STANDING CALF RAISE', 'GOBLET SQUAT'


class SmallMovementTests(unittest.TestCase):
    def test_a_calf_raise_is_checked_at_its_own_small_movement(self):
        self.assertEqual(checkable_at_motion({CALF, SQUAT}, 0.08, 0.15), {CALF})

    def test_other_exercises_still_need_to_move(self):
        self.assertEqual(checkable_at_motion({SQUAT}, 0.08, 0.15), set())

    def test_standing_completely_still_checks_nothing(self):
        self.assertEqual(checkable_at_motion({CALF, SQUAT}, 0.02, 0.15), set())

    def test_everything_is_checked_while_moving_or_not_yet_known(self):
        self.assertEqual(checkable_at_motion({CALF, SQUAT}, 0.5, 0.15), {CALF, SQUAT})
        self.assertEqual(checkable_at_motion({CALF, SQUAT}, None, 0.15), {CALF, SQUAT})

    def test_only_they_get_the_lower_confidence_and_the_coach_verifies_them(self):
        self.assertEqual(confidence_needed(CALF, 0.7), 0.5)
        self.assertEqual(confidence_needed(SQUAT, 0.7), 0.7)
        self.assertTrue(SMALL_MOVEMENT_EXERCISES <= set(NEW_CLASSES))


class StillFrameTests(unittest.TestCase):
    """Standing still inside an exercise recording is not taught as the exercise."""

    @staticmethod
    def recording(label, moving):
        body = np.zeros((33, 4), dtype=np.float32)
        body[:, 3] = 0.95
        for index, xy in {11: (.45, .3), 12: (.55, .3), 13: (.42, .42), 14: (.58, .42), 15: (.42, .55), 16: (.58, .55),
                          23: (.46, .55), 24: (.54, .55), 25: (.46, .72), 26: (.54, .72),
                          27: (.46, .9), 28: (.54, .9)}.items():
            body[index, :2] = xy
        rows = []
        for step in range(40):
            points = body.copy()
            if moving:
                points[[13, 14, 15, 16], 1] -= 0.1 * (step % 10) / 5
            rows.append(points.ravel())
        frame = pd.DataFrame(rows, columns=train_model.FEATURES)
        return frame.assign(class_label=label, person='ana', view='FRONT')

    def still(self, label, moving):
        return train_model.still_frames(self.recording(label, moving)).sum()

    def test_still_frames(self):
        self.assertGreater(self.still(SQUAT, False), 25)
        self.assertEqual(self.still(SQUAT, True), 0)
        self.assertEqual(self.still('IDLE', False), 0)
        self.assertEqual(self.still(CALF, False), 0)


if __name__ == '__main__':
    unittest.main()
