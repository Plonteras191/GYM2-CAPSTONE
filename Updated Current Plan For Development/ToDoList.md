# Workouts to Retrain

Updated on December 13, 2026, after the new Flat Bench Press recordings (47,391 frames, 7 people).

| Result | Before | Now |
|---|---|---|
| Total accuracy | 68.5% | **76.8%** |
| Recordings the camera would mark done | 33 of 108 | **81 of 151** |
| Exercises below 60% | 8 of 25 | **0 of 25** |

These are test results. They become official after you train the model in Step 4.

Run all the codes inside this folder:

```powershell
cd "C:\Users\THUNDEROBOT\OneDrive\Desktop\gym2\Gesture Engine"
```

## Step 1. Bench exercises

Do these together while the bench is out. Set the bench **flat** for number 1, and to about **45 degrees** for numbers 2 and 3.

### 1. Flat Bench Dumbbell Press: 76.3%

- **Marked done by the camera:** 7 of 15
- **Why it is low:** The camera calls it Fly (29%) or Incline Fly (11%). matiaong's left side was recorded while the body was still moving on the bench.
- **How to do it:** Set the bench fully flat. Bend the elbows fully on every rep. Lie down and be ready before the countdown ends.

- [ ] New people

```powershell
.\venv\Scripts\python.exe scripts\collect_data.py "FLAT BENCH DUMBBELL PRESS" --person rylord --frames 150 --countdown 10 --no-train
.\venv\Scripts\python.exe scripts\collect_data.py "FLAT BENCH DUMBBELL PRESS" --person panisan --frames 150 --countdown 10 --no-train
```

- [ ] Redo

```powershell
.\venv\Scripts\python.exe scripts\collect_data.py "FLAT BENCH DUMBBELL PRESS" --person matiaong --frames 150 --countdown 10 --redo --view left --no-train
```

### 2. Incline Dumbbell Press: 77.3%

- **Marked done by the camera:** 11 of 12
- **Why it is low:** It is not low anymore. Only rylord's left side is still the old recording, and it gets 7%. All the other sides get 99% or 100%.
- **How to do it:** Set the bench to about 45 degrees. Turn fully to the left side.

- [ ] Redo

```powershell
.\venv\Scripts\python.exe scripts\collect_data.py "INCLINE DUMBBELL PRESS" --person rylord --frames 150 --countdown 10 --redo --view left --no-train
```

### 3. Dumbbell Incline Fly: 60.5%

- **Checked by:** the coach
- **Why it is low:** rylord's front and left are 0%, and the right is 35%. The bench was flat on the right side, and the hips and knees were bent on the left side.
- **How to do it:** Set the bench to about 45 degrees. Lie back fully, then open the arms wide.

- [ ] Redo

```powershell
.\venv\Scripts\python.exe scripts\collect_data.py "DUMBBELL INCLINE FLY" --person rylord --frames 150 --countdown 10 --redo --no-train
```

## Step 2. The other low exercises

### 4. Dumbbell Upright Row: 79.9%

- **Checked by:** the coach
- **Why it is low:** This is the lowest now. The camera calls it Biceps Curl (19%) or Lateral Raise (18%). francis's left is 1% and right is 0%, because the elbows hardly go up.
- **How to do it:** Pull straight up along the body. The elbows must end higher than the hands.

- [ ] New people

```powershell
.\venv\Scripts\python.exe scripts\collect_data.py "DUMBBELL UPRIGHT ROW" --person james --frames 150 --countdown 5 --no-train
.\venv\Scripts\python.exe scripts\collect_data.py "DUMBBELL UPRIGHT ROW" --person rylord --frames 150 --countdown 5 --no-train
```

- [ ] Redo

```powershell
.\venv\Scripts\python.exe scripts\collect_data.py "DUMBBELL UPRIGHT ROW" --person francis --frames 150 --countdown 5 --redo --view left --no-train
.\venv\Scripts\python.exe scripts\collect_data.py "DUMBBELL UPRIGHT ROW" --person francis --frames 150 --countdown 5 --redo --view right --no-train
```

### 5. Dumbbell Romanian Deadlift: 77.4%

- **Marked done by the camera:** 9 of 18
- **Why it is low:** The camera calls it Single Leg Deadlift (22%) or Deadlift (14%). go (both sides) and matiaong (right) bent the knees too much.
- **How to do it:** Keep the knees almost straight and push the hips back.

- [ ] New people

```powershell
.\venv\Scripts\python.exe scripts\collect_data.py "DUMBBELL ROMANIAN DEADLIFT" --person val --frames 150 --countdown 5 --no-train
.\venv\Scripts\python.exe scripts\collect_data.py "DUMBBELL ROMANIAN DEADLIFT" --person james --frames 150 --countdown 5 --no-train
```

- [ ] Redo

```powershell
.\venv\Scripts\python.exe scripts\collect_data.py "DUMBBELL ROMANIAN DEADLIFT" --person go --frames 150 --countdown 5 --redo --view left --no-train
.\venv\Scripts\python.exe scripts\collect_data.py "DUMBBELL ROMANIAN DEADLIFT" --person go --frames 150 --countdown 5 --redo --view right --no-train
.\venv\Scripts\python.exe scripts\collect_data.py "DUMBBELL ROMANIAN DEADLIFT" --person matiaong --frames 150 --countdown 5 --redo --view right --no-train
```

## Step 3. Only if there is still time

### 6. Dumbbell Kickback: 64.4%

- **Marked done by the camera:** 0 of 6
- **Why it is low:** Only 2 people. The camera calls it Row 27% of the time, because francis did not straighten the arm enough.
- **How to do it:** Keep the upper arm still and straighten the elbow fully.

- [ ] New people

```powershell
.\venv\Scripts\python.exe scripts\collect_data.py "DUMBBELL KICKBACK" --person go --frames 150 --countdown 5 --no-train
.\venv\Scripts\python.exe scripts\collect_data.py "DUMBBELL KICKBACK" --person matiaong --frames 150 --countdown 5 --no-train
```

- [ ] Redo

```powershell
.\venv\Scripts\python.exe scripts\collect_data.py "DUMBBELL KICKBACK" --person francis --frames 150 --countdown 5 --redo --no-train
```

### 7. Dumbbell Lunge: 65.2%

- **Marked done by the camera:** 1 of 9
- **Why it is low:** The camera calls it Step Up 18% of the time. On panisan's left side the dumbbells were near the shoulders.
- **How to do it:** Let the dumbbells hang at the sides.

- [ ] New people

```powershell
.\venv\Scripts\python.exe scripts\collect_data.py "DUMBBELL LUNGE" --person val --frames 150 --countdown 5 --no-train
.\venv\Scripts\python.exe scripts\collect_data.py "DUMBBELL LUNGE" --person francis --frames 150 --countdown 5 --no-train
```

- [ ] Redo

```powershell
.\venv\Scripts\python.exe scripts\collect_data.py "DUMBBELL LUNGE" --person panisan --frames 150 --countdown 5 --redo --view left --no-train
```

## Step 4. Train once, after all the recordings

- [ ] Train the model

```powershell
.\venv\Scripts\python.exe scripts\train_model.py --allow-small
```

- [ ] Open `Gesture Engine\reports\accuracy_report.csv` and compare it with the table below.
- [ ] Restart the camera engine so it uses the new model.
- [ ] Update the numbers in the paper and in the computer vision pipeline picture.

**If the new result is worse**, bring back the old recordings and model:

```powershell
Copy-Item datasets\archive\real_workout_dataset_before_retrain.csv datasets\real_workout_dataset.csv -Force
Copy-Item models\archive\workout_model_before_retrain.pkl models\workout_model.pkl -Force
```

## All 25 exercises, lowest to highest

"Before" is the result from the last training.

| # | Exercise | Before | Now | Front | Left | Right | People | Checked by | Marked done |
|---|---|---|---|---|---|---|---|---|---|
| 1 | Dumbbell Incline Fly | 66.9% | **60.5%** | 68.2% | 49.9% | 63.5% | 3 | coach | - |
| 2 | Dumbbell Biceps Curl | 45.9% | **62.3%** | 55.9% | 78.3% | 52.9% | 5 | coach | - |
| 3 | Dumbbell Kickback | 64.0% | **64.4%** | 50.0% | 60.0% | 80.3% | 2 | camera | 0 of 6 |
| 4 | Dumbbell Rear Lateral Raise | 73.0% | **64.4%** | 72.0% | 87.3% | 33.3% | 3 | coach | - |
| 5 | Dumbbell Lunge | 66.7% | **65.2%** | 72.7% | 59.6% | 63.3% | 3 | camera | 1 of 9 |
| 6 | Dumbbell Single Leg Deadlift | 70.6% | **66.4%** | 48.8% | 71.5% | 83.8% | 3 | coach | - |
| 7 | Dumbbell Standing Calf Raise | 69.8% | **67.1%** | 62.7% | 91.1% | 47.3% | 3 | coach | - |
| 8 | Dumbbell Concentration Curl | 68.7% | **67.4%** | 72.6% | 68.8% | 61.5% | 3 | coach | - |
| 9 | Dumbbell Shrug | 70.0% | **68.8%** | 65.7% | 95.6% | 45.3% | 3 | coach | - |
| 10 | Dumbbell Front Raise | 69.9% | **70.7%** | 82.0% | 68.2% | 61.8% | 3 | camera | 5 of 9 |
| 11 | Flat Bench Dumbbell Press | 37.9% | **76.3%** | 79.7% | 80.6% | 67.9% | 5 | camera | 7 of 15 |
| 12 | Dumbbell Hammer Curl | 45.4% | **77.0%** | 92.4% | 73.1% | 66.3% | 5 | camera | 4 of 15 |
| 13 | Incline Dumbbell Press | 13.2% | **77.3%** | 99.7% | 48.6% | 100.0% | 4 | camera | 11 of 12 |
| 14 | Dumbbell Romanian Deadlift | 56.0% | **77.4%** | 80.3% | 74.0% | 77.7% | 6 | camera | 9 of 18 |
| 15 | Dumbbell Pullover | 79.4% | **77.8%** | 73.3% | 78.0% | 81.4% | 2 | camera | 3 of 7 |
| 16 | Dumbbell Fly | 81.2% | **79.2%** | 96.9% | 86.4% | 56.9% | 3 | coach | - |
| 17 | Dumbbell Upright Row | 51.4% | **79.9%** | 83.6% | 84.7% | 70.8% | 5 | coach | - |
| 18 | Dumbbell Row | 49.6% | **82.8%** | 95.2% | 79.2% | 73.9% | 5 | camera | 11 of 15 |
| 19 | Dumbbell Deadlift | 82.6% | **82.9%** | 75.2% | 88.0% | 86.5% | 4 | coach | - |
| 20 | Dumbbell Lateral Raise | 84.9% | **83.9%** | 86.8% | 85.6% | 79.1% | 6 | camera | 11 of 18 |
| 21 | Standing Overhead Press | 31.7% | **84.0%** | 82.9% | 89.4% | 79.3% | 5 | camera | 10 of 15 |
| 22 | Goblet Squat | 86.4% | **85.8%** | 90.0% | 72.3% | 96.8% | 4 | camera | 9 of 12 |
| 23 | Dumbbell Step Up | 92.4% | **92.0%** | 94.3% | 87.0% | 94.7% | 4 | coach | - |
| 24 | Dumbbell Arnold Press | 93.1% | **93.0%** | 88.4% | 93.1% | 97.6% | 3 | coach | - |
| 25 | Dumbbell Standing Triceps Extension | 96.9% | **93.9%** | 100.0% | 99.6% | 81.1% | 3 | coach | - |
| - | Resting (not an exercise) | 77.7% | **76.1%** | 95.2% | 79.3% | 48.8% | 4 | - | - |




