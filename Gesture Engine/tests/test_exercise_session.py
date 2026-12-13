"""A member may do today's pending exercises in any order (exercise_session.py)."""

import math
import os
import sys
import unittest

import numpy as np

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))

from exercise_session import RepSession, movement_fits, possible_exercises  # noqa: E402
from workout_prediction import select_assigned_prediction  # noqa: E402

CURL, LUNGE = 'DUMBBELL HAMMER CURL', 'DUMBBELL LUNGE'
PENDING = {CURL, LUNGE}
FPS = 10


def body(elbow=175.0, knee=175.0):
    """Upright body seen from the side with these elbow and knee angles."""
    points = np.zeros((33, 4), dtype=np.float32)
    points[:, 3] = 0.9

    def place(left, right, x, y):
        points[left, :2] = points[right, :2] = (x, y)

    def swing(origin, length, degrees):
        turn = math.radians(180.0 - degrees)
        return origin[0] + length * math.sin(turn), origin[1] + length * math.cos(turn)

    points[0, :2] = (0.5, 0.2)
    place(11, 12, 0.5, 0.3)
    place(13, 14, 0.5, 0.4)
    place(15, 16, *swing((0.5, 0.4), 0.1, elbow))
    place(23, 24, 0.5, 0.5)
    place(25, 26, 0.5, 0.65)
    place(27, 28, *swing((0.5, 0.65), 0.15, knee))
    return points


def wave(low, high, seconds, start=0.0, joint='elbow', period=2.0):
    """Samples of one joint bending between `high` and `low` once per period."""
    samples = []
    for index in range(int(seconds * FPS)):
        when = index / FPS
        angle = high - (high - low) * (1 - math.cos(2 * math.pi * when / period)) / 2
        samples.append((start + when, body(**{joint: angle})))
    return samples


def curls(seconds, start=0.0):
    return wave(30, 175, seconds, start)


def lunges(seconds, start=0.0):
    return wave(70, 175, seconds, start, joint='knee')


def run(session, samples, exercise, confirmed_from=0, total=50, **kwargs):
    entry = None
    for index in range(len(samples)):
        entry = session.step(
            exercise, index >= confirmed_from, samples[:index + 1], total,
            lead_in=3.0, longest_replay=8.0, **kwargs)
    return entry


class MovementTests(unittest.TestCase):
    def test_curls_are_never_possible_lunges(self):
        self.assertEqual(possible_exercises(PENDING, curls(3)), {CURL})

    def test_lunges_are_never_possible_curls(self):
        self.assertEqual(possible_exercises(PENDING, lunges(3)), {LUNGE})

    def test_standing_is_no_exercise(self):
        self.assertEqual(possible_exercises(PENDING, [(i / FPS, body()) for i in range(30)]), set())

    def test_one_glitch_frame_is_not_movement(self):
        samples = [(i / FPS, body()) for i in range(30)]
        samples[15] = (1.5, body(knee=60))
        self.assertFalse(movement_fits(LUNGE, samples))

    def test_too_little_history_is_not_movement(self):
        self.assertFalse(movement_fits(CURL, []))
        self.assertFalse(movement_fits(CURL, curls(0.5)))

    def test_old_movement_is_forgotten(self):
        samples = curls(3) + [(3 + i / FPS, body()) for i in range(40)]
        self.assertFalse(movement_fits(CURL, samples))

    def test_exercise_without_a_rule_is_not_limited(self):
        self.assertTrue(movement_fits('CRUNCH', []))

    def test_hidden_legs_rule_out_the_lunge_only(self):
        samples = curls(3)
        for _, points in samples:
            points[[25, 26, 27, 28], 3] = 0.1
        self.assertEqual(possible_exercises(PENDING, samples), {CURL})


class RuledOutPredictionTests(unittest.TestCase):
    CLASSES = [CURL, 'IDLE', LUNGE]

    def test_a_ruled_out_exercise_does_not_hide_the_real_one(self):
        self.assertEqual(select_assigned_prediction([0.4, 0.1, 0.5], self.CLASSES, {CURL})[0], 'WAITING')
        label, confidence = select_assigned_prediction([0.4, 0.1, 0.5], self.CLASSES, {CURL}, ruled_out={LUNGE})
        self.assertEqual(label, CURL)
        self.assertAlmostEqual(confidence, 0.8)

    def test_idle_is_still_idle(self):
        self.assertEqual(
            select_assigned_prediction([0.1, 0.7, 0.2], self.CLASSES, {CURL}, ruled_out={LUNGE})[0], 'WAITING')

    def test_does_not_guess_from_a_tiny_remainder(self):
        self.assertEqual(
            select_assigned_prediction([0.1, 0.02, 0.88], self.CLASSES, {CURL}, ruled_out={LUNGE})[0], 'WAITING')


class RepSessionTests(unittest.TestCase):
    def test_counts_the_second_task_first(self):
        session = RepSession()
        self.assertEqual(run(session, curls(10), CURL)['counter'].count, 5)
        self.assertNotIn(LUNGE, session.entries)

    def test_saved_lunge_reps_do_not_make_stray_lunge_readings_count(self):
        # The reported case: 5 lunges already saved, the member is curling.
        session = RepSession()
        samples = curls(6)
        for index in range(len(samples)):
            stray = index % 7 == 3
            session.step(LUNGE if stray else CURL, not stray, samples[:index + 1], 10,
                         saved=5 if stray else 0, lead_in=3.0, longest_replay=8.0)
        self.assertEqual(session.confirmed, CURL)
        self.assertEqual(session.entries[LUNGE]['counter'].count, 5)
        self.assertEqual(session.entries[CURL]['counter'].count, 3)

    def test_unconfirmed_readings_never_count(self):
        samples = lunges(6)
        entry = run(RepSession(), samples, LUNGE, confirmed_from=len(samples))
        self.assertEqual(entry['counter'].count, 0)

    def test_reps_before_confirmation_are_counted_once(self):
        self.assertEqual(run(RepSession(), curls(6), CURL, confirmed_from=40)['counter'].count, 3)

    def test_can_switch_and_come_back(self):
        session = RepSession()
        first, second, third = curls(6), lunges(6, 10.0), curls(4, 20.0)
        run(session, first, CURL)
        run(session, second, LUNGE)
        run(session, third, CURL)
        self.assertEqual(session.entries[CURL]['counter'].count, 5)
        self.assertEqual(session.entries[LUNGE]['counter'].count, 3)

    def test_only_task_left_resumes_without_confirmation(self):
        samples = lunges(6)
        entry = run(RepSession(), samples, LUNGE, confirmed_from=len(samples), saved=5, resume=True)
        self.assertEqual(entry['counter'].count, 8)

    def test_frames_already_counted_are_not_replayed(self):
        samples = curls(6)
        entry = run(RepSession(), samples, CURL, saved=3, not_before=samples[-1][0])
        self.assertEqual(entry['counter'].count, 3)


class RestTests(unittest.TestCase):
    """After a finished set the member rests before any exercise counts (SET_REST_SECONDS)."""

    def test_no_going_straight_on_to_the_next_exercise(self):
        session = RepSession(rest_seconds=5.0)
        curl = run(session, curls(4.5), CURL, total=2, reps_per_set=2)
        self.assertEqual(curl['counter'].count, 2)
        # Lunges straight after the curls: not counted, the rest starts over.
        lunge = run(session, lunges(4, 4.5), LUNGE)
        self.assertEqual(lunge['counter'].count, 0)
        self.assertGreater(lunge['counter'].not_counted, 0)
        # After resting, the lunges count.
        run(session, lunges(8, 14.0), LUNGE)
        self.assertGreaterEqual(lunge['counter'].count, 3)

    def test_a_rest_started_before_the_session_still_holds(self):
        # The member stepped out of view right after a set: a new session
        # (new tracked body) still waits for the rest.
        lunge = run(RepSession(5.0, rest_until=10.0), lunges(4, 6.0), LUNGE)
        self.assertEqual(lunge['counter'].count, 0)

    def test_no_rest_rule_without_rest_seconds(self):
        session = RepSession()
        run(session, curls(4.5), CURL, total=2, reps_per_set=2)
        self.assertGreaterEqual(run(session, lunges(4, 4.5), LUNGE)['counter'].count, 1)
        self.assertEqual(session.rest_left(9.0), 0.0)


if __name__ == '__main__':
    unittest.main()
