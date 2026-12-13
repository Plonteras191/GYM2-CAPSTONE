import collections

# Share of the model's answer that must remain after ruling exercises out;
# below it, the model is simply looking at something it misreads.
MIN_REMAINING_SHARE = 0.3


def select_assigned_prediction(probabilities, classes, expected, ruled_out=()):
    """The assigned exercise the model sees, and its confidence.

    ruled_out: assigned exercises the body cannot be doing now (hidden
    joints, wrong position, wrong joint moving). Their share is taken out and
    the rest rescaled, so a misreading cannot hide the real exercise.
    """
    if len(probabilities) != len(classes):
        raise ValueError("Workout probabilities must match the model classes.")
    if len(classes) == 0:
        return "SCANNING", 0.0

    if ruled_out:
        kept = [
            0.0 if str(label).upper() in ruled_out else float(probability)
            for probability, label in zip(probabilities, classes)
        ]
        remaining = sum(kept)
        if remaining < MIN_REMAINING_SHARE:
            return "WAITING", remaining
        probabilities = [probability / remaining for probability in kept]

    overall_confidence = max(float(probability) for probability in probabilities)
    if overall_confidence < 0.45:
        return "SCANNING", overall_confidence

    assigned_predictions = [
        (float(probability), str(label).upper())
        for probability, label in zip(probabilities, classes)
        if str(label).upper() in expected
    ]
    if not assigned_predictions:
        return "WAITING", overall_confidence

    target_confidence, target_prediction = max(assigned_predictions, key=lambda item: item[0])
    if target_confidence < 0.45:
        return "WAITING", overall_confidence

    return target_prediction, target_confidence


def strongest_exercise(probabilities, classes, ruled_out=()):
    """The class the model gives the largest share, and that share.

    Like select_assigned_prediction, but any class can be the answer, planned
    or not, so the monitor can say which exercise a member seems to be doing.
    ruled_out is taken out first and the rest rescaled. (None, share) when
    less than MIN_REMAINING_SHARE is left: the model mostly sees an exercise
    that was taken out (e.g. a planned one the body position does not fit).
    """
    if len(probabilities) != len(classes):
        raise ValueError("Workout probabilities must match the model classes.")
    kept = [
        0.0 if str(label).upper() in ruled_out else float(probability)
        for probability, label in zip(probabilities, classes)
    ]
    remaining = sum(kept)
    if not kept or remaining < MIN_REMAINING_SHARE:
        return None, remaining
    best = max(range(len(kept)), key=kept.__getitem__)
    return str(classes[best]).upper(), kept[best] / remaining


def stable_reading(readings, threshold, agreeing=5):
    """The label held steadily in (label, confidence) readings, and its confidence.

    The same rule as a match: at least `agreeing` of the readings are that
    label, their average confidence and the latest reading's are at least
    `threshold`, and the latest reading is that label. (None, 0.0) otherwise.
    """
    readings = list(readings)
    labels = [label for label, _ in readings if label is not None]
    if not labels:
        return None, 0.0
    label, count = collections.Counter(labels).most_common(1)[0]
    scores = [score for reading_label, score in readings if reading_label == label]
    average = sum(scores) / len(scores)
    last_label, last_score = readings[-1]
    if count >= agreeing and average >= threshold and last_label == label and last_score >= threshold:
        return label, average
    return None, 0.0
