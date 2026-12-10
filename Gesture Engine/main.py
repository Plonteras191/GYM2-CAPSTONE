"""
AI Vision & Gesture Engine - Entry Point
Muscle Bros.ph Fitness Gym Management System
"""

import sys
import os

if sys.platform == 'win32':
    try:
        sys.stdout.reconfigure(encoding='utf-8')
        sys.stderr.reconfigure(encoding='utf-8')
    except Exception:
        pass

# Ensure the root folder of AI Vision Engine is in sys.path
BASE_DIR = os.path.dirname(os.path.abspath(__file__))
if BASE_DIR not in sys.path:
    sys.path.insert(0, BASE_DIR)

# Everything the engine prints is also kept in logs/engine-<day>.log, so a
# problem can still be traced after the window was closed (engine_log.py).
if __name__ == '__main__':
    from engine_log import install as keep_engine_log
    keep_engine_log(os.path.join(BASE_DIR, 'logs'))

from gesture_engine import app, start_background_workers, AI_ENGINE_HOST, AI_ENGINE_PORT
from keep_awake import keep_awake

if __name__ == '__main__':
    print("🚀 [STARTUP] Starting AI Vision & Gesture Engine Microservice...")
    print(f"🌐 Listening on http://{AI_ENGINE_HOST}:{AI_ENGINE_PORT}")
    # Here, in the main thread, so the request lasts while the engine runs.
    if keep_awake():
        print("[POWER] Windows will not sleep while the engine runs (closing the lid still follows the lid setting).")
    start_background_workers()
    app.run(host=AI_ENGINE_HOST, port=AI_ENGINE_PORT, debug=False, threaded=True)
