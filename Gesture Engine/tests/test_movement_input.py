"""The model judges the last 1.5 s of movement, the same way in training and live."""
import os
import sys
import unittest

import numpy as np
import pandas as pd

ENGINE_DIR = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, os.path.join(ENGINE_DIR, 'scripts'))
import train_model  # noqa: E402
from pose_features import (  # noqa: E402
    FRAME_INPUTS, L_WRIST, MODEL_INPUTS, MOVEMENT_FRAMES, MOVEMENT_INPUTS, MOVEMENT_JOINTS,
    TRAIN_TORSO_FALLBACK, model_input, model_input_from_rows, movement_features, scaled_model_input,
)

WRIST = MOVEMENT_JOINTS.index(L_WRIST)


def standing(wrist_y=0.55):
    """A visible standing body; the left wrist at wrist_y (normalized)."""
    points = np.zeros((33, 4), dtype=np.float32)
    points[:, 3] = 0.95
    layout = {0: (0.5, 0.20), 11: (0.45, 0.30), 12: (0.55, 0.30), 13: (0.42, 0.42), 14: (0.58, 0.42),
              15: (0.42, wrist_y), 16: (0.58, 0.55), 23: (0.46, 0.55), 24: (0.54, 0.55),
              25: (0.46, 0.72), 26: (0.54, 0.72), 27: (0.46, 0.90), 28: (0.54, 0.90)}
    for index in range(33):
        points[index, :2] = layout.get(index, (0.5, 0.20))
    return points


def row(points):
    return scaled_model_input(points, TRAIN_TORSO_FALLBACK)[0]


class MovementFeatureTests(unittest.TestCase):
    def test_sizes(self):
        self.assertEqual(MOVEMENT_INPUTS, len(MOVEMENT_JOINTS) * 9)
        self.assertEqual(MODEL_INPUTS, FRAME_INPUTS + MOVEMENT_INPUTS)
        self.assertEqual(model_input_from_rows([row(standing())] * 5).shape, (1, MODEL_INPUTS))

    def test_a_still_body_has_no_movement(self):
        np.testing.assert_allclose(movement_features([row(standing())] * MOVEMENT_FRAMES), 0, atol=1e-6)

    def test_a_raised_wrist_shows_how_far_and_which_way_it_went(self):
        rows = [row(standing(y)) for y in np.linspace(0.55, 0.25, MOVEMENT_FRAMES)]
        feats = movement_features(rows).reshape(3, len(MOVEMENT_JOINTS), 3)  # range, std, last-first
        travel = rows[-1].reshape(33, 4)[L_WRIST, 1] - rows[0].reshape(33, 4)[L_WRIST, 1]
        self.assertAlmostEqual(float(feats[0, WRIST, 1]), abs(float(travel)), places=5)
        self.assertLess(feats[2, WRIST, 1], 0)  # went up (image y gets smaller)
        self.assertEqual(float(feats[0, MOVEMENT_JOINTS.index(23), 1]), 0.0)  # hips did not move

    def test_same_still_pose_different_movement_gives_different_input(self):
        # Arms down at the bottom of a lateral raise vs arms down while idle:
        # the same frame, told apart only by what happened just before.
        raising = model_input_from_rows([row(standing(y)) for y in (0.30, 0.40, 0.50, 0.55)])
        idle = model_input_from_rows([row(standing(0.55))] * 4)
        np.testing.assert_array_equal(raising[0, :FRAME_INPUTS], idle[0, :FRAME_INPUTS])
        self.assertFalse(np.array_equal(raising, idle))


class LiveInputTests(unittest.TestCase):
    def test_old_single_frame_models_still_work(self):
        window = [standing(y) for y in (0.40, 0.55)]
        out = model_input(window, TRAIN_TORSO_FALLBACK, FRAME_INPUTS)
        np.testing.assert_array_equal(out, scaled_model_input(window[-1], TRAIN_TORSO_FALLBACK))

    def test_live_input_equals_the_training_input(self):
        window = [standing(y) for y in (0.30, 0.40, 0.50, 0.55)]
        live = model_input(window, TRAIN_TORSO_FALLBACK)
        trained = model_input_from_rows([row(points) for points in window])
        np.testing.assert_allclose(live, trained, rtol=1e-6)

    def test_hidden_torso_now_gives_nothing_and_hidden_earlier_frames_are_skipped(self):
        hidden = standing()
        hidden[[11, 12, 23, 24], 3] = 0.1
        self.assertIsNone(model_input([standing(), hidden], TRAIN_TORSO_FALLBACK))
        self.assertEqual(model_input([hidden, standing()], TRAIN_TORSO_FALLBACK).shape, (1, MODEL_INPUTS))


class TrainingInputTests(unittest.TestCase):
    def frames(self, label, person, ys):
        return [dict(zip(train_model.FEATURES, row(standing(y))), class_label=label, person=person, view='FRONT')
                for y in ys]

    def test_windows_stay_inside_one_recording_and_hold_at_most_15_frames(self):
        moving = np.linspace(0.25, 0.55, 20)
        data = pd.DataFrame(self.frames('DUMBBELL LATERAL RAISE', 'ana', moving)
                            + self.frames('IDLE', 'ana', [0.55] * 5))
        inputs = train_model.model_inputs(data)
        self.assertEqual(inputs.shape, (25, MODEL_INPUTS))
        # The IDLE frames: no movement carried over from the raise before them.
        np.testing.assert_allclose(inputs[20, FRAME_INPUTS:], 0, atol=1e-6)
        np.testing.assert_allclose(inputs[24, FRAME_INPUTS:], 0, atol=1e-6)
        expected = model_input_from_rows(data[train_model.FEATURES].to_numpy(np.float32)[19 - MOVEMENT_FRAMES + 1:20])
        np.testing.assert_allclose(inputs[19], expected[0], rtol=1e-6)


if __name__ == '__main__':
    unittest.main()
