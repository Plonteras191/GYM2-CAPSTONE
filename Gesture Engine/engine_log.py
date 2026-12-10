"""Keep the engine's messages in a file too: logs/engine-YYYY-MM-DD.log.

The engine window shows what happened (camera lost, check-in saved, ...),
but those messages were gone once the window closed or the engine
restarted, so a report like "it did not record yesterday" could not be
explained (2026-12-10). Everything printed is also written, with the time,
to one file per day; files older than LOG_KEEP_DAYS are deleted.

Left out of the file: the line the web server prints for every answered
request (the monitor pages ask for the camera status every few seconds, so
they would bury the useful messages). Failed requests are still kept.
"""

import glob
import os
import re
import sys
import threading
import time

LOG_KEEP_DAYS = 14
# A day's file stops growing at this size, so the disk never fills up.
LOG_MAX_BYTES_PER_DAY = 20 * 1024 * 1024
# The web server's line for an answered request, e.g.
# 127.0.0.1 - - [10/Dec/2026 09:05:07] "GET /camera_status HTTP/1.1" 200 -
ANSWERED_REQUEST_LINE = re.compile(r'^\S+ - - \[[^\]]*\] "[^"]*" [23]\d\d ')


class DailyLogFile:
    """Appends text to <directory>/engine-<day>.log, a new file each day."""

    def __init__(self, directory, keep_days=LOG_KEEP_DAYS, now=time.localtime,
                 max_bytes=LOG_MAX_BYTES_PER_DAY):
        self.directory = directory
        self.keep_days = keep_days
        self.max_bytes = max_bytes
        self._now = now
        self._lock = threading.Lock()
        self._day = None
        self._file = None
        self._size = 0
        self._full = False
        self._line_start = True
        self.broken = False

    def write(self, text):
        if self.broken or not text or ANSWERED_REQUEST_LINE.match(text):
            return
        with self._lock:
            try:
                now = self._now()
                self._open_for(time.strftime('%Y-%m-%d', now))
                if self._full:
                    return
                stamp = time.strftime('[%H:%M:%S] ', now)
                if self._size >= self.max_bytes:
                    self._full = True
                    self._file.write(('\n' if not self._line_start else '') + stamp
                                     + "[LOG] Today's log file is full; the rest of today's messages "
                                       "are only in the engine window.\n")
                    self._file.flush()
                    return
                for piece in text.splitlines(keepends=True):
                    if self._line_start:
                        self._file.write(stamp)
                        self._size += len(stamp)
                    self._file.write(piece)
                    self._size += len(piece)
                    self._line_start = piece.endswith('\n')
                self._file.flush()
            except Exception as error:
                # Never stop the engine over its log: keep the window only.
                self.broken = True
                try:
                    sys.__stderr__.write(f"[LOG] Could not write the log file ({error}); "
                                         "messages stay in this window only.\n")
                except Exception:
                    pass  # no window either

    def close(self):
        with self._lock:
            if self._file is not None:
                self._file.close()
                self._file = None
                self._day = None

    def _open_for(self, day):
        if day == self._day and self._file is not None:
            return
        if self._file is not None:
            self._file.close()
        os.makedirs(self.directory, exist_ok=True)
        path = os.path.join(self.directory, f'engine-{day}.log')
        self._file = open(path, 'a', encoding='utf-8', errors='replace')
        self._day = day
        self._size = os.path.getsize(path)
        self._full = False
        self._line_start = True
        self._delete_old(day)

    def _delete_old(self, today):
        oldest = time.strftime('%Y-%m-%d', time.localtime(time.mktime(time.strptime(today, '%Y-%m-%d'))
                                                         - self.keep_days * 86400))
        for path in glob.glob(os.path.join(self.directory, 'engine-*.log')):
            day = os.path.basename(path)[len('engine-'):-len('.log')]
            if day < oldest:
                try:
                    os.remove(path)
                except OSError:
                    pass


class Tee:
    """A console stream that also writes everything to a DailyLogFile."""

    def __init__(self, stream, log):
        self._stream = stream
        self._log = log

    def write(self, text):
        written = self._stream.write(text)
        self._log.write(text)
        return written

    def flush(self):
        self._stream.flush()

    def __getattr__(self, name):
        return getattr(self._stream, name)


def install(directory, keep_days=LOG_KEEP_DAYS):
    """Copy everything printed (and errors) into the daily log file."""
    log = DailyLogFile(directory, keep_days)
    # No console (started without a window): nothing to copy from.
    if sys.stdout is not None:
        sys.stdout = Tee(sys.stdout, log)
    if sys.stderr is not None:
        sys.stderr = Tee(sys.stderr, log)
    return log
