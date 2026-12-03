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
