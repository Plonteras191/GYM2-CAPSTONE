"""The gym's date and time, safe from a wrong laptop clock.

Check-in times are sent to Laravel, which reads them as gym time
(Asia/Manila) and refuses times more than a minute in the future. With the
laptop's clock a few minutes fast, every check-in would be refused and lost;
with the laptop set to another time zone, times would be hours off. So the
engine learns the server's time from the Date header of Laravel's answers
and works out gym time from that, not from the laptop's settings
(2026-12-10).
"""

import email.utils
import threading
import time
from datetime import datetime, timedelta, timezone

# The Philippines: UTC+8 all year (no daylight saving). Keep in step with the
# backend's 'timezone' => 'Asia/Manila' (backend/config/app.php).
GYM_UTC_OFFSET = timedelta(hours=8)
# A laptop clock this many seconds off is reported in the engine window.
WARN_OFF_BY_SECONDS = 60


class ServerClock:
    """The server's time, learned from the Date header of its answers."""

    def __init__(self, local_time=time.time, utc_offset=GYM_UTC_OFFSET):
        self._local_time = local_time
        self._utc_offset = utc_offset
        self._offset = 0.0  # server time minus laptop time, in seconds
        self._warned_minutes = None
        self._lock = threading.Lock()

    def learn(self, date_header):
        """Update from an HTTP Date header, e.g. 'Thu, 10 Dec 2026 15:39:00 GMT'.

        Returns the laptop's error in seconds (positive = laptop behind), or
        None when the header cannot be read.
        """
        if not date_header:
            return None
        try:
            server_time = email.utils.parsedate_to_datetime(str(date_header)).timestamp()
        except (TypeError, ValueError, IndexError, OverflowError):
            return None
        offset = server_time - self._local_time()
        with self._lock:
            self._offset = offset
        self._report(offset)
        return offset

    def offset(self):
        with self._lock:
            return self._offset

    def now(self):
        """Seconds since 1970 (UTC), corrected to the server's clock."""
        return self._local_time() + self.offset()

    def gym_now(self):
        """The gym's local time now, as a naive datetime (what Laravel expects)."""
        utc = datetime.fromtimestamp(self.now(), timezone.utc)
        return (utc + self._utc_offset).replace(tzinfo=None)

    def gym_today(self):
        return self.gym_now().strftime('%Y-%m-%d')

    def _report(self, offset):
        if abs(offset) <= WARN_OFF_BY_SECONDS:
            self._warned_minutes = None
            return
        minutes = max(1, round(abs(offset) / 60))
        if minutes == self._warned_minutes:
            return
        self._warned_minutes = minutes
        direction = 'behind' if offset > 0 else 'ahead of'
        print(f"[CLOCK] This laptop's clock is about {minutes} min {direction} the server. "
              "Check-in times are corrected, but set the clock right: Settings > Time & language > "
              "Date & time > Sync now.")
