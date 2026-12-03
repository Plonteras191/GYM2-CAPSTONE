1. Login
2. Overview
3. Member Registration/Management
4. Packages
5. Transactions
6. Reports
7. Attendance Monitor
8. Gesture Monitor
9. Admin profile
10. Notification


1. Commit the system
2. Issue about the subscription loyalty cost and all subscription type and plans. Leave nothing behind
3. Add real email and password ccurently at demo email
4. 


- [ ] **30. Decide:** can the second copy of the 39 MB folder be deleted? Claude uses one. Other AI tools may use the other.



- [ ] **42. Decide: an upgrade after several early renewals.**
  - Now: everything paid on the subscription counts toward the upgrade. If a member renewed far ahead (for example ₱600 × 5 = ₱3,000) and then upgrades to With Coach (₱2,500), the upgrade costs ₱0, but the extra money and days are lost (no refund).
  - Choose: (a) keep it, it follows the no-refund rule, or (b) keep the extra days after the new package ends.

- [ ] **43. Decide: a way to delete a recorded exercise.** Recordings for the camera are saved in `real_workout_dataset.csv`. Today they can only be removed by editing that file. I can add a delete option to the recording tool, for example to remove all "GOBLET SQUAT" rows.









## 🟡 Front desk

- [ ] **35. Manual check-in does not warn when the subscription has ended.**
  - Now: the list shows names only. A member whose subscription ended or is paused is checked in like everyone else, so staff may let them in without asking them to pay.
  - Should be: the list shows "Ended Nov 30" or "Paused" beside the name, and asks "Check in anyway?" for those members.
- [ ] **36. The same person can be registered twice.**
  - Now: only the email must be different. The same name and phone with another email makes a second profile. Both have the same face, so the camera may mark the wrong one.
  - Should be: warn when the name or phone number is already used, and show that member.

## 🟡 Crashes and security

- [ ] **17. One page error can make the whole system blank.**
  - Should be: show "Something went wrong" with a Reload button.
- [ ] **18. Anyone can lock the admin out.**
  - Now: about 10 wrong logins in a minute also block the real admin.
  - Should be: wrong logins by others do not block the admin.
- [ ] **19. The admin email can be changed without the password.**
  - Should be: ask for the current password first.
- [ ] **20. The webcam can stay on** if staff leave the page during face capture. *(not tried yet)*
  - Should be: it turns off.
- [ ] **21. The database has no password.** It only accepts this computer, so the risk is lower.

## ⚪ Daily use

- [ ] **37. The login ends 30 minutes before closing.**
  - Now: a login lasts 12 hours, and the gym is open 12½ hours (9:00 AM to 9:30 PM). If staff log in at opening, they are sent to the login page at 9:00 PM. A form they were filling in is lost, and no message says why.
  - Should be: a login lasts 14 hours, and the login page says "Your login ended. Please log in again."

- [ ] **22. There is no automatic backup of the database.** The only copy is the one made on December 2, 2026, and it is on the same computer.
- [ ] **23. Check-ins waiting overnight are lost.** This happens if the backend is off until closing time.
- [ ] **24. The error log keeps growing.** It is 11 MB now and has no limit.

---

# Technical details (for whoever fixes it)

| No. | Where |
|---|---|
| 17 | No error boundary in the frontend. One way to see it: a broken `recent_colors` in the browser storage (useSubscriptions.js, line 75) |
| 18 | [api.php](../backend/routes/api.php) line 23: the limit is per IP, and everyone comes through the frontend as 127.0.0.1 |
| 19 | [AdminProfileController.php](../backend/app/Http/Controllers/Auth/AdminProfileController.php) `update` |
| 20 | [MemberFormModal.jsx](../frontend/src/features/members/components/MemberFormModal.jsx): the camera is not stopped when the page closes |
| 21 | XAMPP MySQL: `root` has no password |
| 22 | The manual copy is in `Documents\gym2_backup_20261202` |
| 23 | [attendance_queue.py](<../Gesture Engine/attendance_queue.py>) `flush` |
| 24 | `LOG_STACK=single` in `backend/.env` (use `daily`) |
| 27 | Members 1, 2 and 6 |
| 28 | `MAIL_PASSWORD` in `backend/.env`. Without it: `php artisan admin:password` |
| 30 | `.claude/skills` and `.agents/skills` |
| 31 | [MonitorCamera.jsx](../frontend/src/components/ui/MonitorCamera.jsx) and [useMonitorCamera.js](../frontend/src/hooks/useMonitorCamera.js) |
| 35 | [ManualCheckInModal.jsx](../frontend/src/components/ui/ManualCheckInModal.jsx); `AttendanceService::subscriptionOn` already knows the status |
| 36 | [MemberController.php](../backend/app/Http/Controllers/Member/MemberController.php) `store`: only `email` is unique |
| 37 | `SANCTUM_TOKEN_EXPIRATION=720` in `backend/.env`; [api.js](../frontend/src/api.js) sends a 401 to `/login` with no message |
| 39 | `getLoyaltyPrice` in [pricing.js](../frontend/src/features/subscriptions/pricing.js); [RenewSubscriptionModal.jsx](../frontend/src/features/subscriptions/components/RenewSubscriptionModal.jsx) line 53 gives no discount while running |
| 40 | [SubscriptionsTable.jsx](../frontend/src/features/subscriptions/components/SubscriptionsTable.jsx), [MoreMenu.jsx](../frontend/src/components/ui/MoreMenu.jsx), [SubscriptionFormModal.jsx](../frontend/src/features/subscriptions/components/SubscriptionFormModal.jsx) |
| 42 | MembershipController.php `update`, the upgrade part (`$paid`) |
| 43 | [collect_data.py](<../Gesture Engine/scripts/collect_data.py>) and `Gesture Engine/datasets/real_workout_dataset.csv`. Retrain with `scripts/train_model.py` after deleting |
