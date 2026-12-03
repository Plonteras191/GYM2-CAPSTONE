# Workout Recognition: Data Collection and Accuracy Report

Recorded on **December 2, 2026** at the gym, with the gym's Reolink CCTV (camera `cctv_2`, 2304 × 1296 px).
**11 exercises + IDLE, 4 participants, 12,603 recorded frames.**
Final accuracy on people the model never saw: **72.3%**.

---

## 1. Final result at a glance

| # | Exercise | People who recorded it | Frames | FRONT | LEFT | RIGHT | **ALL sides** |
|---|---|---|---|---|---|---|---|
| 1 | Dumbbell Lateral Raise | james, rylord | 900 | 91.3% | 62.3% | 63.3% | **72.3%** |
| 2 | Standing Overhead Press | francis, rylord | 933 | 69.3% | 48.9% | 45.0% | **54.2%** |
| 3 | Dumbbell Hammer Curl | james, rylord | 1,015 | 84.0% | 76.1% | 70.3% | **76.7%** |
| 4 | Goblet Squat | francis, val | 974 | 93.7% | 84.8% | 86.3% | **88.0%** |
| 5 | Dumbbell Lunge | james, rylord | 900 | 83.0% | 81.0% | 87.7% | **83.9%** |
| 6 | Dumbbell Romanian Deadlift | francis, rylord | 980 | 91.3% | 72.7% | 54.7% | **74.4%** |
| 7 | Dumbbell Row | james, rylord | 1,115 | 60.3% | 77.1% | 65.3% | **67.7%** |
| 8 | Dumbbell Kickback | james, francis | 956 | 54.7% | 86.3% | 60.7% | **66.8%** |
| 9 | Incline Dumbbell Press | francis, rylord | 1,021 | 0.0% | 82.5% | 0.0% | **51.8%** |
| 10 | Flat Bench Dumbbell Press | francis, james | 900 | 0.7% | 71.3% | 72.0% | **48.0%** |
| 11 | Dumbbell Pullover | francis, rylord | 959 | 84.0% | 96.4% | 93.8% | **91.6%** |
| – | IDLE (not exercising) | francis, james, rylord, val | 1,950 | 95.9% | 81.5% | 64.8% | **81.9%** |
| | **OVERALL** | **4 people** | **12,603** | **72.1%** | **77.4%** | **66.6%** | **72.3%** |

The same numbers are saved by the system in `Gesture Engine\reports\accuracy_report.csv` (the total is in column H)
and every training run is logged in `Gesture Engine\reports\accuracy_history.csv`.

> 📷 **IMAGE 1:** screenshot of `accuracy_report.csv` opened in Excel → save as `WorkOutStuff_images/01_accuracy_report.png`
>
> ![Accuracy report](WorkOutStuff_images/01_accuracy_report.png)

---

## 2. How the data was collected

**Tool:** `Gesture Engine\scripts\collect_data.py`, one command per exercise per person, for example:

```powershell
.\venv\Scripts\python.exe scripts\collect_data.py "GOBLET SQUAT" --person francis --frames 150 --countdown 6
```

**How a recording works**

1. The person stands 2 to 3 m from the CCTV, whole body in view, with only one person in the picture.
2. The tool records **3 sides one after another**: **FRONT** (facing the camera), **LEFT** (left side towards the camera) and **RIGHT** (right side towards the camera).
3. Each side keeps **150 frames**, at most 10 frames a second, so about **15 seconds of repetitions per side**.
4. For every frame, the camera's pose model finds **33 body points** (head, shoulders, elbows, wrists, hips, knees, ankles and so on). **Only these points are saved, never the video**, so no faces or images are stored.
5. A frame is saved only when the body is fully visible. For standing exercises, it must also be the requested side.
6. For bench exercises the side check was turned off (`--no-view-check`), because a person lying down confuses it.

**Rules we followed**

- **Every exercise was recorded by at least 2 different people.** The training needs this, so it can test on someone it did not learn from.
- **Every person recorded IDLE.** That's standing, walking, drinking and resting with the arms down, so the camera learns what *not exercising* looks like.
- Any of the 4 participants could do any exercise.

> 📷 **IMAGE 2:** screenshot of the recording window (green "RECORDING … 75/150" text with the skeleton) → `WorkOutStuff_images/02_recording_window.png`
>
> ![Recording window](WorkOutStuff_images/02_recording_window.png)

---

## 3. How the accuracy is measured (and why it is honest)

**Leave-one-person-out:** the model is trained on everyone **except one person**, then tested on that hidden person. This repeats for each of the 4 people, and the percentages above are the combined result.
So **72.3% means: on a person the model had never seen, 72.3% of the frames were named correctly.** It is the realistic number for a new gym member. It's lower than if we had tested on people the model had already seen.

**What the model looks at:**
- The 33 body points of the current frame, rescaled to a standard body size so near and far people look the same.
- **How the main joints moved in the last 1.5 seconds** (head, shoulders, elbows, wrists, hips, knees and ankles): how far, how much back and forth, and in which direction.

The model is a Random Forest (200 decision trees), trained with equal weight for each exercise.

**In the live system,** the camera does not decide from one frame. A workout is confirmed only when **5 of the last 7 checks agree** with at least **70% confidence**, and the repetitions are then counted from the joint angles. A frame-level accuracy of 72% is therefore stronger in practice, because single wrong frames are outvoted.

---

## 4. Why the percentages are like this

### 4.1 One frame vs. 1.5 seconds of movement: 51.0% → 72.3%

With the same recordings, the model first judged **one still frame at a time** and reached only **51.0%**. Many moments of different exercises look the same in a single frame:

| Same still frame | Told apart by the movement |
|---|---|
| Arms down: Lateral Raise or IDLE? | arms going up and down = raise, nothing moving = IDLE |
| Lying with the dumbbells above the chest: Flat Bench Press or Pullover? | hands go straight up = press, hands swing back over the head = pullover |
| Bent forward, dumbbells hanging: Row or Romanian Deadlift? | elbows pull back = row, whole body goes up and down = deadlift |

Adding the last 1.5 seconds of movement raised the result to **72.3%**:

| Exercise | One frame | + 1.5 s movement |
|---|---|---|
| Goblet Squat | 57.0% | 88.0% |
| IDLE | 41.2% | 81.9% |
| Hammer Curl | 46.5% | 76.7% |
| Romanian Deadlift | 36.6% | 74.4% |
| Lateral Raise | 39.6% | 72.3% |
| Flat Bench Press | 12.3% | 48.0% |
| **OVERALL** | **51.0%** | **72.3%** |

### 4.2 Exercises with the same movement get mixed up

The biggest remaining mistakes (really doing → model said):

| Mistake | Frames | Why |
|---|---|---|
| Incline Press → Pullover | 459 of 1,021 | lying down, arms moving above the chest |
| Overhead Press → Lateral Raise | 359 of 933 | both raise the arms up to and above the shoulders |
| Flat Bench Press → Pullover | 319 of 900 | lying flat, arms above the chest |
| Kickback → Row | 296 of 956 | both bent forward, elbows moving behind the body |
| Row → Romanian Deadlift | 219 of 1,115 | both bent forward with dumbbells hanging |
| Flat Bench Press → Incline Press | 149 of 900 | the same pressing motion, only the backrest differs |

The camera sees only the skeleton, not the bench or the dumbbells. **The three pressing exercises** (Overhead, Incline, Flat Bench) are therefore the hardest to tell apart.

> 📷 **IMAGE 3:** screenshot of `Gesture Engine\reports\confusion_matrix.csv` in Excel → `WorkOutStuff_images/03_confusion_matrix.png`
>
> ![Confusion matrix](WorkOutStuff_images/03_confusion_matrix.png)

### 4.3 The side of the body matters

The same exercise looks very different from the front and from the side, so some sides score much better than others. For example, Romanian Deadlift scores 91.3% from the FRONT but 54.7% from the RIGHT. That's why every exercise was recorded from 3 sides: in the gym, members do not always face the camera.

### 4.4 Only 2 people per exercise

Each exercise was done by 2 of the 4 participants. When one is hidden for testing, the model learned that exercise from **only one other body**, so a different height, arm length or speed lowers the score. **More people per exercise would raise every percentage.** This is the most effective improvement.

### 4.5 Incline Press FRONT and RIGHT = 0.0%

Rylord did not turn the bench between the sides, so all 3 of his incline recordings show his **left side**. We labelled them as LEFT, which is truthful. As a result, the **FRONT and RIGHT sides were recorded by Francis only**. When Francis is the hidden person, nobody else's FRONT or RIGHT incline is left to learn from, so those cells are 0%. Recognition still works from the LEFT (82.5%).

### 4.6 Flat Bench Press FRONT = 0.7%

From the front (feet towards the camera), a flat bench press, an incline press and a pullover look almost identical: a person lying down, arms moving above the chest. From the sides it scores 71–72%.

---

## 5. Each exercise in detail

For every exercise: how it was performed, who recorded it, the quality checks we ran on the recordings, and the corrections made.
All "reps" were counted from the recorded body points, for example the wrist height or the knee angle.

### 1. Dumbbell Lateral Raise

- **How:** standing, a dumbbell in each hand at your sides; raise the arms out to the sides up to shoulder height, then lower them.
- **Recorded by:** james, rylord. 150 frames per side each.
- **Checks:** 8 to 14 raises per side for both. Body fully visible in 100% of frames.
- **What went wrong and was fixed:**
  - **First attempt (deleted):** the IDLE recordings contained arm raises, because "stretching" was allowed. The model learned that raising arms can be IDLE and scored 27.9%. All of it was archived and recorded again, with **IDLE = arms down**.
  - **Second attempt:** one person had only IDLE and another only the raise, so the model learned *who* instead of *what* (40.8%). Fixed by having every person record IDLE.
  - James's RIGHT side first looked empty by elbow angle. **Measured by wrist height, it had 14 real raises.** From an exact side view, a lateral raise moves towards the camera.
- **Accuracy:** 72.3% (FRONT 91.3%). Lower from the sides, because a sideways raise is hard to see from the side, and it gets mixed up with the Overhead Press.

> 📷 `WorkOutStuff_images/ex01_lateral_raise.png`
>
> ![Dumbbell Lateral Raise](WorkOutStuff_images/ex01_lateral_raise.png)

### 2. Standing Overhead Press

- **How:** standing, dumbbells at the shoulders; press straight up overhead, then lower them back to the shoulders.
- **Recorded by:** francis (FRONT 150, LEFT 183, RIGHT 150), rylord (150 per side).
- **Checks:** 8 to 11 presses per side, with the wrists rising from the shoulders to overhead.
- **Fixed:** **66 frames removed** from Francis's FRONT. They came from a stopped attempt in which he stood with his arms down getting ready (50 of them arms down).
- **Accuracy:** 54.2%. Mistaken for the **Lateral Raise** in 359 frames: both lift the arms above the shoulders, and the difference (pressing straight up versus raising out to the side) is small in the skeleton.

> 📷 `WorkOutStuff_images/ex02_overhead_press.png`
>
> ![Standing Overhead Press](WorkOutStuff_images/ex02_overhead_press.png)

### 3. Dumbbell Hammer Curl

- **How:** standing, dumbbells at your sides with palms facing each other; curl them up to the shoulders and lower them.
- **Recorded by:** james (FRONT 150, LEFT 265, RIGHT 150), rylord (150 per side).
- **Checks:** 7 to 12 curls per side, with the wrists reaching shoulder height. James's extra 115 LEFT frames contain real curls and were kept.
- **Accuracy:** 76.7% (FRONT 84.0%). Some frames are mistaken for IDLE, because the arms-down moment between curls looks like standing.

> 📷 `WorkOutStuff_images/ex03_hammer_curl.png`
>
> ![Dumbbell Hammer Curl](WorkOutStuff_images/ex03_hammer_curl.png)

### 4. Goblet Squat

- **How:** hold one dumbbell upright against the chest; squat until the thighs are about level with the floor, then stand up.
- **Recorded by:** francis (150 per side), val (FRONT 150, LEFT 224, RIGHT 150).
- **Checks:** 6 to 15 squats per side, measured by how far the hips drop.
- **Fixed:** **83 standing-still frames removed**: James's 40-frame stopped attempt (0 squats), and the first 43 of Francis's FRONT frames. Val's FRONT first looked shallow by knee angle, but **by hip height it had 9 real squats**. From the front, the knees bend towards the camera.
- **Accuracy:** **88.0%**, the second best. A squat changes the whole body shape (hips go down), which is easy to see from any side.

> 📷 `WorkOutStuff_images/ex04_goblet_squat.png`
>
> ![Goblet Squat](WorkOutStuff_images/ex04_goblet_squat.png)

### 5. Dumbbell Lunge

- **How:** dumbbells at your sides; step forward and lower until both knees are bent at about 90°, push back up, alternating legs.
- **Recorded by:** james, rylord. Exactly 150 per side each.
- **Checks:** 5 to 9 lunges per side. Clean recordings, nothing removed.
- **Accuracy:** **83.9%**. Like the squat, the lowering of the whole body is easy to see. Reps are not counted from the FRONT, because the knee angle barely changes from the front.

> 📷 `WorkOutStuff_images/ex05_lunge.png`
>
> ![Dumbbell Lunge](WorkOutStuff_images/ex05_lunge.png)

### 6. Dumbbell Romanian Deadlift

- **How:** standing, dumbbells in front of the thighs; with the legs almost straight and the back flat, push the hips back and lower the dumbbells to mid-shin, then stand up.
- **Recorded by:** francis (150 per side), rylord (FRONT 230, LEFT 150, RIGHT 150).
- **Checks:** 6 to 10 reps per side. From the side the back tilts 55–57°, and from the front the hands drop to shin level.
- **Fixed:** Francis's **first attempt was redone**. His back tilted only 17° (an RDL needs about 45° or more), so it looked like standing.
- **Accuracy:** 74.4% (FRONT 91.3%). From the right side it is mistaken for the **Row**, since both are bent forward with dumbbells hanging.

> 📷 `WorkOutStuff_images/ex06_romanian_deadlift.png`
>
> ![Dumbbell Romanian Deadlift](WorkOutStuff_images/ex06_romanian_deadlift.png)

### 7. Dumbbell Row

- **How:** bend forward with the back flat and stay bent; pull the dumbbells up to the ribs, then lower them.
- **Recorded by:** james (FRONT 150, LEFT 204, RIGHT 270), rylord (FRONT 150, LEFT 150, RIGHT 191).
- **Checks:** both stayed bent forward (45–60°) in 94–99% of frames, with 9 to 15 pulls per side. The extra frames are real rows and were kept.
- **Accuracy:** 67.7%. Mistaken for the **Romanian Deadlift** (219 frames) and the **Kickback** (114): all three are bent-over exercises.

> 📷 `WorkOutStuff_images/ex07_row.png`
>
> ![Dumbbell Row](WorkOutStuff_images/ex07_row.png)

### 8. Dumbbell Kickback

- **How:** bent forward like the row, upper arms against the sides; straighten the elbows to push the dumbbells back, then bend them again.
- **Recorded by:** james (150 per side), francis (FRONT 150, LEFT 150, RIGHT 206).
- **Checks:** stayed bent (51–61°) in 100% of the side frames, with 6 to 12 kickbacks per side. From the front the elbow looks straight, so the reps were counted by hand movement instead.
- **Accuracy:** 66.8% (LEFT 86.3%). Mistaken for the **Row** in 296 frames: the same bent-over position, with only the direction of the forearm movement different. Reps are not counted from the FRONT.

> 📷 `WorkOutStuff_images/ex08_kickback.png`
>
> ![Dumbbell Kickback](WorkOutStuff_images/ex08_kickback.png)

### 9. Incline Dumbbell Press (bench)

- **How:** on an inclined bench, dumbbells at the chest; press straight up, then lower.
- **Sides on a bench:** FRONT = feet towards the camera. LEFT = head on the right of the screen. RIGHT = head on the left of the screen.
- **Recorded by:** francis (FRONT 230, LEFT 150, RIGHT 150), rylord (LEFT 491).
- **What went wrong and was fixed:**
  - Francis's LEFT was first recorded from his right side, because the bench was not turned. It was recorded again, correctly.
  - **Rylord did not turn the bench:** all three of his recordings show his left side (left shoulder nearest the camera in 100% of frames). They were **relabelled as LEFT** (option B), so the per-side numbers are truthful.
  - The backrest angle differed between the two people: Francis's was nearly flat, Rylord's was steep.
- **Accuracy:** 51.8%. LEFT is 82.5%, but FRONT and RIGHT are 0%, because only Francis has those sides (see 4.5). Mistaken for the **Pullover** in 459 frames.

> 📷 `WorkOutStuff_images/ex09_incline_press.png`
>
> ![Incline Dumbbell Press](WorkOutStuff_images/ex09_incline_press.png)

### 10. Flat Bench Dumbbell Press (bench)

- **How:** lying on a flat bench, dumbbells at the chest; press straight up, then lower.
- **Recorded by:** francis, james. 150 per side each.
- **Checks:** 5 to 13 presses per side, bench flat (back tilt 87–88°).
- **Fixed:** Francis's LEFT and RIGHT were **swapped** and were relabelled (checked frame by frame from which shoulder is nearest the camera). James's first LEFT was really his right side and had only 2 presses, so it was **recorded again**.
- **Accuracy:** 48.0%. 71–72% from the sides, but 0.7% from the FRONT. From the feet end it looks like the Incline Press and the Pullover (see 4.6).

> 📷 `WorkOutStuff_images/ex10_flat_bench_press.png`
>
> ![Flat Bench Dumbbell Press](WorkOutStuff_images/ex10_flat_bench_press.png)

### 11. Dumbbell Pullover (bench)

- **How:** lying along a flat bench, one dumbbell held with both hands above the chest, arms slightly bent; lower it back over the head in an arc, then pull it back over the chest.
- **Recorded by:** francis (FRONT 150, LEFT 155, RIGHT 157), rylord (FRONT 150, LEFT 150, RIGHT 197).
- **Checks:** 6 to 19 pullovers per side.
- **Fixed:** Francis's LEFT and RIGHT were **swapped** and were relabelled (150 frames each).
- **Accuracy:** **91.6%**, the best. The arms swinging back over the head is a movement no other exercise has.

> 📷 `WorkOutStuff_images/ex11_pullover.png`
>
> ![Dumbbell Pullover](WorkOutStuff_images/ex11_pullover.png)

### IDLE (not exercising)

- **How:** standing, walking, drinking and resting, **arms down**, with no lifting, stretching or exercise.
- **Recorded by:** all 4 people (val's FRONT twice, 300 frames).
- **Checks:** 0 arm raises and 0 squats in every IDLE recording.
- **Accuracy:** 81.9%. Mostly mistaken for the **Hammer Curl** (188 frames), since standing with dumbbells at the sides looks like the bottom of a curl.

> 📷 `WorkOutStuff_images/ex12_idle.png`
>
> ![IDLE](WorkOutStuff_images/ex12_idle.png)

---

## 6. Corrections log (data cleaning)

A backup was made before every change (`Gesture Engine\datasets\archive\`).

| Time | Exercise | Change | Reason |
|---|---|---|---|
| 16:28 | all | first attempt archived, recording restarted | IDLE contained arm raises (27.9%) |
| 17:2x | Overhead Press | 66 frames removed (francis FRONT) | standing still during a stopped attempt |
| 17:5x | Goblet Squat | 83 frames removed (james FRONT, francis FRONT) | standing still, 0 squats |
| 18:1x | Romanian Deadlift | francis redone | back tilted only 17°, not a deadlift |
| 19:0x | Incline Press | francis LEFT re-recorded | the first LEFT was his right side |
| 19:27 | Flat Bench Press | francis LEFT ↔ RIGHT relabelled | sides swapped |
| 19:3x | Flat Bench Press | james LEFT re-recorded | it was his right side, 2 presses |
| 19:45 | Pullover | francis LEFT ↔ RIGHT relabelled | sides swapped |
| 19:50 | Incline Press | rylord FRONT and RIGHT relabelled LEFT | the bench was never turned |

---

## 7. Accuracy over the day

Every training run is logged in `Gesture Engine\reports\accuracy_history.csv`. Highlights:

| Time | Exercises recorded | TOTAL | Note |
|---|---|---|---|
| 17:26 | 2 | 50.2% | first clean training (single frames) |
| 18:04 | 5 | 53.0% | Lunge added (74.2%) |
| 19:16 | 9 | 56.6% | Incline Press added |
| 19:46 | 11 | 51.0% | all 11 exercises, single frames |
| **19:52** | **11** | **72.3%** | **1.5-second movement added** |

The total stayed around 50% while exercises were added one frame at a time. Each new exercise brought new look-alikes. The jump came from judging the movement, not from more recordings.

> 📷 **IMAGE 4:** a line chart of the `total_%` column of `accuracy_history.csv` (in Excel: select the column → Insert → Line chart) → `WorkOutStuff_images/04_accuracy_over_time.png`
>
> ![Accuracy over time](WorkOutStuff_images/04_accuracy_over_time.png)

---

## 8. Limitations and recommendations

**Limitations**

1. **Only 2 people per exercise.** The model has seen few body types.
2. **The pressing exercises look alike** (Overhead, Incline and Flat Bench Press), especially from the front.
3. **The camera sees only the skeleton,** not the dumbbells or the bench, so the backrest angle and the grip are invisible to it.
4. **Incline Press FRONT and RIGHT were recorded by one person only.**
5. **Reps are not counted from some sides** (Kickback FRONT, Lunge FRONT), because the joint angle barely changes from there.

**Recommendations**

1. **Record 1 or 2 more people for every exercise.** This is the most effective way to raise the accuracy.
2. A second person for **Incline Press FRONT and RIGHT**.
3. Use the **same bench angle** for every person on the incline press.
4. Place the CCTV so members exercise **side-on to the camera** where possible. Most exercises score better from the side.

---

## 9. Where to attach the images

1. **Folder:** `C:\Users\THUNDEROBOT\OneDrive\Desktop\gym2\WorkOutStuff_images\` (already created, next to this file).
2. **Save each screenshot there with exactly the file name shown in this document.** The image then appears in place automatically when you open `WorkOutStuff.md` in VS Code (Ctrl + Shift + V for the preview).

| File name | What to capture |
|---|---|
| `01_accuracy_report.png` | `Gesture Engine\reports\accuracy_report.csv` opened in Excel |
| `02_recording_window.png` | the recording window during a recording (green text + skeleton) |
| `03_confusion_matrix.png` | `Gesture Engine\reports\confusion_matrix.csv` opened in Excel |
| `04_accuracy_over_time.png` | line chart of `total_%` from `accuracy_history.csv` |
| `ex01_lateral_raise.png` … `ex11_pullover.png`, `ex12_idle.png` | one photo or screenshot of each exercise being recorded |

How to take a screenshot on Windows: press **Windows + Shift + S**, drag over the area, then paste it into Paint (Ctrl + V) and save it as `.png` with the name above.

**Before taking image 1 and 3:** close Excel, then run this once so the report files show the final 72.3% numbers:

```powershell
cd "C:\Users\THUNDEROBOT\OneDrive\Desktop\gym2\Gesture Engine"
.\venv\Scripts\python.exe scripts\train_model.py --allow-small
```
