"""Keep Windows from sleeping while the engine runs.

The engine records check-ins and workouts only while the laptop is awake.
When the gym laptop went to sleep, nothing was recorded until someone woke
it, which looked like "it only works when the monitor page is open"
(2026-12-10). This asks Windows not to sleep while the engine runs, the way
a video player does. The request ends by itself when the engine stops.

It does not override closing the lid or choosing Sleep in the Start menu:
set "When I close the lid" to "Do nothing" on the gym laptop.
"""

import os
import sys

ES_CONTINUOUS = 0x80000000
ES_SYSTEM_REQUIRED = 0x00000001
ES_DISPLAY_REQUIRED = 0x00000002


def keep_awake_flags(env=os.environ):
    """The request to send: stay awake, and keep the screen on if asked.

    KEEP_SCREEN_ON=true also keeps the screen on, for laptops that sleep as
    soon as the screen turns off (some newer laptops with "Modern Standby").
    """
    flags = ES_CONTINUOUS | ES_SYSTEM_REQUIRED
    if str(env.get('KEEP_SCREEN_ON', '')).strip().lower() in ('1', 'true', 'yes'):
        flags |= ES_DISPLAY_REQUIRED
    return flags


def keep_awake(env=os.environ, set_state=None):
    """Ask Windows not to sleep while this process runs; True if accepted.

    Call it from the main thread: the request lasts while the calling thread
    runs. Does nothing on other systems, or when KEEP_AWAKE=false.
    """
    if str(env.get('KEEP_AWAKE', 'true')).strip().lower() in ('0', 'false', 'no', 'off'):
        return False
    if set_state is None:
        if sys.platform != 'win32':
            return False
        import ctypes
        set_state = ctypes.windll.kernel32.SetThreadExecutionState
    try:
        return set_state(keep_awake_flags(env)) != 0
    except Exception:
        return False
