"""Keeps the engine's background workers running.

Each worker (camera reader, video stream, exercise checking, plan loading,
...) is a loop in its own thread. Before, one unexpected error ended that
thread for good: the picture froze, or exercises stopped being checked, while
the status could still say connected. supervise() runs a worker again after
an error, after a short pause, and records what happened so the status the
monitor pages read stays true.
"""

import threading
import time
import traceback

# name -> {'running': bool, 'restarts': int, 'last_error': str | None}
worker_health = {}
_health_lock = threading.Lock()


def _record(name, **changes):
    with _health_lock:
        entry = worker_health.setdefault(name, {'running': False, 'restarts': 0, 'last_error': None})
        entry.update(changes)


def supervise(name, target, on_crash=None, restart_delay=2.0, max_restarts=None, sleep=time.sleep):
    """Run target() and run it again whenever it stops with an error.

    on_crash(error) is called after each crash (e.g. to mark the camera as not
    connected). max_restarts is for tests; the engine restarts without limit.
    A worker that returns normally is finished and is not started again.
    """
    restarts = 0
    while True:
        _record(name, running=True)
        try:
            target()
            _record(name, running=False)
            return
        except Exception as error:  # a worker must never take the engine down
            restarts += 1
            _record(name, running=False, restarts=restarts, last_error=f'{type(error).__name__}: {error}')
            print(f"[WORKER] {name} stopped with an error and will restart in {restart_delay:g} s:")
            traceback.print_exc()
            if on_crash is not None:
                try:
                    on_crash(error)
                except Exception:
                    pass
            if max_restarts is not None and restarts > max_restarts:
                return
            sleep(restart_delay)


def start_supervised(name, target, **options):
    """Start target in a daemon thread under supervise()."""
    thread = threading.Thread(target=supervise, args=(name, target), kwargs=options, daemon=True, name=name)
    thread.start()
    return thread


def health_snapshot():
    """A copy of worker_health, safe to send as JSON."""
    with _health_lock:
        return {name: dict(entry) for name, entry in worker_health.items()}
