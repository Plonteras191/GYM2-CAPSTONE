"""Watch the live video from any device: a phone, a tablet, another PC (2026-12-11).

The engine listens only on the gym laptop (127.0.0.1), so before this the
live video could be watched only there. With REMOTE_VIEW=true in .env the
engine also starts a Cloudflare "quick tunnel" (cloudflared.exe, free, no
account), which gives it a public https address. The heartbeat sends that
address to the backend, and the backend gives it only to logged-in admins,
with a viewing ticket it signs with AI_ENGINE_TOKEN.

A request that comes through the tunnel needs that ticket (the video is an
<img>, which cannot send a login header) or, for the control buttons, the
admin's login. Requests made on the gym laptop itself are not changed.
"""

import hashlib
import hmac
import os
import re
import shutil
import subprocess
import threading
import time

# The address cloudflared prints once the tunnel is up.
TUNNEL_URL_PATTERN = re.compile(r'https://[a-z0-9-]+\.trycloudflare\.com')
# Headers a tunnel or proxy adds. A browser on this laptop never sends them.
PROXY_HEADERS = ('Cf-Connecting-Ip', 'Cf-Ray', 'X-Forwarded-For', 'X-Forwarded-Host', 'Forwarded', 'X-Real-Ip')
LOOPBACK_ADDRESSES = ('127.0.0.1', '::1')
LOOPBACK_HOSTS = ('127.0.0.1', 'localhost', '[::1]')
# The backend signs "remote-view:<expiry>" with the shared AI_ENGINE_TOKEN.
TICKET_MESSAGE = 'remote-view:{expires}'
# A gym laptop clock a few minutes off still accepts a fresh ticket.
TICKET_CLOCK_SLACK_SECONDS = 300
RESTART_DELAY_SECONDS = 15


def remote_view_enabled(env=None):
    env = os.environ if env is None else env
    return env.get('REMOTE_VIEW', '').strip().lower() in ('1', 'true', 'yes', 'on')


def remote_view_fps(env=None):
    """Most frames per second sent to a viewer outside the laptop (saves the gym's upload)."""
    env = os.environ if env is None else env
    try:
        fps = float(env.get('REMOTE_VIEW_FPS', '8'))
    except ValueError:
        return 8.0
    return min(max(fps, 1.0), 30.0)


def _hostname(host):
    host = (host or '').strip().lower()
    if host.startswith('['):
        return host[:host.find(']') + 1]
    return host.split(':', 1)[0]


def came_through_tunnel(remote_addr, host, headers):
    """True unless the request was made on this laptop itself."""
    if (remote_addr or '') not in LOOPBACK_ADDRESSES:
        return True
    if any(headers.get(name) for name in PROXY_HEADERS):
        return True
    return _hostname(host) not in LOOPBACK_HOSTS


def sign_view_ticket(expires, secret):
    """The ticket the backend makes (same as AiBridgeController::remoteView)."""
    signature = hmac.new(secret.encode(), TICKET_MESSAGE.format(expires=int(expires)).encode(), hashlib.sha256)
    return f'{int(expires)}.{signature.hexdigest()}'


def view_ticket_valid(ticket, secret, now):
    """A ticket signed by the backend with our shared secret, not expired."""
    if not ticket or not secret:
        return False
    expires, _, signature = str(ticket).partition('.')
    if not expires.isdigit() or not signature:
        return False
    if not hmac.compare_digest(sign_view_ticket(int(expires), secret), f'{expires}.{signature}'):
        return False
    return int(expires) + TICKET_CLOCK_SLACK_SECONDS > now


def find_tunnel_url(line):
    """The public address in a line cloudflared printed, or None."""
    match = TUNNEL_URL_PATTERN.search(line or '')
    if not match or match.group(0).startswith('https://api.'):
        return None
    return match.group(0)


def find_cloudflared(engine_dir, env=None):
    """CLOUDFLARED_PATH, else cloudflared.exe in the engine folder, else on PATH."""
    env = os.environ if env is None else env
    configured = env.get('CLOUDFLARED_PATH', '').strip().strip('"')
    if configured:
        return configured if os.path.isfile(configured) else None
    local = os.path.join(engine_dir, 'cloudflared.exe' if os.name == 'nt' else 'cloudflared')
    if os.path.isfile(local):
        return local
    return shutil.which('cloudflared')


def close_with_engine(process):
    """Windows: cloudflared closes when the engine closes, even when it is killed.

    The engine restarts itself after a camera hang (os._exit); without this
    every restart would leave an old tunnel running. Best effort elsewhere.
    """
    if os.name != 'nt':
        return None
    try:
        import ctypes
        from ctypes import wintypes

        class BasicLimits(ctypes.Structure):
            _fields_ = [('PerProcessUserTimeLimit', ctypes.c_int64), ('PerJobUserTimeLimit', ctypes.c_int64),
                        ('LimitFlags', wintypes.DWORD), ('MinimumWorkingSetSize', ctypes.c_size_t),
                        ('MaximumWorkingSetSize', ctypes.c_size_t), ('ActiveProcessLimit', wintypes.DWORD),
                        ('Affinity', ctypes.c_size_t), ('PriorityClass', wintypes.DWORD),
                        ('SchedulingClass', wintypes.DWORD)]

        class IoCounters(ctypes.Structure):
            _fields_ = [(name, ctypes.c_uint64) for name in (
                'ReadOperationCount', 'WriteOperationCount', 'OtherOperationCount',
                'ReadTransferCount', 'WriteTransferCount', 'OtherTransferCount')]

        class ExtendedLimits(ctypes.Structure):
            _fields_ = [('BasicLimitInformation', BasicLimits), ('IoInfo', IoCounters),
                        ('ProcessMemoryLimit', ctypes.c_size_t), ('JobMemoryLimit', ctypes.c_size_t),
                        ('PeakProcessMemoryUsed', ctypes.c_size_t), ('PeakJobMemoryUsed', ctypes.c_size_t)]

        kernel32 = ctypes.WinDLL('kernel32', use_last_error=True)
        kernel32.CreateJobObjectW.restype = wintypes.HANDLE
        kernel32.SetInformationJobObject.argtypes = [wintypes.HANDLE, ctypes.c_int, ctypes.c_void_p, wintypes.DWORD]
        kernel32.AssignProcessToJobObject.argtypes = [wintypes.HANDLE, wintypes.HANDLE]
        job = kernel32.CreateJobObjectW(None, None)
        if not job:
            return None
        limits = ExtendedLimits()
        limits.BasicLimitInformation.LimitFlags = 0x2000  # JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE
        if not kernel32.SetInformationJobObject(job, 9, ctypes.byref(limits), ctypes.sizeof(limits)):
            return None
        if not kernel32.AssignProcessToJobObject(job, int(process._handle)):
            return None
        return job  # kept open while the engine runs; Windows closes it when the engine ends
    except Exception:
        return None


class QuickTunnel:
    """Runs cloudflared and remembers the public address it was given."""

    def __init__(self, exe, port, log=print):
        self.exe = exe
        self.port = port
        self.log = log
        self.public_url = None

    def start(self):
        threading.Thread(target=self._keep_running, name='remote-view', daemon=True).start()

    def _keep_running(self):
        while True:
            try:
                self._run_once()
            except Exception as error:  # never take the engine down
                self.log(f"[REMOTE VIEW] Tunnel error: {error}")
            self.public_url = None
            self.log(f"[REMOTE VIEW] The tunnel stopped. Starting it again in {RESTART_DELAY_SECONDS} seconds...")
            time.sleep(RESTART_DELAY_SECONDS)

    def _run_once(self):
        process = subprocess.Popen(
            [self.exe, 'tunnel', '--no-autoupdate', '--url', f'http://127.0.0.1:{self.port}'],
            stdin=subprocess.DEVNULL, stdout=subprocess.PIPE, stderr=subprocess.STDOUT,
            text=True, encoding='utf-8', errors='replace', bufsize=1,
        )
        close_with_engine(process)  # its handle stays open until the engine ends
        last_line = ''
        try:
            for line in process.stdout:
                if line.strip():
                    last_line = line.strip()
                url = find_tunnel_url(line) if self.public_url is None else None
                if url:
                    self.public_url = url
                    self.log(f"[REMOTE VIEW] Admins can now watch the live video from any device ({url}).")
                elif ' ERR ' in line:
                    self.log(f"[REMOTE VIEW] cloudflared: {line.strip()[:200]}")
        finally:
            process.wait()
        if self.public_url is None and last_line:
            # e.g. "quick tunnel provisioning failed with status 429": Cloudflare's
            # free service is busy for a moment; the next try usually works.
            self.log(f"[REMOTE VIEW] cloudflared: {last_line[:200]}")
