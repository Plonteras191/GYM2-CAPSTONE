"""The real engine loop with a made-up camera and model: repetitions count as
soon as the recognized member's planned exercise is the model's strongest
answer, at any percentage."""
import os
import sys
import types
import unittest
from unittest import mock

import numpy as np

ENGINE_DIR = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, ENGINE_DIR)
sys.path.insert(0, os.path.join(ENGINE_DIR, 'tests'))
import gesture_engine as ge  # noqa: E402  (importing opens no camera and starts no thread)
from test_recording_and_training import squats  # noqa: E402

SQUAT, CURL = 'GOBLET SQUAT', 'DUMBBELL BICEPS CURL'


class CameraEnds(Exception):
    pass


class FakeClock:
    def __init__(self):
        self.now = 5000.0

    def monotonic(self):
        return self.now

    time = monotonic

    def sleep(self, seconds):
        self.now += max(seconds, 0.001)


class CountingStartsAtOnceTests(unittest.TestCase):
    def run_engine(self, bodies, shares, sets=1, reps=3, member_id=7, plan=True):
        """Plays the bodies (10 a second) to gesture_ai_worker.

        Returns what was sent to the website and the count after every frame.
        """
        clock, sent, counts, frame = FakeClock(), [], [], {'at': -1}
        target = {'id': 1, 'sets': sets, 'reps': reps, 'counted': 0} if reps else {'id': 1}

        def detect(image, milliseconds):
            if frame['at'] >= 0:
                counts.append(ge.shared_athletes[0].get('reps') if ge.shared_athletes else None)
            frame['at'] += 1
            if frame['at'] >= len(bodies):
                raise CameraEnds
            clock.now = 5000.0 + frame['at'] * 0.1
            ge.current_frame_sequence += 1
            return types.SimpleNamespace(pose_landmarks=[None])

        def people(*args, **kwargs):
            body = bodies[frame['at']]
            return [{
                'actor_id': 'pose:1',
                'landmarks': [types.SimpleNamespace(x=float(p[0]), y=float(p[1]), z=float(p[2]),
                                                    visibility=float(p[3])) for p in body],
                'box': (10, 100, 300, 20), 'face_box': None, 'head_region': None,
                'name': 'Test' if member_id else 'Unknown', 'member_id': member_id,
                'workout_eligible': bool(member_id),
            }]

        def start_now(target, args=(), daemon=None):
            return types.SimpleNamespace(start=lambda: target(*args))

        classes = np.array([SQUAT, CURL, 'IDLE'], dtype=object)
        model = types.SimpleNamespace(predict_proba=lambda rows: np.array([shares]))
        with mock.patch.multiple(
            ge, time=clock, AI_MAX_FPS=1000.0,
            threading=types.SimpleNamespace(Thread=start_now),
            pose_landmarker=types.SimpleNamespace(detect_for_video=detect),
            associate_poses_with_people=people,
            log_workout_to_laravel=lambda *args: sent.append(args),
            ml_model=model, ml_classes=classes, ml_inputs=ge.model_input.__defaults__[0],
            current_raw_frame=np.full((360, 360, 3), 120, np.uint8), current_frame_sequence=0,
            shared_athletes=[], shared_head_regions=[],
            workout_plans={'7': {SQUAT}} if plan else {}, coach_workout_plans={}, ambiguous_workout_plans={},
            workout_targets={'7': {SQUAT: target}},
            workout_states={}, actor_pose_state={}, workout_cooldowns={},
            member_rep_counts={}, member_rep_fed_until={}, member_rest_until={},
            gesture_focus=type(ge.gesture_focus)(),
        ):
            with self.assertRaises(CameraEnds):
                ge.gesture_ai_worker()
            self.athlete = ge.shared_athletes[0]
        return sent, counts

    def test_a_twenty_percent_reading_counts_and_is_verified_once(self):
        sent, counts = self.run_engine(squats(120), [0.20, 0.18, 0.15])
        self.assertTrue(any(counts[:45]))  # the first repetitions (2 s each) count at once
        done = [call for call in sent if call[-1] is True]
        self.assertEqual(done, [(7, 'Test', SQUAT, 3, True)])
        self.assertTrue(self.athlete['reps_done'])

    def test_a_stronger_other_exercise_counts_nothing(self):
        sent, counts = self.run_engine(squats(120), [0.3, 0.5, 0.2])
        self.assertEqual((sent, [count for count in counts if count]), ([], []))

    def test_a_person_not_recognized_counts_nothing(self):
        sent, counts = self.run_engine(squats(120), [0.9, 0.05, 0.05], member_id=None)
        self.assertEqual((sent, [count for count in counts if count]), ([], []))

    def test_a_resting_member_counts_nothing(self):
        sent, counts = self.run_engine(squats(120, moving=False), [0.9, 0.05, 0.05])
        self.assertEqual((sent, [count for count in counts if count]), ([], []))


if __name__ == '__main__':
    unittest.main()
