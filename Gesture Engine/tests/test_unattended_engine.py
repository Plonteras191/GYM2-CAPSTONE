"""The engine keeps working with nobody watching it (2026-12-10).

Laptop sleep, a laptop clock that is wrong, the internet dropping while a
workout is finished or while the engine starts, an engine running for days,
and messages lost when its window closes.
"""

import io
import os
import shutil
import sys
import tempfile
import time
import unittest
from datetime import datetime
from unittest import mock

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))

import requests  # noqa: E402

import engine_log  # noqa: E402
from engine_log import DailyLogFile, Tee  # noqa: E402
from face_enrollment import read_members_snapshot, save_members_snapshot  # noqa: E402
from gym_clock import ServerClock  # noqa: E402
from keep_awake import ES_CONTINUOUS, ES_DISPLAY_REQUIRED, ES_SYSTEM_REQUIRED, keep_awake  # noqa: E402
from workout_queue import PendingWorkouts  # noqa: E402
import gesture_engine as ge  # noqa: E402  (importing opens no camera and starts no thread)


class TempDirTest(unittest.TestCase):
    def setUp(self):
        self.dir = tempfile.mkdtemp()

    def tearDown(self):
        shutil.rmtree(self.dir, ignore_errors=True)


class KeepAwakeTests(unittest.TestCase):
    def test_asks_windows_to_stay_awake(self):
        calls = []
        self.assertTrue(keep_awake(env={}, set_state=lambda flags: calls.append(flags) or 1))
        self.assertEqual(calls, [ES_CONTINUOUS | ES_SYSTEM_REQUIRED])

    def test_screen_can_be_kept_on_too(self):
        calls = []
        keep_awake(env={'KEEP_SCREEN_ON': 'true'}, set_state=lambda flags: calls.append(flags) or 1)
        self.assertEqual(calls, [ES_CONTINUOUS | ES_SYSTEM_REQUIRED | ES_DISPLAY_REQUIRED])

    def test_can_be_turned_off(self):
        calls = []
        self.assertFalse(keep_awake(env={'KEEP_AWAKE': 'false'}, set_state=calls.append))
        self.assertEqual(calls, [])

    def test_refused_or_failing_request_is_not_fatal(self):
        self.assertFalse(keep_awake(env={}, set_state=lambda flags: 0))

        def broken(_flags):
            raise OSError('not on Windows')
        self.assertFalse(keep_awake(env={}, set_state=broken))


class ServerClockTests(unittest.TestCase):
    # 2026-12-10 15:39:00 UTC = 23:39:00 in the gym (UTC+8).
    SERVER = 'Thu, 10 Dec 2026 15:39:00 GMT'
    SERVER_EPOCH = 1796917140.0

    def test_gym_time_comes_from_the_server_not_the_laptop(self):
        laptop = self.SERVER_EPOCH + 300  # laptop clock 5 minutes fast
        clock = ServerClock(local_time=lambda: laptop)
        with mock.patch('builtins.print'):
            clock.learn(self.SERVER)
        self.assertEqual(clock.gym_now(), datetime(2026, 12, 10, 23, 39, 0))
        self.assertEqual(clock.gym_today(), '2026-12-10')

    def test_laptop_time_zone_does_not_matter(self):
        # Before any answer from the server: UTC from the laptop, plus 8 hours.
        clock = ServerClock(local_time=lambda: self.SERVER_EPOCH + 1800)
        self.assertEqual(clock.gym_now(), datetime(2026, 12, 11, 0, 9, 0))
        self.assertEqual(clock.gym_today(), '2026-12-11')

    def test_a_clock_far_off_is_reported_once(self):
        clock = ServerClock(local_time=lambda: self.SERVER_EPOCH - 600)
        with mock.patch('builtins.print') as printed:
            clock.learn(self.SERVER)
            clock.learn(self.SERVER)
        self.assertEqual(printed.call_count, 1)
        self.assertIn('10 min behind', printed.call_args[0][0])

    def test_a_close_clock_is_not_reported(self):
        clock = ServerClock(local_time=lambda: self.SERVER_EPOCH + 2)
        with mock.patch('builtins.print') as printed:
            self.assertEqual(clock.learn(self.SERVER), -2.0)
        printed.assert_not_called()

    def test_missing_or_broken_header_changes_nothing(self):
        clock = ServerClock(local_time=lambda: self.SERVER_EPOCH)
        for header in (None, '', 'not a date'):
            self.assertIsNone(clock.learn(header))
        self.assertEqual(clock.offset(), 0.0)


class PendingWorkoutTests(TempDirTest):
    def queue(self, day='2026-12-10'):
        self.day = day
        return PendingWorkouts(os.path.join(self.dir, 'workout_queue.jsonl'), today=lambda: self.day)

    def test_kept_once_per_member_and_exercise(self):
        queue = self.queue()
        queue.add(7, 'Juan', 'GOBLET SQUAT', 30)
        queue.add(7, 'Juan', 'GOBLET SQUAT', 31)
        queue.add(7, 'Juan', 'DUMBBELL LUNGE', 20)
        self.assertEqual([(e['exercise'], e['counted_reps']) for e in queue.due()],
                         [('GOBLET SQUAT', 31), ('DUMBBELL LUNGE', 20)])

    def test_survives_an_engine_restart(self):
        self.queue().add(7, 'Juan', 'GOBLET SQUAT', 30)
        self.assertEqual(len(self.queue().due()), 1)

    def test_removed_once_laravel_answers(self):
        queue = self.queue()
        queue.add(7, 'Juan', 'GOBLET SQUAT', 30)
        queue.remove('7', 'GOBLET SQUAT')
        self.assertEqual(queue.due(), [])
        self.assertFalse(os.path.exists(queue.path))

    def test_another_days_task_is_never_sent(self):
        queue = self.queue()
        queue.add(7, 'Juan', 'GOBLET SQUAT', 30)
        self.day = '2026-12-11'
        with mock.patch('builtins.print') as printed:
            self.assertEqual(queue.due(), [])
        self.assertIn('never saved', printed.call_args[0][0])
        self.assertEqual(len(queue), 0)


class MemberSnapshotTests(TempDirTest):
    def test_round_trip_keeps_only_what_the_engine_needs(self):
        path = os.path.join(self.dir, 'data', 'members_snapshot.json')
        members = [{'id': 1, 'name': 'Ana', 'image_file': 'a.jpg', 'workout_eligible': True,
                    'subscription_status': 'active', 'extra': 'not kept'}]
        save_members_snapshot(path, members, '2026-12-10 08:00')
        saved, saved_at = read_members_snapshot(path)
        self.assertEqual(saved_at, '2026-12-10 08:00')
        self.assertEqual(saved, [{'id': 1, 'name': 'Ana', 'image_file': 'a.jpg', 'workout_eligible': True,
                                  'subscription_status': 'active'}])

    def test_missing_or_broken_copy_is_ignored(self):
        path = os.path.join(self.dir, 'members_snapshot.json')
        self.assertEqual(read_members_snapshot(path), (None, None))
        with open(path, 'w', encoding='utf-8') as handle:
            handle.write('{broken')
        self.assertEqual(read_members_snapshot(path), (None, None))


class RepCountsPerTaskTests(unittest.TestCase):
    def test_counts_of_tasks_no_longer_assigned_are_dropped(self):
        counts = {(7, 'GOBLET SQUAT', 101): 20, (7, 'GOBLET SQUAT', 95): 12, (8, 'DUMBBELL LUNGE', 102): 5}
        targets = {'7': {'GOBLET SQUAT': {'id': 101}}}
        self.assertEqual(ge.prune_rep_counts(counts, targets), 2)
        self.assertEqual(counts, {(7, 'GOBLET SQUAT', 101): 20})


class FakeResponse:
    def __init__(self, status_code=200, body=None, headers=None):
        self.status_code = status_code
        self._body = body if body is not None else {'status': 'logged'}
        self.headers = headers or {}

    def json(self):
        return self._body

    def raise_for_status(self):
        if self.status_code >= 400:
            raise requests.HTTPError(f"HTTP {self.status_code}", response=self)


class WorkoutDeliveryTests(TempDirTest):
    def setUp(self):
        super().setUp()
        self.saved = (ge.pending_workouts, ge.workout_plans, ge.workout_plans_loaded)
        ge.pending_workouts = PendingWorkouts(os.path.join(self.dir, 'q.jsonl'), today=lambda: '2026-12-10')
        ge.workout_plans = {'7': {'GOBLET SQUAT'}}
        ge.workout_plans_loaded = True
        self.printed = mock.patch('builtins.print')
        self.printed.start()

    def tearDown(self):
        self.printed.stop()
        ge.pending_workouts, ge.workout_plans, ge.workout_plans_loaded = self.saved
        super().tearDown()

    def post(self, outcome):
        def fake_post(*_args, **_kwargs):
            if isinstance(outcome, Exception):
                raise outcome
            return outcome
        return mock.patch.object(ge.requests, 'post', side_effect=fake_post)

    def finish(self):
        return ge.log_workout_to_laravel(7, 'Juan', 'GOBLET SQUAT', 30, True)

    def test_finished_workout_is_kept_when_the_internet_is_down(self):
        with self.post(requests.ConnectionError('no internet')):
            self.assertFalse(self.finish())
        self.assertEqual(len(ge.pending_workouts), 1)

    def test_server_error_is_kept_too(self):
        with self.post(FakeResponse(502)):
            self.assertFalse(self.finish())
        self.assertEqual(len(ge.pending_workouts), 1)

    def test_a_refusal_is_not_sent_again(self):
        with self.post(FakeResponse(403, {'status': 'ineligible'})):
            self.assertTrue(self.finish())
        self.assertEqual(len(ge.pending_workouts), 0)

    def test_progress_is_never_queued(self):
        with self.post(requests.ConnectionError('no internet')):
            ge.log_workout_to_laravel(7, 'Juan', 'GOBLET SQUAT', 12, False)
        self.assertEqual(len(ge.pending_workouts), 0)

    def test_sent_again_once_the_internet_is_back(self):
        with self.post(requests.ConnectionError('no internet')):
            self.finish()
        with self.post(FakeResponse(200, {'status': 'logged'})) as post:
            ge.retry_pending_workouts()
        self.assertEqual(post.call_args.kwargs['json'],
                         {'member_id': 7, 'exercise': 'GOBLET SQUAT', 'counted_reps': 30})
        self.assertEqual(len(ge.pending_workouts), 0)
        self.assertNotIn('GOBLET SQUAT', ge.workout_plans['7'])

    def test_not_sent_before_todays_plans_are_known(self):
        with self.post(requests.ConnectionError('no internet')):
            self.finish()
        ge.workout_plans_loaded = False
        ge.workout_plans = {}
        with self.post(FakeResponse(200)) as post:
            ge.retry_pending_workouts()
        post.assert_not_called()
        self.assertEqual(len(ge.pending_workouts), 1)

    def test_dropped_when_verified_another_way_meanwhile(self):
        with self.post(requests.ConnectionError('no internet')):
            self.finish()
        ge.workout_plans = {'7': set()}  # e.g. the coach verified it
        with self.post(FakeResponse(200)) as post:
            ge.retry_pending_workouts()
        post.assert_not_called()
        self.assertEqual(len(ge.pending_workouts), 0)


class OfflineStartTests(TempDirTest):
    MEMBERS = [{'id': 1, 'name': 'Ana', 'image_file': 'a.jpg', 'workout_eligible': True,
                'subscription_status': 'active'}]

    def setUp(self):
        super().setUp()
        self.saved = (ge.MEMBERS_SNAPSHOT_PATH, ge.face_db, ge.member_subscriptions,
                      ge.loaded_faces_signature, ge.FACE_CACHE_PATH, ge.gallery_health)
        ge.MEMBERS_SNAPSHOT_PATH = os.path.join(self.dir, 'members_snapshot.json')
        ge.FACE_CACHE_PATH = os.path.join(self.dir, 'face_cache.pkl')
        ge.face_db = (ge.np.empty((0, 128)), [], [], [])
        ge.member_subscriptions = {}
        ge.loaded_faces_signature = None
        self.patches = [
            mock.patch('builtins.print'),
            mock.patch.object(ge, 'member_face_path', return_value=None),  # no photos needed here
            mock.patch.object(ge, 'prune_downloaded_faces'),
            mock.patch.object(ge, 'missing_face_models', return_value=[]),
        ]
        for patch in self.patches:
            patch.start()

    def tearDown(self):
        for patch in self.patches:
            patch.stop()
        (ge.MEMBERS_SNAPSHOT_PATH, ge.face_db, ge.member_subscriptions,
         ge.loaded_faces_signature, ge.FACE_CACHE_PATH, ge.gallery_health) = self.saved
        super().tearDown()

    def test_members_are_loaded_from_the_copy_when_laravel_cannot_be_reached(self):
        save_members_snapshot(ge.MEMBERS_SNAPSHOT_PATH, self.MEMBERS, '2026-12-10 08:00')
        with mock.patch.object(ge.requests, 'get', side_effect=requests.ConnectionError('no internet')):
            ge.load_registered_faces()
        self.assertEqual(ge.member_subscriptions, {1: 'active'})
        # Loaded again from Laravel as soon as it answers.
        self.assertIsNone(ge.loaded_faces_signature)

    def test_a_fresh_list_is_saved_for_next_time(self):
        with mock.patch.object(ge.requests, 'get', return_value=FakeResponse(200, self.MEMBERS)):
            ge.load_registered_faces()
        self.assertEqual(read_members_snapshot(ge.MEMBERS_SNAPSHOT_PATH)[0], self.MEMBERS)

    def test_faces_already_loaded_are_kept_while_laravel_is_down(self):
        save_members_snapshot(ge.MEMBERS_SNAPSHOT_PATH, self.MEMBERS, '2026-12-10 08:00')
        ge.face_db = (ge.np.zeros((1, 128)), [2], ['Ben'], [False])
        with mock.patch.object(ge.requests, 'get', side_effect=requests.ConnectionError('no internet')):
            ge.load_registered_faces()
        self.assertEqual(ge.face_db[1], [2])
        self.assertEqual(ge.member_subscriptions, {})


class HeartbeatTests(TempDirTest):
    def setUp(self):
        super().setUp()
        self.saved = (ge.pending_workouts, dict(ge.camera_status))
        ge.pending_workouts = PendingWorkouts(os.path.join(self.dir, 'q.jsonl'), today=lambda: '2026-12-10')
        ge.pending_workouts.add(7, 'Juan', 'GOBLET SQUAT', 30)

    def tearDown(self):
        ge.pending_workouts = self.saved[0]
        ge.camera_status.clear()
        ge.camera_status.update(self.saved[1])
        super().tearDown()

    def test_reports_the_camera_and_what_is_waiting(self):
        ge.camera_status.update({'connected': True, 'fps': 15.0})
        with mock.patch.object(ge.camera_heartbeat, 'is_live', return_value=True), \
                mock.patch.object(ge.attendance_sender, 'pending', return_value=2), \
                mock.patch.object(ge.requests, 'post', return_value=FakeResponse(200, {'status': 'ok'})) as post:
            self.assertTrue(ge.send_heartbeat())
        sent = post.call_args.kwargs['json']
        self.assertEqual((sent['camera_connected'], sent['fps'], sent['pending_check_ins'], sent['pending_workouts']),
                         (True, 15.0, 2, 1))
        self.assertTrue(post.call_args.args[0].endswith('/ai/heartbeat'))

    def test_a_frozen_camera_is_reported_as_not_connected(self):
        ge.camera_status.update({'connected': True, 'fps': 15.0})
        with mock.patch.object(ge.camera_heartbeat, 'is_live', return_value=False), \
                mock.patch.object(ge.requests, 'post', return_value=FakeResponse(200, {'status': 'ok'})) as post:
            ge.send_heartbeat()
        self.assertEqual((post.call_args.kwargs['json']['camera_connected'], post.call_args.kwargs['json']['fps']),
                         (False, 0.0))

    def test_no_internet_is_not_an_error(self):
        with mock.patch.object(ge.requests, 'post', side_effect=requests.ConnectionError('no internet')):
            self.assertFalse(ge.send_heartbeat())


class EngineLogTests(TempDirTest):
    def test_messages_are_kept_with_the_time(self):
        log = DailyLogFile(self.dir, now=lambda: time.strptime('2026-12-10 09:05:07', '%Y-%m-%d %H:%M:%S'))
        console = io.StringIO()
        tee = Tee(console, log)
        print('[CAMERA] No picture. Reconnecting...', file=tee)
        tee.write('part one, ')
        tee.write('part two\n')
        log.close()
        self.assertEqual(console.getvalue(), '[CAMERA] No picture. Reconnecting...\npart one, part two\n')
        with open(os.path.join(self.dir, 'engine-2026-12-10.log'), encoding='utf-8') as handle:
            self.assertEqual(handle.read(), '[09:05:07] [CAMERA] No picture. Reconnecting...\n'
                                            '[09:05:07] part one, part two\n')

    def test_one_file_per_day_and_old_files_deleted(self):
        for day in ('2026-11-20', '2026-12-01'):
            open(os.path.join(self.dir, f'engine-{day}.log'), 'w').close()
        clock = {'now': '2026-12-10 23:59:59'}
        log = DailyLogFile(self.dir, keep_days=14,
                           now=lambda: time.strptime(clock['now'], '%Y-%m-%d %H:%M:%S'))
        log.write('late\n')
        clock['now'] = '2026-12-11 00:00:01'
        log.write('early\n')
        log.close()
        self.assertEqual(sorted(os.listdir(self.dir)),
                         ['engine-2026-12-01.log', 'engine-2026-12-10.log', 'engine-2026-12-11.log'])

    def test_a_log_that_cannot_be_written_never_stops_the_engine(self):
        blocker = os.path.join(self.dir, 'not-a-folder')
        open(blocker, 'w').close()
        log = DailyLogFile(os.path.join(blocker, 'logs'))
        console = io.StringIO()
        with mock.patch.object(sys, '__stderr__', io.StringIO()):
            Tee(console, log).write('still shown\n')
        self.assertEqual(console.getvalue(), 'still shown\n')
        self.assertTrue(log.broken)

    def test_answered_web_requests_stay_out_of_the_file(self):
        log = DailyLogFile(self.dir, now=lambda: time.strptime('2026-12-10 09:05:07', '%Y-%m-%d %H:%M:%S'))
        console = io.StringIO()
        tee = Tee(console, log)
        tee.write('127.0.0.1 - - [10/Dec/2026 09:05:07] "GET /camera_status HTTP/1.1" 200 -\n')
        tee.write('127.0.0.1 - - [10/Dec/2026 09:05:08] "GET /security_feed?t=1 HTTP/1.1" 304 -\n')
        tee.write('127.0.0.1 - - [10/Dec/2026 09:05:09] "POST /switch_camera HTTP/1.1" 500 -\n')
        print('[ATTENDANCE] Ana checked in.', file=tee)
        log.close()
        self.assertEqual(console.getvalue().count('\n'), 4)  # the window still shows every line
        with open(os.path.join(self.dir, 'engine-2026-12-10.log'), encoding='utf-8') as handle:
            self.assertEqual(handle.read(),
                             '[09:05:07] 127.0.0.1 - - [10/Dec/2026 09:05:09] "POST /switch_camera HTTP/1.1" 500 -\n'
                             '[09:05:07] [ATTENDANCE] Ana checked in.\n')

    def test_a_full_day_stops_growing_and_the_next_day_starts_fresh(self):
        clock = {'now': '2026-12-10 09:00:00'}
        log = DailyLogFile(self.dir, max_bytes=100,  # 37 characters a line: full after 3 lines
                           now=lambda: time.strptime(clock['now'], '%Y-%m-%d %H:%M:%S'))
        for number in range(10):
            log.write(f'[CAMERA] message number {number}\n')
        clock['now'] = '2026-12-11 00:00:01'
        log.write('[CAMERA] a new day\n')
        log.close()
        with open(os.path.join(self.dir, 'engine-2026-12-10.log'), encoding='utf-8') as handle:
            day_one = handle.read().splitlines()
        self.assertEqual(day_one, ['[09:00:00] [CAMERA] message number 0',
                                   '[09:00:00] [CAMERA] message number 1',
                                   '[09:00:00] [CAMERA] message number 2',
                                   "[09:00:00] [LOG] Today's log file is full; the rest of today's messages "
                                   "are only in the engine window."])
        with open(os.path.join(self.dir, 'engine-2026-12-11.log'), encoding='utf-8') as handle:
            self.assertEqual(handle.read(), '[00:00:01] [CAMERA] a new day\n')

    def test_no_console_window_is_left_alone(self):
        with mock.patch.object(sys, 'stdout', None), mock.patch.object(sys, 'stderr', None):
            log = engine_log.install(self.dir)
            self.assertIsNone(sys.stdout)
            self.assertIsNone(sys.stderr)
        log.close()


if __name__ == '__main__':
    unittest.main()
