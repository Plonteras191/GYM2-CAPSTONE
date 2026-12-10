import os
import sys
import unittest

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))

from camera_watchdog import CameraHeartbeat


class FakeClock:
    def __init__(self):
        self.now = 1000.0

    def __call__(self):
        return self.now


class CameraHeartbeatTest(unittest.TestCase):
    def setUp(self):
        self.clock = FakeClock()
        self.beat = CameraHeartbeat(clock=self.clock)

    def test_not_live_before_the_first_picture(self):
        self.assertFalse(self.beat.is_live())
        self.assertFalse(self.beat.stalled())

    def test_live_while_pictures_arrive(self):
        self.beat.frame()
        self.clock.now += 2
        self.assertTrue(self.beat.is_live())
        self.assertFalse(self.beat.stalled())

    def test_pictures_stopping_counts_as_stalled(self):
        # The laptop slept: the connection is dead but nothing says so.
        self.beat.frame()
        self.clock.now += 9
        self.assertFalse(self.beat.is_live())
        self.assertTrue(self.beat.stalled())

    def test_reopening_clears_the_stall(self):
        self.beat.frame()
        self.clock.now += 9
        self.beat.reset()
        self.assertFalse(self.beat.stalled())

    def test_a_loop_that_keeps_going_is_not_hung(self):
        for _ in range(20):
            self.clock.now += 10
            self.beat.loop()
        self.assertFalse(self.beat.hung())

    def test_a_loop_stuck_inside_opencv_is_hung(self):
        self.beat.frame()
        self.clock.now += 91
        self.assertTrue(self.beat.hung())


if __name__ == '__main__':
    unittest.main()
