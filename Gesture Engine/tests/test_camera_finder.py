"""A CCTV is found again by its MAC when it gets a new IP (another router)."""

import ipaddress
import os
import sys
import unittest

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))

import camera_finder as cf  # noqa: E402

MAC = 'ec-71-db-b5-22-06'
GYM_URL = 'rtsp://admin:p@ss@word@192.168.1.39:554/Preview_01_main'

WINDOWS_ARP = """
Interface: 192.168.254.20 --- 0x10
  Internet Address      Physical Address      Type
  192.168.254.254       a4-12-34-56-78-90     dynamic
  192.168.254.31        ec-71-db-b5-22-06     dynamic
  192.168.254.255       ff-ff-ff-ff-ff-ff     static
  224.0.0.22            01-00-5e-00-00-16     static
"""
MAC_OS_ARP = "? (192.168.254.31) at ec:71:db:b5:22:6 on en0 ifscope [ethernet]\n"


class Network:
    """A pretend network: which MAC answers at which IP, and whether the
    computer has learned it yet (its table fills only after a sweep)."""

    def __init__(self, devices, known=()):
        self.devices = devices  # ip -> mac
        self.known = set(known)
        self.sweeps = 0

    def table(self):
        return {mac: ip for ip, mac in self.devices.items() if ip in self.known}

    def scan(self, networks, port):
        self.sweeps += 1
        self.known |= set(self.devices)

    def networks(self):
        return [ipaddress.IPv4Network('192.168.254.0/24')]

    def reachable(self, ip, port):
        return ip in self.devices

    def search(self, url, networks, hosts):
        """The camera found by its user name and password (the IP in
        `password_ok`), which also teaches the computer every MAC."""
        self.searches += 1
        self.known |= set(self.devices)
        return getattr(self, 'password_ok', '')


Network.searches = 0


def resolve(url, network, mac=MAC):
    return cf.resolve(url, mac, table=network.table, scan=network.scan,
                      networks=network.networks, reachable=network.reachable,
                      search=network.search)


class FakeCamera:
    """An RTSP server that wants Digest login admin / p@ss@word."""

    def __init__(self, realm='IP Camera', qop=''):
        self.realm, self.qop, self.asked = realm, qop, []

    def __call__(self, ip, port, uri, auth=''):
        self.asked.append(auth)
        challenge = f'Digest realm="{self.realm}", nonce="abc123"' + (f', qop="{self.qop}"' if self.qop else '')
        if not auth:
            return 401, [challenge, 'Basic realm="x"']
        p = cf._auth_params(auth[6:])
        expected = cf.authorization([challenge], 'admin', 'p@ss@word', 'DESCRIBE', uri, cnonce=p.get('cnonce'))
        return (200, []) if auth == expected else (401, [challenge])


class MacTest(unittest.TestCase):
    def test_every_way_of_writing_a_mac_is_the_same(self):
        for written in ('ec-71-db-b5-22-06', 'EC:71:DB:B5:22:06', 'ec:71:db:b5:22:6', 'ec71.dbb5.2206', ' EC-71-DB-B5-22-06 '):
            self.assertEqual(cf.normalize_mac(written), MAC, written)

    def test_something_that_is_not_a_mac(self):
        for written in ('', None, 'ec-71-db', 'not a mac', 'zz-71-db-b5-22-06'):
            self.assertEqual(cf.normalize_mac(written), '', written)

    def test_only_cameras_with_a_mac_are_looked_up(self):
        self.assertEqual(cf.camera_macs({'CCTV_2_MAC': 'EC:71:DB:B5:22:06', 'CCTV_MAC': ''}), {'cctv_2': MAC})


class ArpTableTest(unittest.TestCase):
    def test_windows_table(self):
        table = cf.parse_arp(WINDOWS_ARP)
        self.assertEqual(table[MAC], '192.168.254.31')
        self.assertNotIn('ff-ff-ff-ff-ff-ff', table)
        self.assertFalse(any(mac.startswith('01-00-5e') for mac in table))

    def test_mac_and_linux_table(self):
        self.assertEqual(cf.parse_arp(MAC_OS_ARP), {MAC: '192.168.254.31'})

    def test_the_computers_networks_come_from_the_table(self):
        networks = cf.local_networks(WINDOWS_ARP)
        self.assertIn(ipaddress.IPv4Network('192.168.254.0/24'), networks)


class UrlTest(unittest.TestCase):
    def test_a_new_ip_keeps_the_password_even_with_at_signs(self):
        self.assertEqual(cf.with_host(GYM_URL, '192.168.254.31'),
                         'rtsp://admin:p@ss@word@192.168.254.31:554/Preview_01_main')

    def test_host_and_port(self):
        self.assertEqual(cf.host_of(GYM_URL), '192.168.1.39')
        self.assertEqual(cf.port_of(GYM_URL), 554)
        self.assertEqual(cf.port_of('rtsp://10.0.0.5/live'), 554)

    def test_a_url_without_a_password(self):
        self.assertEqual(cf.with_host('rtsp://192.168.1.39/live', '10.0.0.7'), 'rtsp://10.0.0.7/live')


class ResolveTest(unittest.TestCase):
    def test_the_camera_where_the_url_says_is_used_without_a_search(self):
        network = Network({'192.168.1.39': MAC}, known={'192.168.1.39'})
        self.assertEqual(resolve(GYM_URL, network), (GYM_URL, ''))
        self.assertEqual(network.sweeps, 0)

    def test_on_another_router_the_camera_is_found_at_its_new_ip(self):
        network = Network({'192.168.254.254': 'a4-12-34-56-78-90', '192.168.254.31': MAC})
        url, note = resolve(GYM_URL, network)
        self.assertEqual(url, 'rtsp://admin:p@ss@word@192.168.254.31:554/Preview_01_main')
        self.assertIn('192.168.254.31', note)
        self.assertEqual(network.sweeps, 1)

    def test_no_search_when_the_computer_already_knows_where_it_is(self):
        network = Network({'192.168.1.40': MAC}, known={'192.168.1.40'})
        url, _ = resolve(GYM_URL, network)
        self.assertIn('@192.168.1.40:554', url)
        self.assertEqual(network.sweeps, 0)

    def test_another_device_at_the_old_ip_is_not_mistaken_for_the_camera(self):
        network = Network({'192.168.1.39': '11-22-33-44-55-66', '192.168.1.77': MAC}, known={'192.168.1.39', '192.168.1.77'})
        url, _ = resolve(GYM_URL, network)
        self.assertIn('@192.168.1.77:554', url)

    def test_a_camera_on_another_network_gets_a_clear_note(self):
        network = Network({'192.168.254.254': 'a4-12-34-56-78-90'})
        url, note = resolve(GYM_URL, network)
        self.assertEqual(url, GYM_URL)
        self.assertIn('same router', note)
        self.assertNotIn('p@ss', note)  # never print the password

    def test_without_a_mac_the_camera_where_the_url_says_is_used(self):
        network = Network({'192.168.1.39': MAC})
        self.assertEqual(resolve(GYM_URL, network, mac=''), (GYM_URL, ''))
        self.assertEqual((network.sweeps, network.searches), (0, 0))

    def test_without_a_mac_the_camera_is_found_by_its_password(self):
        network = Network({'192.168.254.31': MAC}, )
        network.password_ok = '192.168.254.31'
        url, note = resolve(GYM_URL, network, mac='')
        self.assertIn('@192.168.254.31:554', url)
        self.assertIn('user name and password', note)
        self.assertNotIn('p@ss', note)

    def test_a_camera_with_another_mac_is_found_by_its_password(self):
        # e.g. at the gym on Wi-Fi, at home on a LAN cable: another MAC.
        lan_mac = 'ec-71-db-b5-22-07'
        network = Network({'192.168.254.31': lan_mac})
        network.password_ok = '192.168.254.31'
        url, note = resolve(GYM_URL, network)
        self.assertIn('@192.168.254.31:554', url)
        self.assertIn(lan_mac, note)  # tells which MAC to add to .env

    def test_several_macs_any_one_is_enough(self):
        network = Network({'192.168.254.31': 'ec-71-db-b5-22-07'}, known={'192.168.254.31'})
        url, _ = resolve(GYM_URL, network, mac='EC:71:DB:B5:22:6, ec-71-db-b5-22-07')
        self.assertIn('@192.168.254.31:554', url)
        self.assertEqual(network.searches, 0)
        self.assertEqual(cf.camera_macs({'CCTV_2_MAC': 'EC:71:DB:B5:22:6, ec-71-db-b5-22-07'}),
                         {'cctv_2': 'ec-71-db-b5-22-06,ec-71-db-b5-22-07'})

    def test_a_missing_camera_note_says_where_to_type_the_ip(self):
        network = Network({})
        _, note = resolve(GYM_URL, network)
        self.assertIn('.env', note)


class PasswordTest(unittest.TestCase):
    def test_the_camera_accepts_its_password(self):
        camera = FakeCamera()
        self.assertTrue(cf.rtsp_accepts(GYM_URL, '192.168.254.31', ask=camera))
        self.assertTrue(camera.asked[1].startswith('Digest '))  # Digest preferred over Basic

    def test_digest_with_qop(self):
        self.assertTrue(cf.rtsp_accepts(GYM_URL, '192.168.254.31', ask=FakeCamera(qop='auth')))

    def test_another_camera_with_another_password_is_not_it(self):
        other = 'rtsp://admin:wrong@192.168.1.39:554/Preview_01_main'
        self.assertFalse(cf.rtsp_accepts(other, '192.168.254.31', ask=FakeCamera()))

    def test_a_device_that_is_not_a_camera(self):
        self.assertFalse(cf.rtsp_accepts(GYM_URL, '192.168.254.9', ask=lambda *a: (0, [])))

    def test_only_the_device_that_accepts_is_chosen(self):
        hosts = ['192.168.254.5', '192.168.254.31']
        found = cf.find_by_rtsp(GYM_URL, hosts=hosts, accepts=lambda url, ip: ip == '192.168.254.31')
        self.assertEqual(found, '192.168.254.31')
        self.assertEqual(cf.find_by_rtsp(GYM_URL, hosts=[], accepts=lambda u, i: True), '')


if __name__ == '__main__':
    unittest.main()
