# 🤖 AI Vision & Gesture Engine Component

**Product Name:** Camera-Based Gym Management System with Facial Recognition Attendance and Gesture-Based Program Monitoring  
**Client:** Muscle Bros.ph Fitness Gym (Zone 2a Baluarte, Tagoloan, Misamis Oriental)  
**Component:** AI Vision & Gesture Processing Engine  

---

## 📌 Component Overview

The **AI Vision & Gesture Engine** is a dedicated Python 3.10+ microservice responsible for real-time computer vision processing, biometric touchless face recognition, and pose-based exercise repetition tracking. It communicates seamlessly with the **Laravel REST API** backend and streams real-time visual feeds to the **React SPA** frontend canvas interface.

---

## 📁 Organized Directory Structure

```
AI Vision & Gesture Engine/
├── config/
│   └── settings.py          # Centralized configuration (RTSP URLs, API endpoints, paths)
├── datasets/
│   ├── real_workout_dataset.csv    # Real people recorded with scripts/collect_data.py (once recorded)
│   └── archive/                    # Recordings of exercises no longer in the Training Plan
├── models/
│   ├── workout_model.pkl    # Trained Scikit-Learn workout classifier model binary
│   ├── pose_landmarker_lite.task # MediaPipe pose model (lighter; recommended on a laptop)
│   ├── pose_landmarker_full.task # MediaPipe pose model (more accurate for distant people)
│   └── *.onnx               # YuNet + SFace face models (scripts/download_face_models.py; git-ignored)
├── scripts/
│   ├── collect_data.py      # Real-time pose landmark recording script
│   ├── download_face_models.py # Downloads the YuNet and SFace face models (run once after install)
│   ├── eval_faces.py        # Measures face distances to calibrate the match thresholds
│   ├── test_cam.py          # Camera input & RTSP diagnostic tool
│   └── train_model.py       # Scikit-Learn model training pipeline
├── tests/                   # Automated tests (run: python -m unittest discover tests)
├── main.py                  # Standard application entry point wrapper
├── gesture_engine.py        # Core Flask streaming web service & vision inference engine
├── face_encoder_pool.py     # Helper processes that encode faces without stalling the video
├── face_matching.py         # Distance, margin and vote rules for naming a face
├── face_enrollment.py       # Loads the enrolled face photos and encodes faces (YuNet + SFace)
├── rep_counter.py           # Counts repetitions from joint angles
├── attendance_queue.py      # Saves check-ins to a file and retries when Laravel is down
├── requirements.txt         # Python package dependencies
└── README.md                # Component documentation & directory guide
```

---

## ⚙️ Quick Start & Execution Commands

### 1. Launch Main AI Microservice Engine
To start the primary Flask streaming service (listening on `http://127.0.0.1:5000`):
```bash
# Using standard main.py entry point:
python main.py

# Or directly running gesture_engine.py:
python gesture_engine.py
```

### 2. Record real people for the workout model
The model learns the 25 Training Plan exercises plus IDLE (standing, walking,
resting). Since 2026-12-14 the camera checks and verifies all 25
(`WORKOUT_CLASSES` in `pose_features.py`); the coach's Verify button is the
backup. An exercise put in `NEW_CLASSES` is still recorded and trained, but
the coach keeps verifying them until they are moved into
`WORKOUT_CLASSES` (and given their `gesture_class` in both `exercises.json`
files and in `WorkoutController::GESTURE_CLASSES`). Once trained, the camera
names them on the Gesture Monitor ("COACH VERIFY: ...") and they compete in
every answer (the stricter rule, 2026-12-13), so the camera never takes one
of them for an exercise it checks. Every label is
recorded from three sides (FRONT, LEFT, RIGHT: the side of the body the camera
sees) by at least 2 different people, from where the gym camera really is,
about 300 frames (~30 s) per side:
```bash
python scripts/collect_data.py "GOBLET SQUAT" --person john              # all three sides
python scripts/collect_data.py "GOBLET SQUAT" --person john --view left  # one side
python scripts/collect_data.py "GOBLET SQUAT" --person john --view left --redo
python scripts/collect_data.py IDLE --person ana --camera webcam
python scripts/collect_data.py NEW --person john   # the new exercises the camera does not check yet
```
Frames are processed exactly like the live engine, and only frames where the
needed joints are visible and the body shows the asked side (read from the
shoulders) are kept. Rows go to `datasets/real_workout_dataset.csv`.

### 3. Train Machine Learning Model
To train and output `models/workout_model.pkl`:
```bash
python scripts/train_model.py
```
It prints the frames and people per label and side, then the accuracy in %
per exercise for FRONT, LEFT, RIGHT and all views, on each person after
training on everyone else (an honest score for someone the model has never
seen). The table and confusion matrix are saved in `reports/`:
- `total_accuracy` (column H, OVERALL row): every trained label competes.
- `camera_%`: the same, on the frames of the exercises the camera marks done
  and IDLE only. Every trained exercise competes, as at the gym.
- `verified`: recordings the gym would identify and count, replaying the live
  rules (the recordings are shorter than a whole task).
- `AVERAGE PER EXERCISE` row: every exercise counted once.
- Frames where the person stood still during an exercise recording are left out
  of training (`still_frames`); they stay in the dataset and are still tested.
- A side only 1 person recorded gets no % of its own (`note` says so): it
  needs 2 people to be tested. An exercise the coach checks is trained once
  2 people have recorded it.

It also measures the joint angles of each side (`models/rep_limits.json`) for the
repetition counter. It will not save until every label and side has at least
200 frames from 2 people (`--allow-small` trains anyway). The model it
replaces is kept as `models/workout_model_previous.pkl`. Restart the engine
to load the new model.

### 4. Test Camera Stream
To verify camera connection and RTSP streaming latency:
```bash
python scripts/test_cam.py
```

### Camera sources

The Gesture and Security Monitors switch one live feed at a time among CCTV 1,
the laptop webcam, an optional phone camera, and up to two additional CCTV
streams. CCTV 1 uses `CCTV_URL` (kept for compatibility); CCTV 2 and 3 use
`CCTV_2_URL` and `CCTV_3_URL`. The webcam uses `WEBCAM_INDEX` (default `0`).

For the current Samsung A06 test on `FTTx_39DC_5G`, `PHONE_CAMERA_URL` defaults
to `rtsp://192.168.1.55:8554/live`, and the engine starts with the PHONE source
selected. Connect the laptop and phone to the same Wi-Fi, start the IP Camera
app's RTSP server, and confirm the address in VLC. The address may change when
the phone joins a different network; override `PHONE_CAMERA_URL` with the
address shown by the app. For the hotspot demo, connect the laptop to the A06
hotspot and use the RTSP address the app shows on that network.

To override the phone URL or configure additional CCTV feeds, set these values
in PowerShell before launching the engine:

```powershell
$env:PHONE_CAMERA_URL = 'rtsp://<phone-ip>:<port>/<stream-path>'
$env:CCTV_2_URL = 'rtsp://<camera-2-ip>:<port>/<stream-path>'
$env:CCTV_3_URL = 'rtsp://<camera-3-ip>:<port>/<stream-path>'
python main.py
```

For a standalone Reolink P330, enable RTSP through the Reolink mobile app (the
web or desktop interface may not expose this setting). The RTSP port shown in
the app is 554. Reolink's documented stream paths are `Preview_01_main` for the
main stream and `Preview_01_sub` for the sub-stream. Confirm these if using an
NVR or Home Hub, where channel numbering may differ.
Use the main stream to evaluate detail, keeping in mind that decoding a 4K stream
can reduce capture FPS on the engine PC. To test the P330 as CCTV 2 and select it
at startup:

```powershell
$p330Ip = Read-Host 'P330 IP address'
$cameraUser = Read-Host 'P330 username'
$securePassword = Read-Host 'P330 password' -AsSecureString
$plainPassword = [System.Net.NetworkCredential]::new('', $securePassword).Password
$encodedUser = [uri]::EscapeDataString($cameraUser)
$encodedPassword = [uri]::EscapeDataString($plainPassword)
$env:CCTV_2_URL = "rtsp://${encodedUser}:${encodedPassword}@${p330Ip}:554/Preview_01_main"
$env:CAMERA_SOURCE = 'cctv_2'
Remove-Variable securePassword, plainPassword, encodedPassword, cameraUser, encodedUser
python scripts/test_cam.py
# After pressing q to close the test window:
python main.py
```

The test script shows received frames without printing the stream URL. Set the
same variables before `python main.py` to use the P330 in the Gesture and
Security Monitors. If a username or password contains URL-reserved characters,
URL-encode them. Do not commit or share the RTSP URL; it contains the camera
credentials.

Set `CCTV_URL` as well if CCTV 1 does not use the existing default. Keep stream
credentials in environment variables rather than source code. CCTV 2 is listed
in both monitors even before it is configured; selecting it without `CCTV_2_URL`
will show a configuration error. Other optional sources appear only when their
URL is configured. If a configured source is unreachable, its feed reports a
connection problem; the engine does not silently switch to another camera.
Wired Ethernet/PoE cameras connected through
a router or network switch are generally more reliable than Wi-Fi for fixed
gym CCTV, while the phone hotspot is suitable as a temporary demo network.

---

## 🛠️ Key Technologies
* **Python 3.10+**: Core execution language.
* **OpenCV (`opencv-python`)**: Video stream ingestion and frame drawing.
* **OpenCV YuNet + SFace**: face landmarks and 128-d face encodings for recognition (~30 ms per face on a laptop CPU). Download the models once with `python scripts/download_face_models.py`.
* **MediaPipe Pose**: 33 3D body landmark joint tracking.
* **Scikit-Learn**: Random Forest exercise classifier (`workout_model.pkl`).
* **Repetition counter**: joint-angle state machine for the 11 Training Plan exercises (`rep_counter.py`).
* **Flask & Flask-CORS**: Lightweight streaming server & API bridge.

## Gesture Monitoring: one person at a time

Attendance is the main feature; gesture (workout) monitoring is a
single-person module, because the engine runs on a CPU-only laptop and
attendance needs most of it.

* **One member is checked at a time** (`monitoring.FocusLock`). The pose model
  looks for up to `GESTURE_MAX_PEOPLE` bodies (default 3) so it can tell which
  one is the member. Exercises are checked only for the first recognized
  With Coach member in view who has a plan today (one with an exercise the
  camera marks done first, then the closest to the camera). Other such
  members in view get a grey "name - one person at a time" tag. The turn passes on once the checked member has been out of view
  for `GESTURE_FOCUS_RELEASE_SECONDS` (default 3). Repetition counts are kept
  per member, so a member who waited resumes from their count.
* **Movement, not one still frame** (`pose_features.model_input`). The model
  judges each frame together with how the main joints moved in the 1.5 s
  before it (range, back-and-forth and direction of each joint), in training
  and live alike. One frame of a lateral raise with the arms down looks like
  standing; the movement around it tells them apart. On the gym's recordings
  (11 exercises, 4 people) this raised the accuracy on unseen people from
  51.0% to 72.3% (2026-12-02). A model trained before this still works: the
  engine gives it single frames.
* **Body position check** (`pose_features.posture_fits`). An exercise only
  counts when the body position fits:
  the standing exercises need the torso upright with the hips well above the
  feet. Bench and bent-over exercises have no position rule.
  Otherwise the feed shows "GET INTO POSITION FOR ...".
* **Off switch.** `GESTURE_ENABLED=false` skips skeleton detection entirely
  (attendance only); the Gesture Monitor says it is turned off.
* **Lighter on a laptop.** `POSE_MODEL=lite` uses about half the CPU of `full`.

The Gesture Monitor associates each pose with the nearest tracked face, draws
the face box and full-body pose box together, and displays the person's name,
detected exercise, and today's assigned exercise directly above that person rather than
in a shared floating HUD. The engine uses the recognized member's workout plan
for today to rank only that member's assigned gesture classes, while retaining
the model's original (un-normalized) class probabilities so the plan cannot
force a low-confidence match. As soon as a recognized member's assigned exercise
is identified (the main reading of the last seven predictions and the latest
one), its repetitions are counted; it is submitted for automatic verification
when the planned sets and repetitions are reached. A task without sets and
repetitions needs five of the last seven predictions. Assigned plans are refreshed from the Laravel API every
15 seconds. A successful confirmation updates the assigned workout log, which
is then available in that member's workout history and coach plan. If a member
has multiple
pending tasks with the same gesture class, the engine displays a coach-verification
warning instead of asking the API to complete an ambiguous task.

Results depend on laptop performance, camera resolution, lighting, distance,
whether the member's full body is visible, and how much real recording the
model was trained on. Test with the actual demo camera and laptop before
presenting.

The pose models are published at:
`https://storage.googleapis.com/mediapipe-models/pose_landmarker/pose_landmarker_lite/float16/1/pose_landmarker_lite.task`
(and `.../pose_landmarker_full/float16/1/pose_landmarker_full.task`).

Each newly captured camera frame is processed at most once by face and pose
inference workers; if inference falls behind, workers use the latest frame
instead of repeatedly analyzing a stale frame. A recognized member's identity
is retained on the same tracked pose for up to 1.5 seconds while the face is
temporarily turned away or occluded. Keep the exerciser's face and full body
visible to the camera between repetitions; identity retention is brief and
does not replace a clear face match. Gesture Monitor reports the camera's
measured capture FPS rather than a simulated latency value.

## Face recognition rules (current)

A face is named only when all of these hold: its distance to an enrolled photo is at most `FACE_MATCH_THRESHOLD` (0.55; `FACE_FAR_THRESHOLD` 0.50 for a small, far face), at least 2 of the member's enrolled views match (`FACE_MIN_AGREEING_VIEWS`), the best member leads the second best by `FACE_MATCH_MARGIN` (0.08), and `FACE_VOTES_REQUIRED` (3) recent checks agree. A face already named keeps the name within the looser `FACE_KEEP_THRESHOLD` (0.62), so a turned head does not drop it. Since 2026-12-13 (a person who is not enrolled was given a member's name): keeping the name also needs 2 agreeing views, and a face found where a member's face was just lost needs the full match again before it gets the name (before, one view within 0.62 was enough for both). Tested with photos of 4 people who are not enrolled: they would have kept a member's name in 3 of 16 samples before, 1 of 16 now; members kept their own name in 12 of 12 either way. Faces smaller than `FACE_MIN_SIZE` (40 px) are not recognized. Encoding runs in `FACE_ENCODER_PROCESSES` helper processes (default 2) so the live video keeps moving. If Laravel cannot be reached, a check-in is saved to a queue file and retried. An unrecognized face is shown as Unknown, and the admin can check the member in by hand from the Attendance Monitor. Settings are in `.env` (see `.env.example`).

## Who is tracked and how repetitions are counted

* **Eligibility.** The Gesture Monitor tracks only members with an active With Coach subscription and a plan today with an exercise the camera checks or names. Since 2026-12-13 a recognized member without that (no coach membership, or no plan today) gets nothing on the Gesture Monitor: no skeleton, no box, no tag, and never the one-person turn. A body not recognized yet still shows "Identifying...". Laravel sends the eligible members with today's plans.
* **Stricter rule (2026-12-13).** Every exercise the model has learned competes in every answer, the coach's ones too; only planned exercises the body cannot be doing right now are taken out. On the recordings: wrong exercises marked done fell from 6 to 1 of 1,831 test replays, right ones from 54 to 43 of 101.
* **The camera names what it sees.** A coach's exercise in today's plan that the model has learned is shown as "COACH VERIFY: name (85%)"; the coach still presses Verify. An exercise done steadily that is not in today's plan is shown as "LOOKS LIKE name - NOT IN TODAY'S PLAN" (5 of 7 readings at 70%).
* **Rest between sets.** After every finished set the member must rest `SET_REST_SECONDS` (default 5; 0 = off) without a repetition before the next one counts. A repetition done during the rest does not count and the rest starts over, so a 9th repetition of an 8-repetition set never becomes the next set's first. The rest also holds before the next exercise, and while the member steps out of view. The monitor shows "SET 1 OF 3 DONE - REST 4 s" and "REST FIRST - THAT REP DID NOT COUNT".
* **Exercises that hardly move the body (2026-12-14).** The Standing Calf Raise and the Shrug stay under `MOTION_MIN`, so they were always shown as "NOT MOVING". They now have their own lower limits (`SMALL_MOVEMENT_EXERCISES` in `pose_features.py`). They bend no joint, so their repetitions are counted by how far the body (or the shoulders) rises (`LIFT_RULES` in `rep_counter.py`).
* **Every exercise is verified by the camera (2026-12-14).** A task is marked done once the exercise is identified and all its repetitions are counted. A task the camera misses stays pending and the coach can press Verify. Since 2026-12-15 that includes a Hammer Curl and a Biceps Curl planned the same day. They differ only in the grip, which body points cannot show, so repetitions of one can be counted for the other.
* **Counting starts at once (2026-12-14).** No percentage is needed any more (it was 70%, and 45% for a reading to be used at all): repetitions count as soon as the recognized member's planned exercise is the model's strongest answer (the main reading and the latest one). Recordings replayed through the engine loop, on people the model had not seen (10 repetitions, only that exercise planned): repetitions counted in 251 of 285, the task verified in 221; while resting, 2 of 300 replays counted a few repetitions and none was verified. The cost: more look-alikes are accepted (another exercise verified as the planned one 31 times, 10 of them a Biceps and a Hammer Curl mixed up; it was 12 with the 45% limit). `NOT_IN_PLAN_CONFIDENCE` (0.70) is only for the "NOT IN TODAY'S PLAN" message.
* **Counted exercises.** For the exercises listed in `REP_EXERCISES` (default: all of them) the engine counts repetitions from the joint angle (elbow, shoulder, hip or knee) with smoothing and a down/up state change. The angle limits of each camera side come from the recordings (`models/rep_limits.json`); a side from which the joint hardly seems to move is recognized but not counted, and the coach is told (Training Plan and Gesture Monitor). The count is kept per member, so it continues if the pose track changes.
* **Any order.** Every pending task of today is checked at the same time (`exercise_session.py`); the member may do them in any order or skip one. The moving joint decides which are possible (a curl bends the elbow, a lunge the knee), then the model must confirm one before it counts. Counts are kept per exercise.
* **Progress and completion.** While counting, the engine sends `completed = false` with `counted_reps` every few seconds; Laravel keeps the highest value. When the target (sets × reps from the training plan) is reached it sends the final verification (`verified_by = ai`). Exercises that are not counted are verified when recognized, as described above.
* **Pose model.** `POSE_MODEL=lite` (recommended in `.env.example`) is lighter on the CPU; `full` is more accurate for distant people and is the default when unset.
* **Not a posture checker.** The system counts movement; it does not judge form or safety.
