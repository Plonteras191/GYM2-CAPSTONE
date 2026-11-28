"""Train the workout model from real recordings (scripts/collect_data.py).

    python scripts/train_model.py
    python scripts/train_model.py --allow-small   # train anyway, e.g. a first try

Uses datasets/real_workout_dataset.csv and only the 8 training labels (the
7 Training Plan classes and IDLE). Accuracy is measured honestly: the model
is tested on each recorded person after training on everyone else, so the
score says how well it reads someone it has never seen.

Before saving, every label needs at least MIN_FRAMES frames from at least
MIN_PEOPLE people. The previous model is kept as models/workout_model_gif.pkl
the first time. Restart the engine afterwards to load the new model.
"""

import argparse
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
from pose_features import TRAINING_LABELS  # noqa: E402

warnings.filterwarnings('ignore')

DATASET_PATH = os.path.join(ENGINE_DIR, 'datasets', 'real_workout_dataset.csv')
MODEL_PATH = os.path.join(ENGINE_DIR, 'models', 'workout_model.pkl')
BACKUP_PATH = os.path.join(ENGINE_DIR, 'models', 'workout_model_gif.pkl')
FEATURES = [f'{axis}{i}' for i in range(1, 34) for axis in 'xyzv']
MIN_FRAMES = 200
MIN_PEOPLE = 2


def new_model():
    return RandomForestClassifier(
        n_estimators=200, min_samples_leaf=2, class_weight='balanced', random_state=42, n_jobs=-1,
    )


def load():
    if not os.path.exists(DATASET_PATH):
        sys.exit(f"No recordings yet: {DATASET_PATH}\nRecord first, e.g. "
                 'python scripts/collect_data.py "PUSH UP" --person john')
    data = pd.read_csv(DATASET_PATH)
    data['class_label'] = data['class_label'].astype(str).str.upper().str.strip()
    data['person'] = data['person'].astype(str).str.lower().str.strip()
    unknown = sorted(set(data['class_label']) - set(TRAINING_LABELS))
    if unknown:
        print(f"Ignoring labels the Training Plan does not use: {', '.join(unknown)}")
    return data[data['class_label'].isin(TRAINING_LABELS)].reset_index(drop=True)


def report_counts(data):
    """Print frames and people per label; return the problems found."""
    problems = []
    print(f"\n{'LABEL':<18}{'FRAMES':>8}  PEOPLE")
    for label in TRAINING_LABELS:
        rows = data[data['class_label'] == label]
        people = sorted(rows['person'].unique())
        print(f"{label:<18}{len(rows):>8}  {', '.join(people) or '-'}")
        if len(rows) < MIN_FRAMES:
            problems.append(f"{label}: {len(rows)} frames (needs {MIN_FRAMES})")
        if len(people) < MIN_PEOPLE:
            problems.append(f"{label}: {len(people)} person (needs {MIN_PEOPLE})")
    return problems


def evaluate(data):
    """Leave-one-person-out test: per-label accuracy on unseen people."""
    people = sorted(data['person'].unique())
    if len(people) < 2:
        print("\nOnly one person recorded: accuracy on a new person cannot be measured.")
        return
    truth, guess = [], []
    for person in people:
        train, test = data[data['person'] != person], data[data['person'] == person]
        model = new_model().fit(train[FEATURES].to_numpy(np.float32), train['class_label'])
        truth.extend(test['class_label'])
        guess.extend(model.predict(test[FEATURES].to_numpy(np.float32)))
    truth, guess = np.array(truth), np.array(guess)

    labels = [label for label in TRAINING_LABELS if label in set(truth)]
    print(f"\nAccuracy on people the model did not train on ({len(people)} people tested in turn):")
    for label in labels:
        mask = truth == label
        print(f"  {label:<18}{(guess[mask] == label).mean() * 100:6.1f}%  ({mask.sum()} frames)")
    print(f"  {'OVERALL':<18}{(guess == truth).mean() * 100:6.1f}%")

    matrix = confusion_matrix(truth, guess, labels=labels)
    short = [label[:7] for label in labels]
    print("\nWhat each label was read as (rows = really doing, columns = model said):")
    print(' ' * 18 + ''.join(f'{name:>9}' for name in short))
    for label, row in zip(labels, matrix):
        print(f"{label:<18}" + ''.join(f'{count:>9}' for count in row))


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

    evaluate(data)

    model = new_model().fit(data[FEATURES].to_numpy(np.float32), data['class_label'])
    if os.path.exists(MODEL_PATH) and not os.path.exists(BACKUP_PATH):
        shutil.copy2(MODEL_PATH, BACKUP_PATH)
        print(f"\nPrevious model kept as {BACKUP_PATH}")
    with open(MODEL_PATH, 'wb') as model_file:
        pickle.dump(model, model_file)
    print(f"Model trained on {len(data)} frames ({', '.join(model.classes_)}) saved to {MODEL_PATH}")
    print("Restart the Gesture Engine to use it.")


if __name__ == '__main__':
    main()
