"""Train the workout model from real recordings (scripts/collect_data.py).

    python scripts/train_model.py
    python scripts/train_model.py --allow-small   # train anyway, e.g. a first try

Uses datasets/real_workout_dataset.csv and only the 12 training labels (the
11 Training Plan exercises and IDLE). Each frame is judged together with how
the body moved in the 1.5 s before it (pose_features.model_input_from_rows),
the same input the live engine builds. Accuracy is measured honestly: the
model is tested on each recorded person after training on everyone else, so
the score says how well it reads someone it has never seen. It is reported
per exercise and per view (front, left, right), on screen and in
reports/accuracy_report.csv and reports/confusion_matrix.csv.

Before saving, every label and view needs at least MIN_FRAMES frames from at
least MIN_PEOPLE people. The model it replaces is kept as
models/workout_model_previous.pkl. The joint angles of each view are measured
too (models/rep_limits.json, used to count repetitions); sides where they
cannot be counted are shown to the coach in the Training Plan. Restart the engine
afterwards to load the new model.
"""

import argparse
import json
import os
import pickle
import shutil
import sys
import warnings

import numpy as np
import pandas as pd
from sklearn.ensemble import RandomForestClassifier
from sklearn.metrics import confusion_matrix

ENGINE_DIR = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, ENGINE_DIR)
from pose_features import (  # noqa: E402
    MODEL_INPUTS, MOVEMENT_FRAMES, TRAINING_LABELS, VIEWS, WORKOUT_CLASSES,
    measured_angle, model_input_from_rows,
)
from rep_counter import EXERCISE_ANGLES, REP_LIMITS_PATH  # noqa: E402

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
    """Print frames and people per label and view; return the problems found."""
    problems = []
    print(f"\n{'FRAMES (PEOPLE)':<28}" + ''.join(f'{view:>14}' for view in VIEWS))
    for label in TRAINING_LABELS:
        cells = []
        for view in VIEWS:
            rows = data[(data['class_label'] == label) & (data['view'] == view)]
            people = rows['person'].nunique()
            cells.append(f'{len(rows)} ({people})')
            if len(rows) < MIN_FRAMES or people < MIN_PEOPLE:
                problems.append(f"{label} {view}: {len(rows)} frames from {people} people "
                                f"(needs {MIN_FRAMES} from {MIN_PEOPLE})")
        print(f"{label:<28}" + ''.join(f'{cell:>14}' for cell in cells))
    return problems


def model_inputs(data):
    """(frames, MODEL_INPUTS): each frame plus how the body moved just before it.

    The movement window holds the last MOVEMENT_FRAMES frames (1.5 s at 10
    frames a second) of the same recording run: consecutive rows with the same
    exercise, person and view, so a window never mixes two recordings.
    """
    frames = data[FEATURES].to_numpy(np.float32)
    keys = data[['class_label', 'person', 'view']]
    run = (keys != keys.shift()).any(axis=1).cumsum().to_numpy()
    inputs = np.zeros((len(data), MODEL_INPUTS), dtype=np.float32)
    start = 0
    for index in range(len(data)):
        if index and run[index] != run[index - 1]:
            start = index
        first = max(start, index - MOVEMENT_FRAMES + 1)
        inputs[index] = model_input_from_rows(frames[first:index + 1])[0]
    return inputs


def predict_unseen(data, inputs=None):
    """The model's answer for every frame, from a model that never saw that person."""
    inputs = model_inputs(data) if inputs is None else inputs
    guess = pd.Series(index=data.index, dtype=object)
    for person in sorted(data['person'].unique()):
        test = (data['person'] == person).to_numpy()
        train = ~test
        if data.loc[train, 'class_label'].nunique() < 2:
            continue
        model = new_model().fit(inputs[train], data.loc[train, 'class_label'])
        # A label nobody else recorded cannot be tested on this person.
        testable = test & data['class_label'].isin(model.classes_).to_numpy()
        if testable.any():
            guess[testable] = model.predict(inputs[testable])
    return guess


def accuracy_table(data, guess):
    """Accuracy in % per label (rows) and view, plus ALL VIEWS and frame counts."""
    tested = guess.notna()
    correct = guess == data['class_label']

    def percent(mask):
        mask = mask & tested
        return round(float(correct[mask].mean()) * 100, 1) if mask.any() else None

    rows = []
    everyone = pd.Series(True, index=data.index)
    groups = [(label, data['class_label'] == label) for label in TRAINING_LABELS]
    groups = [(label, mask) for label, mask in groups if mask.any()]
    for label, mask in groups + [('OVERALL', everyone)]:
        row = {'exercise': label}
        for view in VIEWS:
            row[f'{view.lower()}_%'] = percent(mask & (data['view'] == view))
        row['all_views_%'] = percent(mask)
        row['frames_tested'] = int((mask & tested).sum())
        row['people'] = int(data.loc[mask, 'person'].nunique())
        # Column H in Excel: the one number for the whole model (all exercises,
        # all views), on the OVERALL row only. "27.9%" opens as a percentage.
        row['total_accuracy'] = (
            f"{row['all_views_%']}%" if label == 'OVERALL' and row['all_views_%'] is not None else ''
        )
        rows.append(row)
    return pd.DataFrame(rows)


def evaluate(data, inputs=None):
    """Leave-one-person-out test, printed and saved to reports/."""
    guess = predict_unseen(data, inputs)
    if not guess.notna().any():
        print("\nOnly one person recorded: accuracy on a new person cannot be measured.")
        return
    table = accuracy_table(data, guess)
    columns = [f'{view.lower()}_%' for view in VIEWS] + ['all_views_%']

    print(f"\nAccuracy on people the model did not train on ({data['person'].nunique()} people tested in turn):")
    print(f"{'':<28}{'FRONT':>9}{'LEFT':>9}{'RIGHT':>9}{'ALL':>9}")
    for _, row in table.iterrows():
        cells = ''.join(f'{row[column]:>8.1f}%' if pd.notna(row[column]) else f"{'-':>9}" for column in columns)
        print(f"{row['exercise']:<28}{cells}  ({row['frames_tested']} frames)")
    print(f"\nTOTAL ACCURACY: {table.iloc[-1]['total_accuracy'] or '-'}")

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
    row = {
        'date_time': (when or pd.Timestamp.now()).strftime('%Y-%m-%d %H:%M'),
        'total_%': by_label.get('OVERALL'),
        'workouts_recorded': int(data.loc[data['class_label'] != TRAINING_LABELS[-1], 'class_label'].nunique()),
        'people': int(data['person'].nunique()),
        'frames': int(len(data)),
    }
    for label in TRAINING_LABELS:
        row[f'{label.lower()}_%'] = by_label.get(label)
    return row


def append_history(path, data, table, when=None):
    row = pd.DataFrame([history_row(data, table, when)])
    row.to_csv(path, mode='a', header=not os.path.exists(path), index=False)


def measure_rep_limits(data):
    """{exercise: {view: [flexed, extended] or None}} from the recorded movement.

    The limits sit a quarter of the way in from the lowest and highest angles
    people really reach, so a slightly shallow repetition still counts.
    """
    limits = {}
    for exercise in WORKOUT_CLASSES:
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

    inputs = model_inputs(data)
    evaluate(data, inputs)

    model = new_model().fit(inputs, data['class_label'])
    if os.path.exists(MODEL_PATH):
        shutil.copy2(MODEL_PATH, BACKUP_PATH)
        print(f"\nPrevious model kept as {BACKUP_PATH}")
    with open(MODEL_PATH, 'wb') as model_file:
        pickle.dump(model, model_file)
    print(f"Model trained on {len(data)} frames ({', '.join(model.classes_)}) saved to {MODEL_PATH}")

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
