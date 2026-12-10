"""Finished workouts that could not be saved are sent again.

The camera sends a finished task once, when the member reaches the target.
If the internet or Laravel was down at that moment, the task stayed
unverified although the member did every repetition (found 2026-12-10).
Such a task is kept here, and on disk so an engine restart keeps it, and
sent again until Laravel answers. Only on the same day: Laravel verifies
today's task, so yesterday's must not verify today's.
"""

import json
import os
import threading


class PendingWorkouts:
    def __init__(self, path, today):
        """today: returns the gym's date as 'YYYY-MM-DD'."""
        self.path = path
        self._today = today
        self._lock = threading.Lock()

    def add(self, member_id, name, exercise, counted_reps=None):
        """Keep a finished task to send again (one per member and exercise)."""
        entry = {
            'member_id': member_id,
            'name': name,
            'exercise': exercise,
            'counted_reps': counted_reps,
            'day': self._today(),
        }
        with self._lock:
            entries = [e for e in self._read() if not self._same(e, member_id, exercise)]
            self._write(entries + [entry])

    def remove(self, member_id, exercise):
        with self._lock:
            entries = self._read()
            kept = [e for e in entries if not self._same(e, member_id, exercise)]
            if len(kept) != len(entries):
                self._write(kept)

    def due(self):
        """Today's tasks to send again. Other days' are dropped and reported."""
        with self._lock:
            entries = self._read()
            today = self._today()
            current = [e for e in entries if e.get('day') == today]
            for entry in entries:
                if entry.get('day') != today:
                    print(f"[WORKOUT] {entry.get('name')}'s {entry.get('exercise')} from {entry.get('day')} "
                          "was never saved (no internet). The coach can verify it by hand.")
            if len(current) != len(entries):
                self._write(current)
            return current

    def __len__(self):
        with self._lock:
            return len(self._read())

    @staticmethod
    def _same(entry, member_id, exercise):
        return str(entry.get('member_id')) == str(member_id) and entry.get('exercise') == exercise

    def _read(self):
        entries = []
        try:
            with open(self.path, encoding='utf-8') as queue_file:
                for line in queue_file:
                    line = line.strip()
                    if not line:
                        continue
                    try:
                        entry = json.loads(line)
                    except ValueError:
                        continue
                    if isinstance(entry, dict) and 'member_id' in entry and 'exercise' in entry:
                        entries.append(entry)
        except OSError:
            pass
        return entries

    def _write(self, entries):
        if not entries:
            try:
                os.remove(self.path)
            except OSError:
                pass
            return
        os.makedirs(os.path.dirname(self.path), exist_ok=True)
        temporary = self.path + '.tmp'
        with open(temporary, 'w', encoding='utf-8') as queue_file:
            for entry in entries:
                queue_file.write(json.dumps(entry) + '\n')
        os.replace(temporary, self.path)
