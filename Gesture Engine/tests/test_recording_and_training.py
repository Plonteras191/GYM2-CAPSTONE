"""Recording three views (collect_data.py) and per-view accuracy (train_model.py)."""
import csv
import os
import sys
import tempfile
import unittest
from unittest import mock

import numpy as np
import pandas as pd

ENGINE_DIR = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, os.path.join(ENGINE_DIR, 'scripts'))
import collect_data  # noqa: E402
import train_model  # noqa: E402


def standing(across, depth):
    """A visible standing body turned so the shoulders are `across` / `depth` apart."""
    points = np.zeros((33, 4), dtype=np.float32)
    points[:, 3] = 0.9
    points[:, 1] = 0.2
    for left, right, y in ((11, 12, 0.3), (13, 14, 0.4), (15, 16, 0.5), (23, 24, 0.55), (25, 26, 0.7), (27, 28, 0.9)):
        points[left, :3] = (0.5 + across / 2, y, depth / 2)
        points[right, :3] = (0.5 - across / 2, y, -depth / 2)
    return points


FRONT, LEFT = standing(0.1, 0.0), standing(0.01, -0.3)


class FrameProblemTests(unittest.TestCase):
    def test_only_the_asked_view_is_saved(self):
        self.assertIsNone(collect_data.frame_problem('GOBLET SQUAT', 'FRONT', FRONT))
        self.assertIsNone(collect_data.frame_problem('GOBLET SQUAT', 'LEFT', LEFT))
        self.assertIn('LEFT SIDE', collect_data.frame_problem('GOBLET SQUAT', 'LEFT', FRONT))
        self.assertIn('RIGHT SIDE', collect_data.frame_problem('GOBLET SQUAT', 'RIGHT', LEFT))

    def test_the_check_can_be_turned_off_and_is_off_for_idle(self):
        self.assertIsNone(collect_data.frame_problem('GOBLET SQUAT', 'LEFT', FRONT, check_view=False))
        self.assertIsNone(collect_data.frame_problem('IDLE', 'LEFT', FRONT))

    def test_hidden_body(self):
        no_legs = FRONT.copy()
        no_legs[25:29, 3] = 0.1
        self.assertIn('NOT FULLY VISIBLE', collect_data.frame_problem('GOBLET SQUAT', 'FRONT', no_legs))
        self.assertEqual(collect_data.frame_problem('GOBLET SQUAT', 'FRONT', None), 'NOBODY IN VIEW')


class DatasetFileTests(unittest.TestCase):
    def test_redo_replaces_only_that_person_label_and_view(self):
        def rows(person, view, count):
            return [['0.0'] * 132 + ['GOBLET SQUAT', person, view, '1.7778'] for _ in range(count)]

        with tempfile.TemporaryDirectory() as folder:
            with mock.patch.object(collect_data, 'DATASET_PATH', os.path.join(folder, 'data.csv')):
                collect_data.save(rows('ana', 'FRONT', 3) + rows('ana', 'LEFT', 2) + rows('ben', 'FRONT', 4))
                collect_data.remove_recorded('GOBLET SQUAT', 'ana', 'FRONT')
                self.assertEqual(collect_data.recorded_frames('GOBLET SQUAT', 'ana', 'FRONT'), 0)
                self.assertEqual(collect_data.recorded_frames('GOBLET SQUAT', 'ana', 'LEFT'), 2)
                self.assertEqual(collect_data.recorded_frames('GOBLET SQUAT', 'ben', 'FRONT'), 4)
                with open(collect_data.DATASET_PATH, newline='') as dataset:
                    self.assertEqual(next(csv.reader(dataset)), collect_data.COLUMNS)


class AccuracyHistoryTests(unittest.TestCase):
    """reports/accuracy_history.csv: one row per training, never overwritten."""

    def setUp(self):
        self.data = pd.DataFrame({
            'class_label': ['GOBLET SQUAT', 'GOBLET SQUAT', 'IDLE', 'IDLE'],
            'view': ['FRONT'] * 4,
            'person': ['ana', 'ben', 'ana', 'ben'],
        })
        guess = pd.Series(['GOBLET SQUAT', 'IDLE', 'IDLE', 'IDLE'], dtype=object)
        self.table = train_model.accuracy_table(self.data, guess)

    def test_row_has_the_total_and_every_label(self):
        row = train_model.history_row(self.data, self.table, pd.Timestamp('2026-12-02 17:30'))
        self.assertEqual(row['date_time'], '2026-12-02 17:30')
        self.assertEqual(row['total_%'], 75.0)
        self.assertEqual(row['workouts_recorded'], 1)  # IDLE is not a workout
        self.assertEqual((row['people'], row['frames']), (2, 4))
        self.assertEqual(row['goblet squat_%'], 50.0)
        self.assertEqual(row['idle_%'], 100.0)
        self.assertIsNone(row['dumbbell row_%'])  # not recorded yet
        self.assertEqual(list(row)[:4], ['date_time', 'total_%', 'camera_%', 'verified'])
        per_label = [key for key in row if key.endswith('_%') and key not in ('total_%', 'camera_%')]
        self.assertEqual(len(per_label), len(collect_data.TRAINING_LABELS))

    def test_rows_are_added_not_overwritten(self):
        with tempfile.TemporaryDirectory() as folder:
            path = os.path.join(folder, 'history.csv')
            train_model.append_history(path, self.data, self.table, pd.Timestamp('2026-12-02 17:30'))
            train_model.append_history(path, self.data, self.table, pd.Timestamp('2026-12-02 18:00'))
            history = pd.read_csv(path)
        self.assertEqual(list(history['date_time']), ['2026-12-02 17:30', '2026-12-02 18:00'])
        self.assertEqual(list(history.columns[:2]), ['date_time', 'total_%'])

    def test_a_file_from_before_new_exercises_is_written_again_with_every_column(self):
        with tempfile.TemporaryDirectory() as folder:
            path = os.path.join(folder, 'history.csv')
            with open(path, 'w', newline='', encoding='utf-8') as old:
                old.write('date_time,total_%,workouts_recorded,people,frames,goblet squat_%,idle_%\n'
                          '2026-12-02 17:26,50.2,1,3,3183,40.5,52.5\n')
            train_model.append_history(path, self.data, self.table, pd.Timestamp('2026-12-13 09:00'))
            history = pd.read_csv(path)
        row = train_model.history_row(self.data, self.table)
        self.assertEqual(list(history.columns), list(row))  # idle_% still last
        self.assertEqual(list(history['date_time']), ['2026-12-02 17:26', '2026-12-13 09:00'])
        self.assertEqual(list(history['goblet squat_%']), [40.5, 50.0])
        self.assertEqual(list(history['idle_%']), [52.5, 100.0])
        self.assertTrue(history['dumbbell biceps curl_%'].isna().all())


class SessionPlanTests(unittest.TestCase):
    """One command records several exercises (and IDLE) for one person."""

    @staticmethod
    def done(*finished):
        """recorded() stand-in: 300 frames for each (label, view) in finished."""
        return lambda label, person, view: 300 if (label, view) in finished else 0

    def test_several_labels_in_the_order_given_with_every_view(self):
        plan = collect_data.session_plan(['dumbbell lateral raise', 'IDLE'], 'rodel', recorded=self.done())
        self.assertEqual(plan, [('DUMBBELL LATERAL RAISE', ['FRONT', 'LEFT', 'RIGHT']),
                                ('IDLE', ['FRONT', 'LEFT', 'RIGHT'])])

    def test_all_means_every_exercise_then_idle(self):
        plan = collect_data.session_plan(['ALL'], 'rodel', recorded=self.done())
        self.assertEqual([label for label, _ in plan], list(collect_data.TRAINING_LABELS))
        self.assertEqual(plan[-1][0], 'IDLE')

    def test_new_means_the_exercises_the_camera_does_not_check_yet(self):
        # None since 2026-12-14 (the camera checks all 25).
        self.assertEqual(collect_data.session_plan(['NEW'], 'rodel', recorded=self.done()), [])
        with mock.patch.object(collect_data, 'NEW_CLASSES', ('DUMBBELL FLY',)):
            plan = collect_data.session_plan(['NEW'], 'rodel', recorded=self.done())
        self.assertEqual([label for label, _ in plan], ['DUMBBELL FLY'])
        plan = collect_data.session_plan(['dumbbell biceps curl'], 'rodel', recorded=self.done())
        self.assertEqual(plan, [('DUMBBELL BICEPS CURL', ['FRONT', 'LEFT', 'RIGHT'])])

    def test_finished_views_are_skipped_so_a_stopped_session_continues(self):
        done = self.done(('DUMBBELL LATERAL RAISE', 'FRONT'), ('DUMBBELL LATERAL RAISE', 'LEFT'),
                         ('DUMBBELL LATERAL RAISE', 'RIGHT'), ('IDLE', 'FRONT'))
        plan = collect_data.session_plan(['DUMBBELL LATERAL RAISE', 'IDLE'], 'rodel', recorded=done)
        self.assertEqual(plan, [('IDLE', ['LEFT', 'RIGHT'])])

    def test_redo_and_a_single_view_record_again(self):
        done = self.done(('IDLE', 'FRONT'), ('IDLE', 'LEFT'), ('IDLE', 'RIGHT'))
        self.assertEqual(collect_data.session_plan(['IDLE'], 'rodel', redo=True, recorded=done),
                         [('IDLE', ['FRONT', 'LEFT', 'RIGHT'])])
        self.assertEqual(collect_data.session_plan(['IDLE'], 'rodel', view='left', recorded=done),
                         [('IDLE', ['LEFT'])])

    def test_repeated_and_unknown_labels(self):
        plan = collect_data.session_plan(['IDLE', 'idle', 'ALL'], 'rodel', recorded=self.done())
        self.assertEqual(plan[0][0], 'IDLE')
        self.assertEqual(len(plan), len(collect_data.TRAINING_LABELS))
        with self.assertRaises(ValueError):
            collect_data.session_plan(['BURPEE'], 'rodel', recorded=self.done())


class AccuracyTests(unittest.TestCase):
    def test_accuracy_per_exercise_and_view(self):
        data = pd.DataFrame({
            'class_label': ['GOBLET SQUAT'] * 4 + ['IDLE'] * 2,
            'view': ['FRONT', 'FRONT', 'LEFT', 'RIGHT', 'FRONT', 'FRONT'],
            'person': ['ana', 'ben', 'ana', 'ben', 'ana', 'ben'],
        })
        guess = pd.Series(['GOBLET SQUAT', 'IDLE', 'GOBLET SQUAT', None, 'IDLE', 'IDLE'], dtype=object)
        table = train_model.accuracy_table(data, guess).set_index('exercise')
        self.assertEqual(table.loc['GOBLET SQUAT', 'front_%'], 50.0)
        # Only ana recorded the left side and only ben the right: no % of their own ...
        self.assertTrue(pd.isna(table.loc['GOBLET SQUAT', 'left_%']))
        self.assertTrue(pd.isna(table.loc['GOBLET SQUAT', 'right_%']))
        self.assertIn('left, right: 1 person recorded this side', table.loc['GOBLET SQUAT', 'note'])
        # ... but their frames still count in the totals.
        self.assertEqual(table.loc['GOBLET SQUAT', 'all_views_%'], 66.7)
        self.assertEqual(table.loc['OVERALL', 'all_views_%'], 80.0)
        self.assertEqual(table.loc['OVERALL', 'left_%'], 100.0)
        self.assertEqual(table.loc['OVERALL', 'frames_tested'], 5)
        # Column H: the total for the whole model, on the OVERALL row only.
        self.assertEqual(list(table.reset_index().columns).index('total_accuracy'), 7)
        self.assertEqual(table.loc['OVERALL', 'total_accuracy'], '80.0%')
        self.assertEqual(table.loc['GOBLET SQUAT', 'total_accuracy'], '')
        self.assertEqual(table.loc['IDLE', 'note'], '')
        # Every exercise counted once, IDLE too.
        self.assertEqual(table.loc['AVERAGE PER EXERCISE', 'front_%'], 75.0)
        self.assertEqual(table.loc['AVERAGE PER EXERCISE', 'all_views_%'], round((66.7 + 100.0) / 2, 1))
        self.assertEqual(table.loc['AVERAGE PER EXERCISE', 'total_accuracy'], '')

    def test_the_camera_way_who_checks_and_verified(self):
        data = pd.DataFrame({
            'class_label': ['GOBLET SQUAT'] * 2 + ['DUMBBELL SHRUG'] * 2 + ['IDLE'] * 2,
            'view': ['FRONT'] * 6,
            'person': ['ana', 'ben'] * 3,
        })
        guess = pd.Series(['DUMBBELL SHRUG', 'GOBLET SQUAT', 'DUMBBELL SHRUG', 'GOBLET SQUAT', 'IDLE', 'IDLE'],
                          dtype=object)
        # The camera does not check the Shrug, so at the gym it is never the answer.
        camera_guess = pd.Series(['GOBLET SQUAT', 'GOBLET SQUAT', None, None, 'IDLE', 'IDLE'], dtype=object)
        verified = [('GOBLET SQUAT', 'ana', 'FRONT', True), ('GOBLET SQUAT', 'ben', 'FRONT', False)]
        with mock.patch.object(train_model, 'NEW_CLASSES', ('DUMBBELL SHRUG',)):  # as if the coach checked it
            table = train_model.accuracy_table(data, guess, camera_guess, verified).set_index('exercise')
        self.assertEqual(table.loc['GOBLET SQUAT', 'all_views_%'], 50.0)
        self.assertEqual(table.loc['GOBLET SQUAT', 'camera_%'], 100.0)
        self.assertEqual(table.loc['GOBLET SQUAT', 'verified'], '1 of 2')
        self.assertEqual(table.loc['GOBLET SQUAT', 'checked_by'], 'camera')
        self.assertEqual(table.loc['DUMBBELL SHRUG', 'checked_by'], 'coach')
        self.assertTrue(pd.isna(table.loc['DUMBBELL SHRUG', 'camera_%']))
        self.assertEqual(table.loc['DUMBBELL SHRUG', 'verified'], '')
        self.assertEqual(table.loc['IDLE', 'checked_by'], 'camera')
        self.assertEqual(table.loc['OVERALL', 'all_views_%'], 66.7)
        self.assertEqual(table.loc['OVERALL', 'camera_%'], 100.0)
        self.assertEqual(table.loc['OVERALL', 'verified'], '1 of 2')
        self.assertEqual(table.loc['AVERAGE PER EXERCISE', 'all_views_%'], round(200 / 3, 1))
        self.assertEqual(table.loc['AVERAGE PER EXERCISE', 'camera_%'], 100.0)
        row = train_model.history_row(data, table.reset_index())
        self.assertEqual((row['total_%'], row['camera_%'], row['verified']), (66.7, 100.0, '1 of 2'))

    def test_a_new_exercise_only_one_person_recorded_is_not_trained_yet(self):
        data = pd.DataFrame({
            'class_label': ['DUMBBELL STANDING TRICEPS EXTENSION'] * 2 + ['DUMBBELL SHRUG'] * 2 + ['GOBLET SQUAT'],
            'view': ['FRONT'] * 5,
            'person': ['ana', 'ana', 'ana', 'ben', 'ana'],
        })
        # The camera's own exercises are always trained, however few people.
        patcher = mock.patch.object(train_model, 'NEW_CLASSES', ('DUMBBELL STANDING TRICEPS EXTENSION', 'DUMBBELL SHRUG'))
        patcher.start()
        self.addCleanup(patcher.stop)
        self.assertEqual(train_model.untrained_labels(data), {'DUMBBELL STANDING TRICEPS EXTENSION': 1})
        guess = pd.Series([None, None, 'DUMBBELL SHRUG', 'DUMBBELL SHRUG', None], dtype=object)
        table = train_model.accuracy_table(data, guess).set_index('exercise')
        self.assertEqual(table.loc['DUMBBELL STANDING TRICEPS EXTENSION', 'frames_tested'], 0)
        self.assertEqual(table.loc['DUMBBELL STANDING TRICEPS EXTENSION', 'note'],
                         'not trained yet: 1 person recorded it, needs 2')

    def test_missing_views_are_reported(self):
        rows = [('GOBLET SQUAT', 'FRONT', person) for person in ('ana', 'ben') for _ in range(150)]
        data = pd.DataFrame(rows, columns=['class_label', 'view', 'person'])
        with mock.patch('builtins.print'):
            problems = train_model.report_counts(data)
        self.assertFalse(any(problem.startswith('GOBLET SQUAT FRONT') for problem in problems))
        self.assertTrue(any(problem.startswith('GOBLET SQUAT LEFT') for problem in problems))

    def test_new_exercises_nobody_recorded_yet_are_not_problems(self):
        rows = [('DUMBBELL BICEPS CURL', 'FRONT', person) for person in ('ana', 'ben') for _ in range(250)]
        data = pd.DataFrame(rows, columns=['class_label', 'view', 'person'])
        with mock.patch('builtins.print') as printed, \
                mock.patch.object(train_model, 'NEW_CLASSES', ('DUMBBELL BICEPS CURL', 'DUMBBELL FLY')):
            problems = train_model.report_counts(data)
        self.assertTrue(any(problem.startswith('DUMBBELL BICEPS CURL LEFT') for problem in problems))
        self.assertFalse(any(problem.startswith('DUMBBELL FLY') for problem in problems))
        # The camera's 11 still need their recordings.
        self.assertTrue(any(problem.startswith('GOBLET SQUAT FRONT') for problem in problems))
        output = ' '.join(str(call.args[0]) for call in printed.call_args_list if call.args)
        self.assertIn('Not recorded yet', output)
        self.assertIn('DUMBBELL FLY', output)


def body_fits(expected, history, aspect=1.0):
    """possible_exercises stand-in: the body could be doing every task."""
    return set(expected)


def squats(frames, moving=True, second=0.1):
    """A body squatting seen from the side, 2 s a repetition (or standing still)."""
    bodies = []
    for step in range(frames):
        bend = (0.5 - 0.5 * np.cos(step * second * np.pi)) if moving else 0.0
        angle = np.radians(170 - 90 * bend)
        points = standing(0.1, 0.0)
        for hip, knee, ankle in ((23, 25, 27), (24, 26, 28)):
            points[knee, :2] = points[hip, :2] + (0, 0.2)
            points[ankle, :2] = points[knee, :2] + (0.2 * np.sin(angle), -0.2 * np.cos(angle))
        bodies.append(points)
    return np.array(bodies, dtype=np.float32)


class VerifiedReplayTests(unittest.TestCase):
    """replay_recording: would the gym identify and count a recording (gesture_engine.py's rules)?"""
    CLASSES = ['DUMBBELL SHRUG', 'GOBLET SQUAT', 'IDLE']

    def replay(self, shares, fits=body_fits, moving=True):
        points = squats(60, moving)  # 6 s at 10 frames a second
        probabilities = np.array([shares] * len(points))
        with mock.patch.object(train_model, 'possible_exercises', side_effect=fits):
            return train_model.replay_recording('GOBLET SQUAT', points, probabilities, self.CLASSES)

    def test_counted_once_the_task_is_identified(self):
        self.assertTrue(self.replay([0.0, 0.8, 0.2]))
        self.assertTrue(self.replay([0.1, 0.2, 0.15]))  # no percentage is needed, only the strongest answer

    def test_not_counted_when_the_task_is_not_identified(self):
        self.assertFalse(self.replay([0.0, 0.4, 0.5]))

    def test_identified_without_a_repetition_is_not_enough(self):
        self.assertFalse(self.replay([0.0, 0.9, 0.1], moving=False))

    def test_the_coachs_exercises_compete_too(self):
        # The stricter rule (2026-12-13): the model leans to the coach's
        # Shrug, so the Goblet Squat is not marked done (until then the Shrug
        # was taken out and 0.4 of the 0.5 left made it done).
        self.assertFalse(self.replay([0.5, 0.4, 0.1]))
        self.assertTrue(self.replay([0.1, 0.8, 0.1]))

    def test_not_done_while_the_body_cannot_be_doing_the_task(self):
        self.assertFalse(self.replay([0.0, 0.9, 0.1], fits=lambda expected, history, aspect=1.0: set()))


class UnseenPeopleTests(unittest.TestCase):
    def test_every_label_the_camera_way_and_verified(self):
        rows = []
        # The Shrug's wrists far from the Goblet Squat's: since the stricter
        # rule (2026-12-13) the coach's Shrug competes with it.
        for person in ('ana', 'ben'):
            for label, wrists in (('GOBLET SQUAT', 0.32), ('DUMBBELL SHRUG', 0.15), ('IDLE', 0.5)):
                points = standing(0.1, 0.0)
                points[15:17, 1] = wrists
                for _ in range(20):
                    rows.append(dict(zip(train_model.FEATURES, points.flatten()),
                                     class_label=label, person=person, view='FRONT', aspect=1.0))
        data = pd.DataFrame(rows)
        # These made-up bodies never move; still_frames has its own test (test_small_movement.py).
        nobody_still = np.zeros(len(data), dtype=bool)
        with mock.patch.object(train_model, 'possible_exercises', side_effect=body_fits), \
                mock.patch.object(train_model, 'still_frames', return_value=nobody_still), \
                mock.patch.object(train_model, 'WORKOUT_CLASSES', ('GOBLET SQUAT',)), \
                mock.patch.object(train_model, 'CAMERA_LABELS', ('GOBLET SQUAT', 'IDLE')):
            guess, camera_guess, verified = train_model.predict_unseen(data)
        self.assertTrue((guess == data['class_label']).all())
        checked = data['class_label'] != 'DUMBBELL SHRUG'
        self.assertTrue((camera_guess[checked] == data.loc[checked, 'class_label']).all())
        self.assertTrue(camera_guess[~checked].isna().all())  # as if the coach checked the Shrug
        # Recognized, but these bodies do no repetition.
        self.assertEqual(sorted(verified), [('GOBLET SQUAT', 'ana', 'FRONT', False),
                                            ('GOBLET SQUAT', 'ben', 'FRONT', False)])


class RepLimitTests(unittest.TestCase):
    def recording(self, lowest, highest, view):
        """100 frames of a knee bending between two angles."""
        rows = []
        for step in range(100):
            angle = np.radians(lowest + (highest - lowest) * (0.5 + 0.5 * np.sin(step / 3)))
            points = standing(0.1, 0.0)
            for hip, knee, ankle in ((23, 25, 27), (24, 26, 28)):
                points[knee, :2] = points[hip, :2] + (0, 0.2)
                points[ankle, :2] = points[knee, :2] + (0.2 * np.sin(angle), -0.2 * np.cos(angle))
            rows.append(dict(zip(train_model.FEATURES, points.flatten()),
                             class_label='GOBLET SQUAT', person='ana', view=view, aspect=1.0))
        return rows

    def test_limits_per_view_and_views_that_show_no_movement(self):
        data = pd.DataFrame(self.recording(80, 170, 'LEFT') + self.recording(160, 172, 'FRONT'))
        limits = train_model.measure_rep_limits(data)['GOBLET SQUAT']
        flexed, extended = limits['LEFT']
        self.assertTrue(80 < flexed < 115 and 135 < extended < 170)
        self.assertIsNone(limits['FRONT'])
        self.assertNotIn('RIGHT', limits)
        self.assertEqual(train_model.views_not_counted({'GOBLET SQUAT': limits}), {'GOBLET SQUAT': ['FRONT']})

    def test_new_exercises_get_their_limits_too(self):
        rows = self.recording(80, 170, 'LEFT')
        for row in rows:
            row['class_label'] = 'DUMBBELL STEP UP'  # also counted at the knee
        limits = train_model.measure_rep_limits(pd.DataFrame(rows))
        self.assertEqual(list(limits), ['DUMBBELL STEP UP'])
        flexed, extended = limits['DUMBBELL STEP UP']['LEFT']
        self.assertTrue(80 < flexed < 115 and 135 < extended < 170)


if __name__ == '__main__':
    unittest.main()
