"""Train the workout model from real recordings (scripts/collect_data.py).

    python scripts/train_model.py
    python scripts/train_model.py --allow-small   # train anyway, e.g. a first try

Uses datasets/real_workout_dataset.csv and only the training labels (the 26
Training Plan exercises and IDLE; pose_features.TRAINING_LABELS). The camera
checks some of them (WORKOUT_CLASSES); the others (NEW_CLASSES) are trained
once MIN_PEOPLE people have recorded them, but the engine leaves them to the
coach until they are moved into WORKOUT_CLASSES. Exercises nobody has
recorded yet are listed and skipped. Each frame is judged together with how
the body moved in the 1.5 s before it (pose_features.model_input_from_rows),
the same input the live engine builds. Accuracy is measured honestly: the
model is tested on each recorded person after training on everyone else, so
the score says how well it reads someone it has never seen. It is reported
per exercise and per view (front, left, right), on screen and in
reports/accuracy_report.csv and reports/confusion_matrix.csv:
  total_accuracy  every trained label competes (column H, OVERALL row);
  camera_%        the same, on the frames of the exercises the camera marks
                  done (and IDLE) only; at the gym every trained label
                  competes too (the stricter rule, 2026-12-13);
  verified        recordings the gym would mark done (its rules, replayed);
  AVERAGE PER EXERCISE  every label counted once, however long its recordings.
A side fewer than MIN_PEOPLE people recorded gets no % of its own: the model
tested on that person has seen nobody else do it from that side.

Before saving, every label and view needs at least MIN_FRAMES frames from at
least MIN_PEOPLE people. The model it replaces is kept as
models/workout_model_previous.pkl. The joint angles of each view are measured
too (models/rep_limits.json, used to count repetitions); sides where they
cannot be counted are shown to the coach in the Training Plan. Restart the engine
afterwards to load the new model.
"""

import argparse
import collections
import csv
import json
import os
import shutil
import sys
import warnings

import joblib
import numpy as np
import pandas as pd
from sklearn.ensemble import RandomForestClassifier
from sklearn.metrics import confusion_matrix

ENGINE_DIR = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, ENGINE_DIR)
from exercise_session import MOVEMENT_SECONDS, possible_exercises  # noqa: E402
from pose_features import (  # noqa: E402
    IDLE_LABEL, MODEL_INPUTS, MOVEMENT_FRAMES, NEW_CLASSES, RECORDED_CLASSES, SMALL_MOVEMENT_EXERCISES,
    TRAINING_LABELS, VIEWS, WORKOUT_CLASSES, MotionTracker, confidence_needed, measured_angle, model_input_from_rows,
)
from rep_counter import EXERCISE_ANGLES, LIFT_RULES, REP_LIMITS_PATH  # noqa: E402
from workout_prediction import select_assigned_prediction  # noqa: E402

warnings.filterwarnings('ignore')

DATASET_PATH = os.path.join(ENGINE_DIR, 'datasets', 'real_workout_dataset.csv')
MODEL_PATH = os.path.join(ENGINE_DIR, 'models', 'workout_model.pkl')
BACKUP_PATH = os.path.join(ENGINE_DIR, 'models', 'workout_model_previous.pkl')
REPORTS_DIR = os.path.join(ENGINE_DIR, 'reports')
# Read by the Training Plan page, which tells the coach about these sides.
CAMERA_VIEWS_PATH = os.path.join(
    os.path.dirname(ENGINE_DIR), 'frontend', 'public', 'dataset', 'data', 'camera_views.json')
FEATURES = [f'{axis}{i}' for i in range(1, 34) for axis in 'xyzv']
MIN_FRAMES = 200
MIN_PEOPLE = 2
# A joint must visibly move this many degrees for a view to count repetitions.
MIN_REP_RANGE = 30.0
# The exercises the camera marks done at the gym, and IDLE.
CAMERA_LABELS = WORKOUT_CLASSES + (IDLE_LABEL,)
# How gesture_engine.py marks a task done: a reading every 3rd frame (the
# recordings are 10 frames a second), the last 7 readings kept, 5 of them on
# the task, the average and the latest at least WORKOUT_CONFIDENCE_THRESHOLD.
READ_EVERY = 3
READINGS_KEPT = 7
READINGS_AGREEING = 5
CONFIDENCE = 0.70
FRAME_SECONDS = 0.1
# Movement below which the engine says "NOT MOVING" (its MOTION_MIN default).
STILL_MOTION = 0.15


def new_model():
    return RandomForestClassifier(
        n_estimators=200, min_samples_leaf=2, class_weight='balanced', random_state=42, n_jobs=-1,
    )


def load():
    if not os.path.exists(DATASET_PATH):
        sys.exit(f"No recordings yet: {DATASET_PATH}\nRecord first, e.g. "
                 'python scripts/collect_data.py "GOBLET SQUAT" --person john')
    data = pd.read_csv(DATASET_PATH)
    data['class_label'] = data['class_label'].astype(str).str.upper().str.strip()
    data['person'] = data['person'].astype(str).str.lower().str.strip()
    missing = {'view', 'aspect'} - set(data.columns)
    if missing:
        sys.exit(f"The recordings have no {' or '.join(sorted(missing))} column: record again with collect_data.py.")
    data['view'] = data['view'].astype(str).str.upper().str.strip()
    data = data[data['view'].isin(VIEWS)]
    unknown = sorted(set(data['class_label']) - set(TRAINING_LABELS))
    if unknown:
        print(f"Ignoring labels the Training Plan does not use: {', '.join(unknown)}")
    return data[data['class_label'].isin(TRAINING_LABELS)].reset_index(drop=True)


def report_counts(data):
    """Print frames and people per label and view; return the problems found.

    A NEW_CLASSES exercise nobody has recorded yet is not a problem: it is
    listed as not recorded yet and the model simply does not learn it.
    """
    problems = []
    not_started = [label for label in NEW_CLASSES if not (data['class_label'] == label).any()]
    print(f"\n{'FRAMES (PEOPLE)':<36}" + ''.join(f'{view:>14}' for view in VIEWS))
    for label in TRAINING_LABELS:
        if label in not_started:
            continue
        cells = []
        for view in VIEWS:
            rows = data[(data['class_label'] == label) & (data['view'] == view)]
            people = rows['person'].nunique()
            cells.append(f'{len(rows)} ({people})')
            if len(rows) < MIN_FRAMES or people < MIN_PEOPLE:
                problems.append(f"{label} {view}: {len(rows)} frames from {people} people "
                                f"(needs {MIN_FRAMES} from {MIN_PEOPLE})")
        print(f"{label:<36}" + ''.join(f'{cell:>14}' for cell in cells))
    if not_started:
        print(f"\nNot recorded yet (the coach checks these): {', '.join(not_started)}")
    untrained = untrained_labels(data)
    if untrained:
        print(f"Not trained yet, {MIN_PEOPLE} people must record them first (the coach checks these): "
              + ', '.join(f'{label} ({people} so far)' for label, people in untrained.items()))
    return problems


def untrained_labels(data):
    """{exercise: people} for the exercises the camera does not check yet that
    fewer than MIN_PEOPLE people recorded.

    They are left out of training and testing until enough people record them:
    learned from one person, an exercise takes frames from the others (in the
    report and in the model) and cannot be tested on anyone new. The camera's
    own exercises (WORKOUT_CLASSES) and IDLE are always trained.
    """
    people = data.groupby('class_label')['person'].nunique()
    return {
        label: int(people[label]) for label in NEW_CLASSES
        if label in people.index and people[label] < MIN_PEOPLE
    }


def recording_runs(data):
    """A number per frame: consecutive rows with the same exercise, person and
    view are one recording."""
    keys = data[['class_label', 'person', 'view']]
    return (keys != keys.shift()).any(axis=1).cumsum().to_numpy()


def model_inputs(data):
    """(frames, MODEL_INPUTS): each frame plus how the body moved just before it.

    The movement window holds the last MOVEMENT_FRAMES frames (1.5 s at 10
    frames a second) of the same recording run: consecutive rows with the same
    exercise, person and view, so a window never mixes two recordings.
    """
    frames = data[FEATURES].to_numpy(np.float32)
    run = recording_runs(data)
    inputs = np.zeros((len(data), MODEL_INPUTS), dtype=np.float32)
    start = 0
    for index in range(len(data)):
        if index and run[index] != run[index - 1]:
            start = index
        first = max(start, index - MOVEMENT_FRAMES + 1)
        inputs[index] = model_input_from_rows(frames[first:index + 1])[0]
    return inputs


def still_frames(data, runs=None):
    """True for the frames of an exercise recording where the person stood still.

    Waiting for the countdown or resting between repetitions is saved under
    the exercise's name, which teaches the model that standing still is that
    exercise. These frames are left out of training (they stay in the dataset
    and are still tested). IDLE is meant to be still, and the exercises that
    hardly move the body are kept whole.
    """
    runs = recording_runs(data) if runs is None else runs
    labels = data['class_label'].to_numpy()
    points = data[FEATURES].to_numpy(np.float32).reshape(-1, 33, 4)
    still = np.zeros(len(data), dtype=bool)
    for run in np.unique(runs):
        rows = np.flatnonzero(runs == run)
        if labels[rows[0]] == IDLE_LABEL or labels[rows[0]] in SMALL_MOVEMENT_EXERCISES:
            continue
        tracker = MotionTracker()
        for step, row in enumerate(rows):
            tracker.add(points[row], step * FRAME_SECONDS)
            motion = tracker.motion()
            still[row] = motion is not None and motion < STILL_MOTION
    return still


def predict_unseen(data, inputs=None, runs=None):
    """What a model that never saw the person says about each of their frames.

    Returns (guess, camera_guess, verified):
      guess         the answer when every trained label competes (None: not tested);
      camera_guess  the same answer, on the frames of CAMERA_LABELS only (at
                    the gym every trained label competes, the coach's too);
      verified      (exercise, person, view, done) for each recording of an
                    exercise the camera checks: would the gym mark it done?
    """
    inputs = model_inputs(data) if inputs is None else inputs
    runs = recording_runs(data) if runs is None else runs
    labels = data['class_label'].to_numpy()
    points = data[FEATURES].to_numpy(np.float32).reshape(-1, 33, 4)
    guess = pd.Series(index=data.index, dtype=object)
    camera_guess = pd.Series(index=data.index, dtype=object)
    still = still_frames(data, runs)
    verified = []
    for person in sorted(data['person'].unique()):
        test = (data['person'] == person).to_numpy()
        train = ~test & ~still
        if len(set(labels[train])) < 2:
            continue
        model = new_model().fit(inputs[train], labels[train])
        classes = [str(label) for label in model.classes_]
        # A label nobody else recorded cannot be tested on this person.
        rows = np.flatnonzero(test & np.isin(labels, classes))
        if not len(rows):
            continue
        probabilities = model.predict_proba(inputs[rows])
        answers = model.classes_[probabilities.argmax(axis=1)]  # what model.predict says
        guess.iloc[rows] = answers
        checked = np.isin(labels[rows], CAMERA_LABELS)
        if checked.any():
            camera_guess.iloc[rows[checked]] = answers[checked]
        for run in np.unique(runs[rows]):
            in_run = runs[rows] == run
            first = rows[in_run][0]
            if labels[first] in WORKOUT_CLASSES:
                done = replay_recording(labels[first], points[rows[in_run]], probabilities[in_run], classes,
                                        float(data['aspect'].iloc[first]))
                verified.append((labels[first], person, data['view'].iloc[first], done))
    return guess, camera_guess, verified


def replay_recording(exercise, points, probabilities, classes, aspect=1.0):
    """Would the gym mark this recording done for a member whose task is `exercise`?

    Plays it back the way gesture_engine.py reads a member: every READ_EVERY-th
    frame, the model's answer (probabilities: one row per frame, in `classes`
    order) with only the task possible: the task is taken out while the body
    cannot be doing it (possible_exercises, select_assigned_prediction). Every
    other trained exercise competes, the coach's ones too (the stricter rule,
    2026-12-13). Done once READINGS_AGREEING of the last READINGS_KEPT
    readings are the task, with the average and the latest reading at least
    CONFIDENCE (confidence_needed). Repetitions, the "NOT MOVING" check and the member's face are
    not replayed, so this is the best case for those.
    """
    expected = {exercise}
    needed = confidence_needed(exercise, CONFIDENCE)
    readings = collections.deque(maxlen=READINGS_KEPT)
    history = []
    for step, body in enumerate(points):
        now = step * FRAME_SECONDS
        history = [item for item in history if now - item[0] <= MOVEMENT_SECONDS] + [(now, body)]
        if step % READ_EVERY:
            continue
        candidates = possible_exercises(expected, history, aspect)
        if not candidates:
            readings.clear()  # the engine starts counting again once the task fits
            continue
        readings.append(select_assigned_prediction(
            probabilities[step], classes, candidates, ruled_out=expected - candidates))
        read = collections.Counter(label for label, _ in readings).most_common(1)[0][0]
        on_task = [confidence for label, confidence in readings if label == exercise]
        if (read == exercise and len(on_task) >= READINGS_AGREEING
                and sum(on_task) / len(on_task) >= needed
                and readings[-1][0] == exercise and readings[-1][1] >= needed):
            return True
    return False


def accuracy_table(data, guess, camera_guess=None, verified=()):
    """Accuracy in % per label (rows) and view, plus ALL VIEWS and frame counts.

    camera_guess and verified come from predict_unseen (camera_% and verified
    columns). A side fewer than MIN_PEOPLE people recorded gets no % of its own
    (the note says why); its frames still count in all_views_% and OVERALL.
    """
    tested = guess.notna()
    correct = guess == data['class_label']
    if camera_guess is None:
        camera_guess = pd.Series(index=data.index, dtype=object)
    camera_tested = camera_guess.notna()
    camera_correct = camera_guess == data['class_label']

    def percent(hits, asked, mask):
        mask = mask & asked
        return round(float(hits[mask].mean()) * 100, 1) if mask.any() else None

    untrained = untrained_labels(data)
    rows = []
    everyone = pd.Series(True, index=data.index)
    groups = [(label, data['class_label'] == label) for label in TRAINING_LABELS]
    groups = [(label, mask) for label, mask in groups if mask.any()]
    for label, mask in groups + [('OVERALL', everyone)]:
        row = {'exercise': label}
        few = []  # (view, people) for sides too few people recorded
        for view in VIEWS:
            side = mask & (data['view'] == view)
            people = data.loc[side, 'person'].nunique()
            if label != 'OVERALL' and 0 < people < MIN_PEOPLE:
                few.append((view.lower(), people))
                row[f'{view.lower()}_%'] = None
            else:
                row[f'{view.lower()}_%'] = percent(correct, tested, side)
        row['all_views_%'] = percent(correct, tested, mask)
        row['frames_tested'] = int((mask & tested).sum())
        row['people'] = int(data.loc[mask, 'person'].nunique())
        # Column H in Excel: the one number for the whole model (all exercises,
        # all views), on the OVERALL row only. "27.9%" opens as a percentage.
        row['total_accuracy'] = (
            f"{row['all_views_%']}%" if label == 'OVERALL' and row['all_views_%'] is not None else ''
        )
        # Only the frames of the exercises the camera marks done (and IDLE).
        row['camera_%'] = percent(camera_correct, camera_tested, mask)
        done = [finished for exercise, _, _, finished in verified if label in (exercise, 'OVERALL')]
        row['verified'] = f'{sum(done)} of {len(done)}' if done else ''
        row['checked_by'] = '' if label == 'OVERALL' else 'coach' if label in NEW_CLASSES else 'camera'
        notes = []
        if label in untrained:
            notes.append(f'not trained yet: {untrained[label]} person recorded it, needs {MIN_PEOPLE}')
        else:
            for count in sorted({people for _, people in few}):
                sides = ', '.join(view for view, people in few if people == count)
                notes.append(f"{sides}: {count} {'person' if count == 1 else 'people'} recorded this side, "
                             f"needs {MIN_PEOPLE} to be tested")
        row['note'] = '; '.join(notes)
        rows.append(row)
    rows.append(average_row(rows))
    table = pd.DataFrame(rows)
    for column in ('frames_tested', 'people'):
        table[column] = table[column].astype('Int64')  # whole numbers, blank on the average row
    return table


def average_row(rows):
    """Every label counted once (IDLE too), so long recordings do not outweigh short ones."""
    labels = [row for row in rows if row['exercise'] != 'OVERALL']

    def mean(column):
        values = [row[column] for row in labels if row[column] is not None and pd.notna(row[column])]
        return round(sum(values) / len(values), 1) if values else None

    row = {'exercise': 'AVERAGE PER EXERCISE'}
    for column in [f'{view.lower()}_%' for view in VIEWS] + ['all_views_%']:
        row[column] = mean(column)
    row.update({'frames_tested': None, 'people': None, 'total_accuracy': '', 'camera_%': mean('camera_%'),
                'verified': '', 'checked_by': '', 'note': 'every exercise counted once'})
    return row


def evaluate(data, inputs=None, runs=None):
    """Leave-one-person-out test, printed and saved to reports/."""
    inputs = model_inputs(data) if inputs is None else inputs
    runs = recording_runs(data) if runs is None else runs
    trained = ~data['class_label'].isin(untrained_labels(data)).to_numpy()
    guess, camera_guess, verified = predict_unseen(data[trained], inputs[trained], runs[trained])
    guess, camera_guess = guess.reindex(data.index), camera_guess.reindex(data.index)
    if not guess.notna().any():
        print("\nOnly one person recorded: accuracy on a new person cannot be measured.")
        return
    table = accuracy_table(data, guess, camera_guess, verified)
    columns = [f'{view.lower()}_%' for view in VIEWS] + ['all_views_%', 'camera_%']

    def cell(row, column):
        if pd.notna(row[column]):
            return f'{row[column]:>8.1f}%'
        return f"{'coach' if column == 'camera_%' and row['checked_by'] == 'coach' else '-':>9}"

    print(f"\nAccuracy on people the model did not train on ({data['person'].nunique()} people tested in turn):")
    print(f"{'':<36}{'FRONT':>9}{'LEFT':>9}{'RIGHT':>9}{'ALL':>9}{'CAMERA':>9}{'VERIFIED':>11}")
    for _, row in table.iterrows():
        cells = ''.join(cell(row, column) for column in columns)
        frames = '' if pd.isna(row['frames_tested']) else f"  ({row['frames_tested']} frames)"
        print(f"{row['exercise']:<36}{cells}{row['verified']:>11}{frames}")
    notes = [(row['exercise'], row['note']) for _, row in table.iterrows()
             if row['note'] and row['exercise'] != 'AVERAGE PER EXERCISE']
    if notes:
        print("\n- = not tested." + ''.join(f"\n  {label}: {note}" for label, note in notes))

    by_name = table.set_index('exercise')
    overall, average = by_name.loc['OVERALL'], by_name.loc['AVERAGE PER EXERCISE']

    def shown(value):
        return f'{value}%' if pd.notna(value) else '-'

    print(f"\nTOTAL ACCURACY: {overall['total_accuracy'] or '-'} (every trained label competes)")
    print(f"CAMERA ACCURACY: {shown(overall['camera_%'])} (the {len(WORKOUT_CLASSES)} exercises the camera "
          f"marks done and IDLE; every trained exercise competes, like at the gym)")
    print(f"AVERAGE PER EXERCISE: {shown(average['all_views_%'])} (the camera's {len(WORKOUT_CLASSES)} and IDLE: "
          f"{shown(average['camera_%'])}; every exercise counted once)")
    if overall['verified']:
        print(f"VERIFIED: {overall['verified']} recordings of the camera's exercises would be marked done "
              f"at the gym (5 of 7 readings at {CONFIDENCE:.0%}; reps not replayed)")

    tested = guess.notna()
    truth, answered = data.loc[tested, 'class_label'], guess[tested]
    labels = [label for label in TRAINING_LABELS if label in set(truth) | set(answered)]
    matrix = pd.DataFrame(confusion_matrix(truth, answered, labels=labels), index=labels, columns=labels)
    print("\nMost common mistakes (really doing -> model said):")
    mistakes = [
        (matrix.loc[real, said], real, said)
        for real in labels for said in labels if real != said and matrix.loc[real, said] > 0
    ]
    for count, real, said in sorted(mistakes, reverse=True)[:8]:
        print(f"  {real} -> {said}: {count} of {matrix.loc[real].sum()} frames")
    if not mistakes:
        print("  none")

    os.makedirs(REPORTS_DIR, exist_ok=True)
    saved = []
    for name, write in (
        ('accuracy_report.csv', lambda path: table.to_csv(path, index=False)),
        ('confusion_matrix.csv', lambda path: matrix.to_csv(path, index_label='really doing / model said')),
        (HISTORY_FILE, lambda path: append_history(path, data, table)),
    ):
        try:
            write(os.path.join(REPORTS_DIR, name))
            saved.append(name)
        except PermissionError:
            print(f"\nCould not write reports\\{name}: it is open in Excel. Close Excel and train again.")
    if saved:
        print(f"\nSaved to {REPORTS_DIR}: {', '.join(saved)}")


# One row per training, never overwritten: the accuracy over time, workout by workout.
HISTORY_FILE = 'accuracy_history.csv'


def history_row(data, table, when=None):
    """{column: value} for accuracy_history.csv (fixed columns, so rows line up)."""
    by_label = dict(zip(table['exercise'], table['all_views_%']))
    overall = table.set_index('exercise').loc['OVERALL']
    row = {
        'date_time': (when or pd.Timestamp.now()).strftime('%Y-%m-%d %H:%M'),
        'total_%': by_label.get('OVERALL'),
        # Only the camera's exercises and IDLE: steadier than total_%, which
        # mixes in the coach's exercises as they are added.
        'camera_%': overall['camera_%'],
        'verified': overall['verified'],
        'workouts_recorded': int(data.loc[data['class_label'] != IDLE_LABEL, 'class_label'].nunique()),
        'people': int(data['person'].nunique()),
        'frames': int(len(data)),
    }
    for label in TRAINING_LABELS:
        row[f'{label.lower()}_%'] = by_label.get(label)
    return row


def append_history(path, data, table, when=None):
    row = pd.DataFrame([history_row(data, table, when)])
    if os.path.exists(path):
        with open(path, newline='', encoding='utf-8') as history_file:
            header = next(csv.reader(history_file), [])
        if header and header != list(row.columns):
            # Exercises were added since the file was started: write it again
            # with every column, so the columns still line up. Earlier rows
            # keep their numbers and are blank for the new exercises.
            history = pd.read_csv(path)
            columns = list(row.columns) + [column for column in history.columns if column not in row.columns]
            pd.concat([history, row], ignore_index=True).reindex(columns=columns).to_csv(path, index=False)
            return
    row.to_csv(path, mode='a', header=not os.path.exists(path), index=False)


def measure_rep_limits(data):
    """{exercise: {view: [flexed, extended] or None}} from the recorded movement.

    The limits sit a quarter of the way in from the lowest and highest angles
    people really reach, so a slightly shallow repetition still counts.
    """
    limits = {}
    for exercise in RECORDED_CLASSES:
        if exercise in LIFT_RULES:
            continue  # counted by how far the body rises, not by an angle
        for view in VIEWS:
            rows = data[(data['class_label'] == exercise) & (data['view'] == view)]
            lows, highs = [], []
            for _, recording in rows.groupby('person'):
                points = recording[FEATURES].to_numpy(np.float32).reshape(-1, 33, 4)
                angles = [
                    angle for body, aspect in zip(points, recording['aspect'].astype(float))
                    if (angle := measured_angle(body, EXERCISE_ANGLES[exercise]['joints'], aspect)) is not None
                ]
                if len(angles) >= 50:
                    low, high = np.percentile(angles, [10, 90])
                    lows.append(low)
                    highs.append(high)
            if not lows:
                continue
            low, high = float(np.median(lows)), float(np.median(highs))
            reach = high - low
            limits.setdefault(exercise, {})[view] = (
                [round(low + reach / 4, 1), round(high - reach / 4, 1)] if reach >= MIN_REP_RANGE else None
            )
    return limits


def views_not_counted(limits):
    """{exercise: [views whose repetitions cannot be counted]}."""
    blocked = {
        exercise: [view for view, measured in views.items() if measured is None]
        for exercise, views in limits.items()
    }
    return {exercise: views for exercise, views in blocked.items() if views}


def main():
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument('--allow-small', action='store_true',
                        help="Save the model even if some labels have too few frames or people.")
    args = parser.parse_args()

    data = load()
    problems = report_counts(data)
    if data['class_label'].nunique() < 2:
        sys.exit("\nRecord at least two labels before training.")
    if problems:
        print("\nNot enough recordings yet:\n  " + "\n  ".join(problems))
        if not args.allow_small:
            sys.exit("Record more, or use --allow-small to train anyway (expect weaker results).")
        print("Training anyway (--allow-small).")

    # Exercises too few people recorded are left out (untrained_labels); their
    # repetition limits below are still measured from everything recorded.
    trained = ~data['class_label'].isin(untrained_labels(data)).to_numpy()
    if data.loc[trained, 'class_label'].nunique() < 2:
        sys.exit(f"\nAt least two labels need recordings from {MIN_PEOPLE} people before training.")

    inputs = model_inputs(data)
    evaluate(data, inputs, recording_runs(data))

    still = still_frames(data)
    learned = trained & ~still
    print(f"\nLeft out of training: {int((trained & still).sum())} frames where the person stood still.")
    model = new_model().fit(inputs[learned], data.loc[learned, 'class_label'])
    if os.path.exists(MODEL_PATH):
        shutil.copy2(MODEL_PATH, BACKUP_PATH)
        print(f"\nPrevious model kept as {BACKUP_PATH}")
    # Compressed: about 5 times smaller with the same answers. Plain, the 25
    # exercises take 199 MB and GitHub refuses files over 100 MB.
    joblib.dump(model, MODEL_PATH, compress=('zlib', 3))
    print(f"Model trained on {int(learned.sum())} frames ({', '.join(model.classes_)}) saved to {MODEL_PATH}")

    limits = measure_rep_limits(data)
    with open(REP_LIMITS_PATH, 'w', encoding='utf-8') as limits_file:
        json.dump(limits, limits_file, indent=2)
    with open(CAMERA_VIEWS_PATH, 'w', encoding='utf-8') as views_file:
        json.dump({'not_counted': views_not_counted(limits)}, views_file, indent=2)
    for exercise, views in limits.items():
        for view, measured in views.items():
            if measured is None:
                print(f"  {exercise} {view}: too little joint movement visible, reps are not counted from this side")
    print("Restart the Gesture Engine to use it.")


if __name__ == '__main__':
    main()
