## Check on the CCTV camera later (at the gym)

Tick each box when it works. If something fails, write what you saw next to it and keep that day's engine log: `Gesture Engine\logs\engine-<date>.log`.

### 1. Before testing (gym laptop)

- [ ] "Commit and push" done, the backend on Railway updated and the website redeployed.
- [ ] New engine files copied to the gym laptop: everything in `Gesture Engine` except `.env`, `venv`, `data` and `logs`.
- [ ] The gym laptop's `Gesture Engine\.env` has `CAMERA_SOURCE=cctv_2` and `LIVENESS_REQUIRED=true`.
- [ ] Sleep: **Settings → System → Power & battery → Screen and sleep** → "When plugged in, put my device to sleep after" → **Never**.
- [ ] Lid: **Control Panel → Hardware and Sound → Power Options → Choose what closing the lid does** → Plugged in → **Do nothing** → **Save changes**.
- [ ] **Settings → Accounts → Sign-in options** → turn on "Use my sign-in info to automatically finish setting up after an update".
- [ ] Only the gym laptop runs the engine (close it on other laptops). With two running, the warning bar follows whichever one reported last.
- [ ] The engine is started with `start_engine.bat` (not from VS Code), and its window says `[POWER] Windows will not sleep while the engine runs`.
- [ ] The engine window does **not** show a `[CLOCK]` line. If it does: **Settings → Time & language → Date & time → Sync now**.

### 2. Attendance (entrance)

- [ ] Nobody opens the website. A member walks in. Afterwards, Reports → Attendance shows their check-in at the right time.
- [ ] Register a new member on Member Management. Within about 2 minutes the camera checks them in, without opening the Attendance Monitor.
- [ ] Blink check, walking in normally: the Attendance Monitor shows "COME CLOSER", then "BLINK", and the member is checked in after blinking.
- [ ] A printed photo of a member is never checked in. (A video on a phone still can be: known limit.)
- [ ] A member seen a few minutes before opening time is checked in once the gym opens.

### 3. Gesture (With Coach members)

- [ ] All 11 exercises: the camera names the right exercise and counts the reps. Watch Incline Dumbbell Press from the right side.
- [ ] Only With Coach members get their exercises counted.
- [ ] A finished task shows as verified on the website without anyone opening the Gesture Monitor.
- [ ] Two members, same exercise: member 1 steps out of view, member 2 steps into the same spot. Member 2 must **not** get member 1's name or reps. The engine window says "name dropped from body", and member 2 is named only after the camera sees their face.
- [ ] One member alone who steps out and comes back keeps their name and their count.

### 4. When something goes wrong

The warning bar on the website shows only during gym hours.

- [ ] Unplug the camera cable for 3 minutes: the website shows "Reolink CCTV not connected". Plug it back: the video and the check-ins come back by themselves, and the bar goes away within about 2 minutes.
- [ ] Close the engine window: within about 3 minutes the website shows "Camera engine offline". Start `start_engine.bat` again: the bar goes away.
- [ ] Cut only the internet (unplug the cable that brings the internet into the router; the camera and laptop stay on it). Check a member in and finish a workout, then plug it back: both appear on the website with the time they really happened.
- [ ] Restart the laptop with the internet cut: members are still recognized (the engine window says "Using the member list saved"), and the check-ins are sent once the internet is back.
- [ ] Restart the router: the engine finds the camera again even if its address changed (the engine window says "found at ... by its MAC").
- [ ] Leave the laptop alone for 1 hour, lid open: it does not sleep, members are still checked in, and the Attendance Monitor video is live, not black or frozen.
- [ ] Optional: give the camera a fixed address in the router (MAC `ec-71-db-b5-22-06`).


### If a check fails: which file to open

| What went wrong | Open this file |
|---|---|
| The laptop still goes to sleep | [keep_awake.py](<../Gesture Engine/keep_awake.py>). Quick fix: add `KEEP_SCREEN_ON=true` to the `.env` |
| Check-in times are wrong, or a `[CLOCK]` line shows | [gym_clock.py](<../Gesture Engine/gym_clock.py>) |
| No log file in `Gesture Engine\logs` | [engine_log.py](<../Gesture Engine/engine_log.py>) |
| A new member is not recognized after 2 minutes | [gesture_engine.py](<../Gesture Engine/gesture_engine.py>) (the part that loads members) |
| The blink check does not work | [liveness.py](<../Gesture Engine/liveness.py>) |
| A member who came before opening is not checked in | [attendance_queue.py](<../Gesture Engine/attendance_queue.py>) |
| An exercise is named wrong or reps are miscounted | Record more with `scripts/collect_data.py`, then retrain with `scripts/train_model.py` |
| Member 2 gets member 1's name or reps | [camera_tracking.py](<../Gesture Engine/camera_tracking.py>) |
| The warning bar does not show, or does not go away | [EngineStatusBanner.jsx](../frontend/src/components/ui/EngineStatusBanner.jsx) (website) and [AiBridgeController.php](../backend/app/Http/Controllers/AI/AiBridgeController.php) (server) |
| Check-ins made without internet never arrive | [attendance_queue.py](<../Gesture Engine/attendance_queue.py>) |
| Workouts made without internet never arrive | [workout_queue.py](<../Gesture Engine/workout_queue.py>) |
| Nobody is recognized after restarting without internet | [face_enrollment.py](<../Gesture Engine/face_enrollment.py>) |
| The camera is not found after the router restarts | [camera_finder.py](<../Gesture Engine/camera_finder.py>) |
| The video is black or frozen | [camera_watchdog.py](<../Gesture Engine/camera_watchdog.py>) (engine) and [useMonitorCamera.js](../frontend/src/hooks/useMonitorCamera.js) (website) |
