"""Notices when the camera stops sending pictures and gets it going again.

Found on 2026-12-10: after the laptop slept, the CCTV connection was dead but
OpenCV kept waiting for the next picture forever. The status still said
"connected", the monitors showed a frozen or black picture, and nobody was
checked in until the engine was restarted by hand.

CameraHeartbeat remembers when the last picture arrived and when the camera
loop last went round, so the engine can
  * reconnect when no picture came for a few seconds,
  * report "not connected" instead of a frozen picture, and
  * when started by start_engine.bat, restart itself if the camera loop is
    stuck inside OpenCV for good (start_engine.bat starts it again).
"""

import threading
import time

# No picture for this long: the camera counts as stopped and is reopened.
STALL_SECONDS = 8.0
# The camera loop has not gone round for this long: it is stuck inside OpenCV.
HANG_SECONDS = 90.0


class CameraHeartbeat:
    def __init__(self, clock=time.monotonic):
        self._clock = clock
        self._lock = threading.Lock()
        self._last_frame = None
        self._last_loop = clock()

    def loop(self):
        """The camera loop went round once (it is not stuck)."""
        with self._lock:
            self._last_loop = self._clock()

    def frame(self):
        """A picture arrived from the camera."""
        now = self._clock()
        with self._lock:
            self._last_frame = now
            self._last_loop = now

    def reset(self):
        """The camera was (re)opened: no picture from it yet."""
        with self._lock:
            self._last_frame = None

    def frame_age(self):
        """Seconds since the last picture, or None if none came since opening."""
        with self._lock:
            if self._last_frame is None:
                return None
            return self._clock() - self._last_frame

    def is_live(self, stall_seconds=STALL_SECONDS):
        age = self.frame_age()
        return age is not None and age < stall_seconds

    def stalled(self, stall_seconds=STALL_SECONDS):
        """Pictures were coming, then stopped for stall_seconds."""
        age = self.frame_age()
        return age is not None and age >= stall_seconds

    def hung(self, hang_seconds=HANG_SECONDS):
        """The camera loop itself has not moved for hang_seconds."""
        with self._lock:
            return self._clock() - self._last_loop >= hang_seconds
