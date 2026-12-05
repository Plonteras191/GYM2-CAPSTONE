# To-Do List

*(Updated December 5, 2026. ✅ = done)*

## Do First

1. ✅ Save (commit) all the latest changes of the system in Git. *(Done Dec 5, on the branch `fix/frontend-polish-2026-12-05`.)*

## Frontend (the pages the owner uses)

1. Open every page and click every button to make sure nothing is broken: Login, Overview, Member Management, Packages, Transactions, Reports, Attendance Monitor, Gesture Monitor, Admin Profile and Notifications.
2. ✅ When a page crashes, show a "Something went wrong" message with a Reload button instead of a blank screen.
3. ✅ In Manual Check-in, show when a member's subscription has ended or is paused, and ask "Check in anyway?" before checking them in.
4. ✅ When registering a member, warn the owner if the phone number is already used by another member.
5. ✅ Turn off the webcam automatically when the owner leaves the page while taking a face photo.
6. ✅ When the login ends, tell the owner "Your login ended. Please log in again." instead of just going back to the login page.
7. ✅ Stop the camera error messages from filling the browser console when the Gesture Engine is turned off.
8. ✅ Remove leftover code that is no longer used (no visible change).

## Backend (the server and database)

1. Check that the price and loyalty discount are correct for every package: new subscription, early renewal, renewal after it ended, pause and resume, and upgrade.
2. Replace the demo admin email with the real email and set a real password. Set up the email so "Forgot password" works.
3. Make the login last 15 hours. Right now it lasts 12 hours, so if the owner logs in at 7:00 AM, they are logged out at 7:00 PM, two hours before the gym closes at 9:00 PM.
4. Wrong login attempts by other people must not lock out the real admin.
5. Ask for the current password before the admin email can be changed.
6. Back up the database automatically and keep a copy on another device.
7. Put a password on the database.
8. Stop the error log file from growing forever (start a new file each day).
9. **Decide:** if a member renewed many months ahead and then upgrades, are the extra paid days kept or lost? (Right now they are lost, following the no-refund rule.)

## Gesture Engine (the cameras)

1. Test the camera on all 11 exercises and check that it names the exercise and counts the reps correctly. If Incline Dumbbell Press is often missed from the right side, record more of it.
2. Keep check-ins saved while the server is off, even until the next day, instead of deleting them.
3. Give the CCTV camera a fixed address in the router so it stops disconnecting.

## Others

1. **Decide:** can the extra copy of the skills folder (39 MB) be deleted?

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
| Gesture 1 | Record with `scripts/collect_data.py`, retrain with `scripts/train_model.py` |
| Gesture 2 | [attendance_queue.py](<../Gesture Engine/attendance_queue.py>) `flush` drops check-ins not from today |
| Gesture 3 | Reolink MAC `ec-71-db-b5-22-06`; `CCTV_2_URL` |
| Others 1 | `.claude/skills` and `.agents/skills` |
| Old #31 | [MonitorCamera.jsx](../frontend/src/components/ui/MonitorCamera.jsx), [useMonitorCamera.js](../frontend/src/hooks/useMonitorCamera.js) |
| Old #40 | [SubscriptionsTable.jsx](../frontend/src/features/subscriptions/components/SubscriptionsTable.jsx), [MoreMenu.jsx](../frontend/src/components/ui/MoreMenu.jsx), [SubscriptionFormModal.jsx](../frontend/src/features/subscriptions/components/SubscriptionFormModal.jsx) |
