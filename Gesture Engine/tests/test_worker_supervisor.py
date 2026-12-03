"""A worker that hits an error is started again, and the status says so."""

import os
import sys
import unittest

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))

import worker_supervisor as ws  # noqa: E402


class SuperviseTest(unittest.TestCase):
    def setUp(self):
        ws.worker_health.clear()

    def test_a_worker_that_crashes_is_started_again(self):
        runs = []

        def worker():
            runs.append(1)
            if len(runs) < 3:
                raise RuntimeError('camera read failed')
            # the third run ends normally (a real worker never does)

        waits = []
        ws.supervise('camera', worker, sleep=waits.append, restart_delay=2)

        self.assertEqual(len(runs), 3)
        self.assertEqual(waits, [2, 2])
        health = ws.health_snapshot()['camera']
        self.assertEqual(health['restarts'], 2)
        self.assertFalse(health['running'])
        self.assertIn('camera read failed', health['last_error'])

    def test_the_crash_hook_runs_so_the_status_is_true(self):
        status = {'connected': True}

        def worker():
            raise ValueError('bad frame')

        ws.supervise('video', worker, on_crash=lambda _e: status.update(connected=False),
                     max_restarts=0, sleep=lambda _s: None)

        self.assertFalse(status['connected'])

    def test_a_failing_crash_hook_does_not_stop_the_restarts(self):
        runs = []

        def worker():
            runs.append(1)
            raise ValueError('again')

        def bad_hook(_error):
            raise RuntimeError('hook failed')

        ws.supervise('plans', worker, on_crash=bad_hook, max_restarts=2, sleep=lambda _s: None)

        self.assertEqual(len(runs), 3)

    def test_start_supervised_runs_in_a_daemon_thread(self):
        done = []
        thread = ws.start_supervised('attendance', lambda: done.append(True))
        thread.join(timeout=2)

        self.assertTrue(thread.daemon)
        self.assertEqual(done, [True])


if __name__ == '__main__':
    unittest.main()
