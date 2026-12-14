"""Exercises the camera cannot tell apart (2026-12-13).

A Hammer Curl and a Biceps Curl differ only in the grip, which body points
cannot show. When a member has both today, the camera must not guess which
one it saw: the coach verifies them (COACH VERIFY), like an exercise planned
twice.
"""

import os
import sys
import unittest
from unittest import mock

import numpy as np

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))

from pose_features import LOOK_ALIKE_PAIRS, TRAINING_LABELS, WORKOUT_CLASSES, look_alike_conflicts  # noqa: E402
import gesture_engine as ge  # noqa: E402  (importing opens no camera and starts no thread)


class LookAlikeConflictTests(unittest.TestCase):
    def test_both_planned(self):
        self.assertEqual(look_alike_conflicts({'DUMBBELL HAMMER CURL', 'DUMBBELL BICEPS CURL', 'GOBLET SQUAT'}),
                         {'DUMBBELL HAMMER CURL', 'DUMBBELL BICEPS CURL'})

    def test_one_of_them_alone_is_no_conflict(self):
        self.assertEqual(look_alike_conflicts({'DUMBBELL HAMMER CURL', 'GOBLET SQUAT'}), set())
        self.assertEqual(look_alike_conflicts(set()), set())

    def test_any_spelling_of_the_task_name(self):
        self.assertEqual(look_alike_conflicts(['dumbbell hammer curl', 'Dumbbell Biceps-Curl']),
                         {'DUMBBELL HAMMER CURL', 'DUMBBELL BICEPS CURL'})

    def test_the_row_has_no_look_alike_since_the_palm_rotational_row_left(self):
        # 2026-12-13: the Palm Rotational Row, which only turns the palms, left the library.
        self.assertEqual(look_alike_conflicts({'DUMBBELL ROW', 'DUMBBELL SINGLE LEG DEADLIFT'}), set())
        self.assertNotIn('DUMBBELL PALM ROTATIONAL ROW', TRAINING_LABELS)

    def test_every_pair_is_in_the_library_and_has_a_camera_exercise(self):
        # A swapped-out exercise must leave this list too.
        for pair in LOOK_ALIKE_PAIRS:
            self.assertTrue(set(pair) <= set(TRAINING_LABELS), pair)
            self.assertTrue(set(pair) & set(WORKOUT_CLASSES), pair)


class FakeResponse:
    def __init__(self, body):
        self.status_code = 200
        self.headers = {}
        self._body = body

    def json(self):
        return self._body

    def raise_for_status(self):
        pass


class TodaysPlanTests(unittest.TestCase):
    """refresh_workout_plans: what the camera checks for member 7 today."""

    def setUp(self):
        self.saved = (ge.ml_classes, ge.workout_plans, ge.ambiguous_workout_plans,
                      ge.workout_targets, ge.workout_plans_loaded)
        ge.ml_classes = np.array(['DUMBBELL BICEPS CURL', 'DUMBBELL HAMMER CURL', 'GOBLET SQUAT', 'IDLE'],
                                 dtype=object)
        self.printed = mock.patch('builtins.print')
        self.printed.start()

    def tearDown(self):
        self.printed.stop()
        (ge.ml_classes, ge.workout_plans, ge.ambiguous_workout_plans,
         ge.workout_targets, ge.workout_plans_loaded) = self.saved

    def load(self, *tasks):
        """tasks: (exercise label, gesture_class or None for the coach's ones)."""
        body = [
            {'id': number, 'member_id': 7, 'exercise': f'ASSIGNED:{label}', 'gesture_class': gesture_class,
             'sets': 3, 'reps': 8, 'counted_reps': 0}
            for number, (label, gesture_class) in enumerate(tasks, 1)
        ]
        with mock.patch.object(ge.requests, 'get', return_value=FakeResponse(body)):
            ge.refresh_workout_plans()
        return ge.workout_plans.get('7', set()), ge.ambiguous_workout_plans.get('7', set())

    def test_the_coach_verifies_a_hammer_curl_planned_with_a_biceps_curl(self):
        plan, coach_verifies = self.load(('DUMBBELL HAMMER CURL', 'DUMBBELL HAMMER CURL'),
                                         ('DUMBBELL BICEPS CURL', None),  # planned before the camera checked it
                                         ('GOBLET SQUAT', 'GOBLET SQUAT'))
        self.assertEqual(plan, {'DUMBBELL HAMMER CURL', 'DUMBBELL BICEPS CURL', 'GOBLET SQUAT'})
        # The Goblet Squat is still checked by the camera.
        self.assertEqual(coach_verifies, {'DUMBBELL HAMMER CURL', 'DUMBBELL BICEPS CURL'})

    def test_without_its_look_alike_the_camera_checks_it(self):
        plan, coach_verifies = self.load(('DUMBBELL HAMMER CURL', 'DUMBBELL HAMMER CURL'),
                                         ('GOBLET SQUAT', 'GOBLET SQUAT'))
        self.assertEqual(plan, {'DUMBBELL HAMMER CURL', 'GOBLET SQUAT'})
        self.assertEqual(coach_verifies, set())

    def test_an_exercise_planned_twice_still_goes_to_the_coach(self):
        _, coach_verifies = self.load(('GOBLET SQUAT', 'GOBLET SQUAT'), ('GOBLET SQUAT', 'GOBLET SQUAT'))
        self.assertEqual(coach_verifies, {'GOBLET SQUAT'})


if __name__ == '__main__':
    unittest.main()
