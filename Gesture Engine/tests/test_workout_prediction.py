import unittest

from workout_prediction import select_assigned_prediction, stable_reading, strongest_exercise


class AssignedWorkoutPredictionTests(unittest.TestCase):
    def test_selects_the_best_assigned_class_even_when_an_unassigned_class_ranks_first(self):
        prediction, confidence = select_assigned_prediction(
            [0.05, 0.48, 0.47],
            ["GOBLET SQUAT", "DUMBBELL ROW", "DUMBBELL LUNGE"],
            {"GOBLET SQUAT", "DUMBBELL LUNGE"},
        )

        self.assertEqual(prediction, "DUMBBELL LUNGE")
        self.assertAlmostEqual(confidence, 0.47)

    def test_waits_when_no_assigned_class_has_enough_probability(self):
        prediction, confidence = select_assigned_prediction(
            [0.20, 0.72, 0.08],
            ["GOBLET SQUAT", "DUMBBELL ROW", "DUMBBELL LUNGE"],
            {"GOBLET SQUAT", "DUMBBELL LUNGE"},
        )

        self.assertEqual(prediction, "WAITING")
        self.assertAlmostEqual(confidence, 0.72)

    def test_scans_when_overall_confidence_is_low(self):
        prediction, confidence = select_assigned_prediction(
            [0.31, 0.36, 0.33],
            ["GOBLET SQUAT", "DUMBBELL ROW", "DUMBBELL LUNGE"],
            {"GOBLET SQUAT"},
        )

        self.assertEqual(prediction, "SCANNING")
        self.assertAlmostEqual(confidence, 0.36)

    def test_rejects_probability_class_count_mismatch(self):
        with self.assertRaises(ValueError):
            select_assigned_prediction([0.8], ["GOBLET SQUAT", "DUMBBELL LUNGE"], {"GOBLET SQUAT"})

    def test_the_coachs_exercise_competes(self):
        # The stricter rule (2026-12-13): the Deadlift is the coach's, but it
        # is not taken out, so a Deadlift is not read as the planned RDL.
        classes = ["DUMBBELL DEADLIFT", "DUMBBELL ROMANIAN DEADLIFT", "IDLE"]
        prediction, _ = select_assigned_prediction([0.60, 0.35, 0.05], classes, {"DUMBBELL ROMANIAN DEADLIFT"})
        self.assertEqual(prediction, "WAITING")
        prediction, _ = select_assigned_prediction([0.15, 0.80, 0.05], classes, {"DUMBBELL ROMANIAN DEADLIFT"})
        self.assertEqual(prediction, "DUMBBELL ROMANIAN DEADLIFT")


class SeenExerciseTests(unittest.TestCase):
    CLASSES = ["DUMBBELL DEADLIFT", "DUMBBELL ROMANIAN DEADLIFT", "GOBLET SQUAT", "IDLE"]

    def test_names_the_strongest_class_planned_or_not(self):
        label, share = strongest_exercise([0.6, 0.3, 0.05, 0.05], self.CLASSES)
        self.assertEqual(label, "DUMBBELL DEADLIFT")
        self.assertAlmostEqual(share, 0.6)

    def test_ruled_out_classes_are_taken_out_and_the_rest_rescaled(self):
        label, share = strongest_exercise([0.2, 0.6, 0.15, 0.05], self.CLASSES,
                                          ruled_out={"DUMBBELL ROMANIAN DEADLIFT"})
        self.assertEqual(label, "DUMBBELL DEADLIFT")
        self.assertAlmostEqual(share, 0.5)

    def test_nothing_named_when_the_model_mostly_sees_a_ruled_out_exercise(self):
        # Mostly the planned RDL, whose position does not fit: do not name
        # the Deadlift from the little that is left.
        label, _ = strongest_exercise([0.1, 0.8, 0.05, 0.05], self.CLASSES, ruled_out={"DUMBBELL ROMANIAN DEADLIFT"})
        self.assertIsNone(label)

    def test_stable_reading_needs_five_of_seven_and_the_latest(self):
        steady = [("GOBLET SQUAT", 0.8)] * 5
        self.assertEqual(stable_reading(steady, 0.7)[0], "GOBLET SQUAT")
        self.assertIsNone(stable_reading(steady[:4], 0.7)[0])
        self.assertIsNone(stable_reading(steady + [("IDLE", 0.9)], 0.7)[0])   # latest differs
        self.assertIsNone(stable_reading([("GOBLET SQUAT", 0.6)] * 7, 0.7)[0])  # not sure enough
        self.assertIsNone(stable_reading([(None, 0.1)] * 7, 0.7)[0])
        self.assertIsNone(stable_reading([], 0.7)[0])


if __name__ == "__main__":
    unittest.main()
