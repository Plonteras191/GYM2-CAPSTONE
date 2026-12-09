"""Finds a CCTV on the network even when its IP changes.

A router gives each device an IP, and a different router (the gym's Converge,
PLDT, a Globe router at school) gives a different one. The engine finds the
camera again in two ways, and uses the IP it has now:

1. By MAC. The camera's MAC address never changes, so with CCTV_2_MAC set in
   .env the engine looks the camera up by MAC whenever it is not at the IP in
   CCTV_2_URL.

       CCTV_MAC / CCTV_2_MAC / CCTV_3_MAC   the camera's MAC, e.g. ec-71-db-b5-22-06
                                            Several are allowed, comma-separated:
                                            a camera with Wi-Fi has one MAC for
                                            its LAN cable and another for Wi-Fi.

2. By its user name and password. When no MAC matches (or none is set), every
   device on the network with the RTSP port open is asked for the camera's
   stream with the user name and password in the URL. The one that gives it
   is the camera, whatever its IP and MAC.

Nothing is written back to .env: the IP found is used until the engine stops,
and is looked up again the next time.
"""

import base64
import hashlib
import ipaddress
import os
import re
import socket
import subprocess
import sys
from concurrent.futures import ThreadPoolExecutor
from urllib.parse import unquote, urlsplit

MAC_SETTINGS = {'cctv': 'CCTV_MAC', 'cctv_2': 'CCTV_2_MAC', 'cctv_3': 'CCTV_3_MAC'}

_IP = r'(\d{1,3}(?:\.\d{1,3}){3})'
_MAC = r'([0-9a-fA-F]{1,2}(?:[-:][0-9a-fA-F]{1,2}){5})'


def normalize_mac(mac):
    """'EC:71:DB:B5:22:6' -> 'ec-71-db-b5-22-06'; '' when it is not a MAC."""
    parts = re.split(r'[-:.]', str(mac or '').strip().lower())
    if len(parts) == 3 and all(len(p) == 4 for p in parts):  # Cisco style ec71.dbb5.2206
        parts = [p[i:i + 2] for p in parts for i in (0, 2)]
    if len(parts) != 6 or not all(re.fullmatch(r'[0-9a-f]{1,2}', p) for p in parts):
        return ''
    return '-'.join(p.zfill(2) for p in parts)


def normalize_macs(macs):
    """'EC:71:DB:B5:22:6, ec-71-db-b5-22-07' -> both, written the same way."""
    found = []
    for part in re.split(r'[,;\s]+', str(macs or '')):
        mac = normalize_mac(part)
        if mac and mac not in found:
            found.append(mac)
    return found


def camera_macs(env):
    """{'cctv_2': 'ec-71-db-b5-22-06', ...} for the cameras with a MAC set
    (several MACs of one camera stay comma-separated)."""
    found = {}
    for source, setting in MAC_SETTINGS.items():
        macs = normalize_macs(env.get(setting, ''))
        if macs:
            found[source] = ','.join(macs)
    return found


def parse_arp(text):
    """{mac: ip} from `arp -a` output (Windows, macOS and Linux formats)."""
    table = {}
    for line in str(text).splitlines():
        ip = re.search(_IP, line)
        mac = re.search(_MAC, line)
        if not ip or not mac:
            continue
        normal = normalize_mac(mac.group(1))
        if normal and normal != 'ff-ff-ff-ff-ff-ff' and not normal.startswith('01-00-5e'):
            table[normal] = ip.group(1)
    return table


def _run_arp():
    try:
        flags = subprocess.CREATE_NO_WINDOW if sys.platform == 'win32' else 0
        return subprocess.run(['arp', '-a'], capture_output=True, text=True, timeout=5, creationflags=flags).stdout
    except (OSError, subprocess.SubprocessError):
        return ''


def arp_table():
    return parse_arp(_run_arp())


def host_of(url):
    """The IP or host name in an RTSP URL ('' when there is none)."""
    try:
        return urlsplit(url).hostname or ''
    except ValueError:
        return ''


def port_of(url, default=554):
    try:
        return urlsplit(url).port or default
    except ValueError:
        return default


def with_host(url, new_host):
    """The same URL with another IP. Keeps the user name and password, even
    a password that contains '@' (the host is what follows the last '@')."""
    scheme, sep, rest = url.partition('://')
    if not sep:
        return url
    netloc, slash, path = rest.partition('/')
    userinfo, at, hostport = netloc.rpartition('@')
    old_host, colon, port = hostport.partition(':')
    if not old_host:
        return url
    return f"{scheme}://{userinfo}{at}{new_host}{colon}{port}{slash}{path}"


def _private_ipv4(ip):
    try:
        address = ipaddress.IPv4Address(ip)
    except ValueError:
        return False
    return address.is_private and not address.is_loopback and not address.is_link_local


def local_networks(arp_text=None):
    """The private /24 networks this computer is on (Wi-Fi, LAN cable, ...)."""
    ips = set()
    # Windows lists each network as "Interface: 192.168.1.49 --- 0x10".
    for match in re.finditer(r'Interface:\s*' + _IP, arp_text if arp_text is not None else _run_arp()):
        ips.add(match.group(1))
    try:
        for info in socket.getaddrinfo(socket.gethostname(), None, socket.AF_INET):
            ips.add(info[4][0])
    except OSError:
        pass
    try:  # The address used to reach the internet (sends nothing).
        with socket.socket(socket.AF_INET, socket.SOCK_DGRAM) as probe:
            probe.connect(('8.8.8.8', 80))
            ips.add(probe.getsockname()[0])
    except OSError:
        pass
    networks = {ipaddress.IPv4Network(f'{ip}/24', strict=False) for ip in ips if _private_ipv4(ip)}
    return sorted(networks, key=str)


def port_open(ip, port, timeout=0.8):
    try:
        with socket.create_connection((ip, port), timeout=timeout):
            return True
    except OSError:
        return False


def sweep(networks, port=554, timeout=0.4, workers=128):
    """Knocks on every address once, so the computer learns which MAC is at
    which IP (the answers fill its `arp -a` table). Returns the addresses
    where the port is open."""
    hosts = [str(h) for network in networks for h in network.hosts()]
    if not hosts:
        return []
    with ThreadPoolExecutor(max_workers=workers) as pool:
        answers = list(pool.map(lambda ip: port_open(ip, port, timeout), hosts))
    return [ip for ip, is_open in zip(hosts, answers) if is_open]


def _first_seen(table, macs):
    for mac in macs:
        if table.get(mac):
            return table[mac]
    return ''


def find_ip(mac, port=554, table=arp_table, scan=sweep, networks=local_networks):
    """The IP the device with this MAC (or one of these MACs) has now, or ''
    when it is not on any network this computer is on. Looks in the
    computer's table first and only knocks on the whole network when it is
    not there."""
    macs = normalize_macs(mac)
    if not macs:
        return ''
    ip = _first_seen(table(), macs)
    if ip:
        return ip
    scan(networks(), port)
    return _first_seen(table(), macs)


# ---- Finding the camera by its user name and password --------------------

def _md5(text):
    return hashlib.md5(text.encode('utf-8')).hexdigest()


def _auth_params(header):
    return {k.lower(): v for k, v in re.findall(r'(\w+)="?([^",]*)"?', header)}


def authorization(challenges, user, password, method, uri, cnonce=None):
    """The Authorization header that answers a camera's 401 challenge
    (Digest when offered, else Basic); '' when there is none to answer."""
    for challenge in challenges:
        if challenge.lower().startswith('digest'):
            p = _auth_params(challenge[6:])
            realm, nonce = p.get('realm', ''), p.get('nonce', '')
            ha1 = _md5(f"{user}:{realm}:{password}")
            ha2 = _md5(f"{method}:{uri}")
            fields = [f'username="{user}"', f'realm="{realm}"', f'nonce="{nonce}"', f'uri="{uri}"']
            if 'auth' in [q.strip() for q in p.get('qop', '').split(',')]:
                cnonce = cnonce or os.urandom(8).hex()
                response = _md5(f"{ha1}:{nonce}:00000001:{cnonce}:auth:{ha2}")
                fields += ['qop=auth', 'nc=00000001', f'cnonce="{cnonce}"']
            else:
                response = _md5(f"{ha1}:{nonce}:{ha2}")
            fields.append(f'response="{response}"')
            if p.get('opaque'):
                fields.append(f'opaque="{p["opaque"]}"')
            return 'Digest ' + ', '.join(fields)
    for challenge in challenges:
        if challenge.lower().startswith('basic'):
            return 'Basic ' + base64.b64encode(f'{user}:{password}'.encode('utf-8')).decode('ascii')
    return ''


class RtspConnection:
    """One RTSP connection. Both DESCRIBE requests go over it, because some
    cameras (Reolink) accept a login code only on the connection that gave it."""

    def __init__(self, ip, port, timeout=2.0):
        self.ip, self.port, self.timeout = ip, port, timeout
        self.conn = self.reader = None
        self.cseq = 0

    def __enter__(self):
        return self

    def __exit__(self, *exc):
        if self.conn:
            self.conn.close()

    def __call__(self, ip, port, uri, auth=''):
        """(status code, WWW-Authenticate headers); status 0 when nothing RTSP answered."""
        self.cseq += 1
        lines = [f'DESCRIBE {uri} RTSP/1.0', f'CSeq: {self.cseq}', 'Accept: application/sdp',
                 'User-Agent: GymEngine']
        if auth:
            lines.append(f'Authorization: {auth}')
        try:
            if self.conn is None:
                self.conn = socket.create_connection((self.ip, self.port), timeout=self.timeout)
                self.conn.settimeout(self.timeout)
                self.reader = self.conn.makefile('rb')
            self.conn.sendall(('\r\n'.join(lines) + '\r\n\r\n').encode('utf-8'))
            status = self.reader.readline(512).decode('latin-1').split()
            challenges, length = [], 0
            for _ in range(60):
                header = self.reader.readline(2048).decode('latin-1').strip()
                if not header:
                    break
                name, _, value = header.partition(':')
                name = name.strip().lower()
                if name == 'www-authenticate':
                    challenges.append(value.strip())
                elif name == 'content-length' and value.strip().isdigit():
                    length = int(value.strip())
            if length:
                self.reader.read(min(length, 65536))  # the body, so the next answer starts clean
        except OSError:
            return 0, []
        if len(status) < 2 or not status[0].startswith('RTSP') or not status[1].isdigit():
            return 0, []
        return int(status[1]), challenges


def rtsp_accepts(url, ip, ask=None):
    """True when the RTSP server at this IP gives the URL's stream to the
    URL's user name and password, i.e. it is this camera."""
    if ask is None:
        with RtspConnection(ip, port_of(url)) as connection:
            return rtsp_accepts(url, ip, ask=connection)
    parts = urlsplit(url)
    port = port_of(url)
    uri = f"rtsp://{ip}:{port}{parts.path or '/'}" + (f"?{parts.query}" if parts.query else '')
    status, challenges = ask(ip, port, uri)
    if status == 200:
        return True
    if status != 401 or not parts.username:
        return False
    auth = authorization(challenges, unquote(parts.username), unquote(parts.password or ''), 'DESCRIBE', uri)
    return bool(auth) and ask(ip, port, uri, auth)[0] == 200


def find_by_rtsp(url, networks=local_networks, hosts=None, accepts=rtsp_accepts):
    """The IP of the device that gives this camera's stream to its user name
    and password, or ''. `hosts` are the addresses with the RTSP port open
    when a sweep already found them."""
    if hosts is None:
        hosts = sweep(networks(), port_of(url))
    for ip in hosts:
        if accepts(url, ip):
            return ip
    return ''


def resolve(url, mac, table=arp_table, scan=sweep, networks=local_networks, reachable=port_open,
            search=find_by_rtsp):
    """(url to use, note). The URL as written when the camera answers there
    (and, when known, has the right MAC); else the URL with the IP the
    camera has now, found by its MAC or else by its user name and password;
    else the URL as written, with a note saying why. Notes never show the
    password."""
    host, port = host_of(url), port_of(url)
    macs = normalize_macs(mac)
    if not host:
        return url, ''
    if reachable(host, port):
        if not macs:
            return url, ''
        seen = [table().get(m, '') for m in macs]
        if not any(seen) or host in seen:
            return url, ''
    opened = None
    if macs:
        ip = _first_seen(table(), macs)
        if not ip:
            opened = scan(networks(), port)
            ip = _first_seen(table(), macs)
        if ip and ip != host:
            return with_host(url, ip), f'found at {ip} by its MAC; {host} no longer answers'
        if ip:
            return url, ''
    found = search(url, networks, opened if isinstance(opened, list) else None)
    if found:
        if found == host:
            return url, ''
        new_mac = next((m for m, ip in table().items() if ip == found), '')
        hint = (f' Its MAC here is {new_mac}: add it to the camera\'s MAC line in .env, after a comma.'
                if new_mac and new_mac not in macs else '')
        return with_host(url, found), (f'found at {found}: it accepted the camera\'s user name and '
                                       f'password ({host} no longer answers).{hint}')
    where = ', '.join(str(n) for n in networks()) or 'no network'
    return url, (f'not found on this computer\'s networks ({where}), by MAC or by password. '
                 'Is this computer on the same router as the camera, and is the camera on? '
                 'To type its IP by hand, edit the camera\'s URL line in "Gesture Engine/.env".')
