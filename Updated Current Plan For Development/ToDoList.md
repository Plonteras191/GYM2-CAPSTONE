## Backend (the server and database)

1. Check that the price and loyalty discount are correct for every package: new subscription, early renewal, renewal after it ended, pause and resume, and upgrade.
2. Replace the demo admin email with the real email and set a real password. Set up the email so "Forgot password" works.
3. Make the login last 15 hours. Right now it lasts 12 hours, so if the owner logs in at 7:00 AM, they are logged out at 7:00 PM, two hours before the gym closes at 9:00 PM.
4. Wrong login attempts by other people must not lock out the real admin.
5. Ask for the current password before the admin email can be changed.
6. Back up the database automatically and keep a copy on another device.
7. Put a password on the database.
8. Stop the error log file from growing forever (start a new file each day).
9. **Decide:** if a member renewed many months ahead and then upgrades, are the extra paid days kept or lost? (Right now they are lost, following the no-refund rule.) Tested Dec 6: a member who paid ₱3,540 for 3 months and then upgraded lost about 2 months and paid ₱0 more.
10. **Decide:** should an upgrade count the days already used? Right now an upgrade always gives a fresh 30 days. On the last day of a ₱1,200 Monthly plan, upgrading to the ₱2,500 plan costs only ₱1,300, so the member gets about 60 days for ₱2,500.
11. Deleting a renewal that was a mistake deletes the whole subscription and voids the first payment too. Only the renewal should be undone. (Same for an upgrade.)
12. Two sales saved at the same moment can get the same transaction number, and the second one fails with an error.
13. Old logins are never cleaned out of the database on Railway, because the daily jobs do not run there.
14. The Member Management page checks for inactive members every time it opens, instead of once a day like the other pages. This makes it slower.
15. The "Forgot password" page tells anyone whether an email is the admin's email.
16. Remove a leftover line of code that never runs (no visible change).

## Gesture Engine (the cameras)

1. Test the camera on all 11 exercises and check that it names the exercise and counts the reps correctly. If Incline Dumbbell Press is often missed from the right side, record more of it.
2. Keep check-ins saved while the server is off, even until the next day, instead of deleting them.
3. Give the CCTV camera a fixed address in the router so it stops disconnecting.
4. A member seen by the camera a few minutes before the gym opens is not checked in, and the camera does not try again later. If they are not seen again, they have no attendance that day.
5. **Decide:** turn on the blink check, or write it in the paper as a limitation? Right now a photo of a member on a phone can check them in.

## Others

1. **Decide:** can the extra copy of the skills folder (39 MB) be deleted?
2. The gym hours are written in two places (the server settings and the pages). Keep them in one place, so changing the hours cannot make them disagree.
3. Update the README: it says the gym is open 9:00 AM to 9:30 PM (it is 7:00 AM to 9:00 PM) and that the camera is a Hikvision (it is a Reolink).

## Needs Your Answer

These were on the old list, but their details were lost. Write what they were, or remove them.

1. Old #27: something about members 1, 2 and 6.
2. Old #31: something about the monitor camera.
3. Old #40: something about the Subscriptions table, its "More" menu and the subscription form.


### For the programmer: where to fix each item

| Item | File or setting |
|---|---|
| Frontend 2 | No error boundary in `frontend/src` yet |
| Frontend 3 | [ManualCheckInModal.jsx](../frontend/src/components/ui/ManualCheckInModal.jsx); the backend already knows the status (`AttendanceService::subscriptionOn`) |
| Frontend 4 | [MemberFormModal.jsx](../frontend/src/features/members/components/MemberFormModal.jsx), next to the name check (around line 305) |
| Frontend 5 | [MemberFormModal.jsx](../frontend/src/features/members/components/MemberFormModal.jsx): `stopCamera` is not called when the page closes |
| Frontend 6 | [api.js](../frontend/src/api.js): a 401 goes to `/login` with no message |
| Frontend 7 | [useMonitorCamera.js](../frontend/src/hooks/useMonitorCamera.js) line 132 |
| Frontend 8 | Unused `recentColors` and `onClose` props in Subscriptions.jsx, Dashboard.jsx, MemberAttendanceCalendar.jsx, SubscriptionsCalendarView.jsx |
| Backend 1 | `getLoyaltyPrice` in [pricing.js](../frontend/src/features/subscriptions/pricing.js) and `MembershipController.php` |
| Backend 2 | Admin Profile page; `MAIL_PASSWORD` in `backend/.env`; or `php artisan admin:password` |
| Backend 3 | `SANCTUM_TOKEN_EXPIRATION=720` → `900` in `backend/.env` (and in Railway) |
| Backend 4 | [api.php](../backend/routes/api.php) `throttle:10,1` is per IP, and everyone comes in as 127.0.0.1 |
| Backend 5 | [AdminProfileController.php](../backend/app/Http/Controllers/Auth/AdminProfileController.php) `update` |
| Backend 6 | Only copy: `Documents\gym2_backup_20261202` |
| Backend 7 | XAMPP MySQL user `root`; then `DB_PASSWORD` in `backend/.env` |
| Backend 8 | `LOG_STACK=single` → `daily` in `backend/.env` |
| Backend 9 | `MembershipController.php` `update`, the upgrade part (`$paid`) |
| Backend 10 | Same place: `start_date` is reset to today and `end_date` to today + `duration_days` (lines 281-286); the days used are not counted |
| Backend 11 | `MembershipController.php` `destroy` (lines 740-768): early renewals and upgrades do not save a `MembershipPeriod`, so there is nothing to go back to |
| Backend 12 | `Transaction::latest('id')` + 1 in [TransactionController.php](../backend/app/Http/Controllers/Member/TransactionController.php) line 139 and `MembershipController.php` lines 158, 303, 462 |
| Backend 13 | [railway/start.sh](../backend/railway/start.sh) starts only the web server; `sanctum:prune-expired` in [console.php](../backend/routes/console.php) needs `schedule:work` or a Railway cron |
| Backend 14 | [MemberController.php](../backend/app/Http/Controllers/Member/MemberController.php) line 24: use `demoteOncePerDay()` |
| Backend 15 | [AuthController.php](../backend/app/Http/Controllers/Auth/AuthController.php) line 63: answer the same whether or not the email matches |
| Backend 16 | `MembershipController.php` line 785: the second `return` |
| Gesture 4 | [gesture_engine.py](<../Gesture Engine/gesture_engine.py>) line 790 sets `attendance_pending` once per face; an `outside_hours` answer is not retried |
| Gesture 5 | `LIVENESS_REQUIRED=true` in `Gesture Engine/.env` (see [liveness.py](<../Gesture Engine/liveness.py>)) |
| Others 2 | `GYM_OPEN_TIME` / `GYM_CLOSE_TIME` in `backend/.env` and [gymHours.js](../frontend/src/utils/gymHours.js) |
| Others 3 | [README.md](../README.md) lines 42 and 52 |
| Gesture 1 | Record with `scripts/collect_data.py`, retrain with `scripts/train_model.py` |
| Gesture 2 | [attendance_queue.py](<../Gesture Engine/attendance_queue.py>) `flush` drops check-ins not from today |
| Gesture 3 | Reolink MAC `ec-71-db-b5-22-06`; `CCTV_2_URL` |
| Others 1 | `.claude/skills` and `.agents/skills` |
| Old #31 | [MonitorCamera.jsx](../frontend/src/components/ui/MonitorCamera.jsx), [useMonitorCamera.js](../frontend/src/hooks/useMonitorCamera.js) |
| Old #40 | [SubscriptionsTable.jsx](../frontend/src/features/subscriptions/components/SubscriptionsTable.jsx), [MoreMenu.jsx](../frontend/src/components/ui/MoreMenu.jsx), [SubscriptionFormModal.jsx](../frontend/src/features/subscriptions/components/SubscriptionFormModal.jsx) |


