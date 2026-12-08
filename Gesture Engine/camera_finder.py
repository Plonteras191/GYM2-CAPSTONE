"""Finds a CCTV on the network by its MAC address, so its IP may change.

A router gives each device an IP, and a different router (the gym's Converge,
a Globe router at school) gives a different one. The camera's MAC address
never changes, so with CCTV_2_MAC set in .env the engine looks the camera up
by MAC whenever it is not at the IP in CCTV_2_URL, and uses the IP it has now.

    CCTV_MAC / CCTV_2_MAC / CCTV_3_MAC   the camera's MAC, e.g. ec-71-db-b5-22-06

Nothing is written back to .env: the IP found is used until the engine stops,
and is looked up again the next time.
"""

import ipaddress
import re
import socket
import subprocess
import sys
from concurrent.futures import ThreadPoolExecutor
from urllib.parse import urlsplit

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


def camera_macs(env):
    """{'cctv_2': 'ec-71-db-b5-22-06', ...} for the cameras with a MAC set."""
    found = {}
    for source, setting in MAC_SETTINGS.items():
        mac = normalize_mac(env.get(setting, ''))
        if mac:
            found[source] = mac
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
    which IP (the answers fill its `arp -a` table)."""
    hosts = [str(h) for network in networks for h in network.hosts()]
    if not hosts:
        return
    with ThreadPoolExecutor(max_workers=workers) as pool:
        list(pool.map(lambda ip: port_open(ip, port, timeout), hosts))


def find_ip(mac, port=554, table=arp_table, scan=sweep, networks=local_networks):
    """The IP the device with this MAC has now, or '' when it is not on any
    network this computer is on. Looks in the computer's table first and
    only knocks on the whole network when it is not there."""
    mac = normalize_mac(mac)
    if not mac:
        return ''
    ip = table().get(mac, '')
    if ip:
        return ip
    scan(networks(), port)
    return table().get(mac, '')


def resolve(url, mac, table=arp_table, scan=sweep, networks=local_networks, reachable=port_open):
    """(url to use, note). The URL as written when the camera answers there
    (and, when known, has the right MAC); else the URL with the camera's
    current IP; else the URL as written, with a note saying why."""
    host, port = host_of(url), port_of(url)
    mac = normalize_mac(mac)
    if not mac or not host:
        return url, ''
    if reachable(host, port):
        seen = table().get(mac, '')
        if not seen or seen == host:
            return url, ''
    found = find_ip(mac, port, table=table, scan=scan, networks=networks)
    if found and found != host:
        return with_host(url, found), f'found at {found} by its MAC ({mac}); {host} no longer answers'
    if found:
        return url, ''
    where = ', '.join(str(n) for n in networks()) or 'no network'
    return url, (f'not found by its MAC ({mac}) on this computer\'s networks ({where}). '
                 'Is this computer on the same router as the camera?')
