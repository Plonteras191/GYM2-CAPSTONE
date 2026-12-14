"""Who verifies what in today's plan (2026-12-15).

The camera verifies every exercise, also a Hammer Curl and a Biceps Curl
planned the same day (they went to the coach until 2026-12-15). Only an
exercise planned twice still shows COACH VERIFY.
"""

import os
import sys
import unittest
from unittest import mock

import numpy as np

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))

import gesture_engine as ge  # noqa: E402  (importing opens no camera and starts no thread)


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

    def test_the_camera_verifies_a_hammer_curl_planned_with_a_biceps_curl(self):
        plan, coach_verifies = self.load(('DUMBBELL HAMMER CURL', 'DUMBBELL HAMMER CURL'),
                                         ('DUMBBELL BICEPS CURL', None),  # planned before the camera checked it
                                         ('GOBLET SQUAT', 'GOBLET SQUAT'))
        self.assertEqual(plan, {'DUMBBELL HAMMER CURL', 'DUMBBELL BICEPS CURL', 'GOBLET SQUAT'})
        self.assertEqual(coach_verifies, set())

    def test_an_exercise_planned_twice_still_goes_to_the_coach(self):
        _, coach_verifies = self.load(('GOBLET SQUAT', 'GOBLET SQUAT'), ('GOBLET SQUAT', 'GOBLET SQUAT'))
        self.assertEqual(coach_verifies, {'GOBLET SQUAT'})


if __name__ == '__main__':
    unittest.main()
