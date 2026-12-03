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
        self.assertEqual(sum(key.endswith('_%') for key in row) - 1, len(collect_data.TRAINING_LABELS))

    def test_rows_are_added_not_overwritten(self):
        with tempfile.TemporaryDirectory() as folder:
            path = os.path.join(folder, 'history.csv')
            train_model.append_history(path, self.data, self.table, pd.Timestamp('2026-12-02 17:30'))
            train_model.append_history(path, self.data, self.table, pd.Timestamp('2026-12-02 18:00'))
            history = pd.read_csv(path)
        self.assertEqual(list(history['date_time']), ['2026-12-02 17:30', '2026-12-02 18:00'])
        self.assertEqual(list(history.columns[:2]), ['date_time', 'total_%'])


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
        self.assertEqual(table.loc['GOBLET SQUAT', 'left_%'], 100.0)
        self.assertTrue(pd.isna(table.loc['GOBLET SQUAT', 'right_%']))  # nobody else recorded it
        self.assertEqual(table.loc['GOBLET SQUAT', 'all_views_%'], 66.7)
        self.assertEqual(table.loc['OVERALL', 'all_views_%'], 80.0)
        self.assertEqual(table.loc['OVERALL', 'frames_tested'], 5)
        # Column H: the total for the whole model, on the OVERALL row only.
        self.assertEqual(list(table.reset_index().columns).index('total_accuracy'), 7)
        self.assertEqual(table.loc['OVERALL', 'total_accuracy'], '80.0%')
        self.assertEqual(table.loc['GOBLET SQUAT', 'total_accuracy'], '')

    def test_missing_views_are_reported(self):
        rows = [('GOBLET SQUAT', 'FRONT', person) for person in ('ana', 'ben') for _ in range(150)]
        data = pd.DataFrame(rows, columns=['class_label', 'view', 'person'])
        with mock.patch('builtins.print'):
            problems = train_model.report_counts(data)
        self.assertFalse(any(problem.startswith('GOBLET SQUAT FRONT') for problem in problems))
        self.assertTrue(any(problem.startswith('GOBLET SQUAT LEFT') for problem in problems))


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


if __name__ == '__main__':
    unittest.main()
