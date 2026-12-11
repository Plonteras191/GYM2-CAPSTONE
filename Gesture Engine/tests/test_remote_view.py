"""Watching the live video from any device (remote_view.py, 2026-12-11)."""

import os
import sys
import time
import unittest
from unittest import mock

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))

import remote_view  # noqa: E402
from remote_view import (came_through_tunnel, find_cloudflared, find_tunnel_url, remote_view_enabled,  # noqa: E402
                         remote_view_fps, sign_view_ticket, view_ticket_valid)
import gesture_engine as ge  # noqa: E402  (importing opens no camera and starts no thread)

TUNNEL = {'Cf-Connecting-Ip': '203.0.113.5', 'X-Forwarded-For': '203.0.113.5'}


class WhereTheRequestComesFromTests(unittest.TestCase):
    def test_the_gym_laptop_itself(self):
        self.assertFalse(came_through_tunnel('127.0.0.1', '127.0.0.1:5000', {}))
        self.assertFalse(came_through_tunnel('127.0.0.1', 'localhost:5000', {}))
        self.assertFalse(came_through_tunnel('::1', '[::1]:5000', {}))

    def test_through_the_tunnel(self):
        # cloudflared connects from this laptop, but adds proxy headers and keeps its own host name.
        self.assertTrue(came_through_tunnel('127.0.0.1', '127.0.0.1:5000', TUNNEL))
        self.assertTrue(came_through_tunnel('127.0.0.1', 'some-words-here.trycloudflare.com', {}))

    def test_another_device_on_the_network(self):
        self.assertTrue(came_through_tunnel('192.168.1.20', '192.168.1.5:5000', {}))


class ViewTicketTests(unittest.TestCase):
    def test_same_ticket_as_the_backend(self):
        # Made by PHP: hash_hmac('sha256', 'remote-view:1765400000', 'test-secret')
        self.assertEqual(sign_view_ticket(1765400000, 'test-secret'),
                         '1765400000.b7b395d3de2cd792cf4af384b250714a9950f73f93904ed43c5831f742c4b862')

    def test_a_fresh_ticket_is_accepted(self):
        now = 1_800_000_000
        self.assertTrue(view_ticket_valid(sign_view_ticket(now + 3600, 's'), 's', now))

    def test_an_expired_ticket_is_refused_after_the_clock_slack(self):
        now = 1_800_000_000
        ticket = sign_view_ticket(now, 's')
        self.assertTrue(view_ticket_valid(ticket, 's', now + remote_view.TICKET_CLOCK_SLACK_SECONDS - 1))
        self.assertFalse(view_ticket_valid(ticket, 's', now + remote_view.TICKET_CLOCK_SLACK_SECONDS))

    def test_forged_or_broken_tickets_are_refused(self):
        now = 1_800_000_000
        good = sign_view_ticket(now + 3600, 's')
        expires, _, signature = good.partition('.')
        self.assertFalse(view_ticket_valid(sign_view_ticket(now + 3600, 'other'), 's', now))
        self.assertFalse(view_ticket_valid(f'{int(expires) + 999999}.{signature}', 's', now))
        for bad in ('', None, 'abc', '123', '123.', '.abc', 'x.y', good + 'x'):
            self.assertFalse(view_ticket_valid(bad, 's', now), bad)

    def test_no_secret_means_no_remote_viewing(self):
        self.assertFalse(view_ticket_valid(sign_view_ticket(1_800_003_600, ''), '', 1_800_000_000))


class TunnelSetupTests(unittest.TestCase):
    def test_reads_the_address_cloudflared_prints(self):
        line = '2026-12-11T02:00:00Z INF |  https://quiet-river-blue-moon.trycloudflare.com    |'
        self.assertEqual(find_tunnel_url(line), 'https://quiet-river-blue-moon.trycloudflare.com')
        self.assertIsNone(find_tunnel_url('INF Requesting new quick Tunnel on https://api.trycloudflare.com...'))
        self.assertIsNone(find_tunnel_url('INF Starting metrics server on 127.0.0.1:20241/metrics'))

    def test_off_unless_switched_on(self):
        self.assertFalse(remote_view_enabled({}))
        self.assertFalse(remote_view_enabled({'REMOTE_VIEW': 'false'}))
        self.assertTrue(remote_view_enabled({'REMOTE_VIEW': 'true'}))

    def test_frame_rate_for_remote_viewers(self):
        self.assertEqual(remote_view_fps({}), 8.0)
        self.assertEqual(remote_view_fps({'REMOTE_VIEW_FPS': '5'}), 5.0)
        self.assertEqual(remote_view_fps({'REMOTE_VIEW_FPS': 'fast'}), 8.0)
        self.assertEqual(remote_view_fps({'REMOTE_VIEW_FPS': '0'}), 1.0)

    def test_a_missing_cloudflared_is_reported_not_guessed(self):
        self.assertIsNone(find_cloudflared('.', {'CLOUDFLARED_PATH': r'C:\nowhere\cloudflared.exe'}))

    def test_the_engine_does_not_start_a_tunnel_unless_switched_on(self):
        with mock.patch.dict(os.environ, {'REMOTE_VIEW': 'false'}), \
                mock.patch.object(ge, 'QuickTunnel') as tunnel:
            ge.start_remote_view()
        tunnel.assert_not_called()


class EngineGateTests(unittest.TestCase):
    def setUp(self):
        self.client = ge.app.test_client()
        patcher = mock.patch.object(ge, 'AI_ENGINE_TOKEN', 'engine-secret')
        patcher.start()
        self.addCleanup(patcher.stop)

    def ticket(self, seconds=3600):
        return sign_view_ticket(int(time.time()) + seconds, 'engine-secret')

    def test_the_gym_laptop_needs_no_ticket(self):
        self.assertEqual(self.client.get('/camera_status').status_code, 200)

    def test_through_the_tunnel_a_ticket_is_needed(self):
        self.assertEqual(self.client.get('/camera_status', headers=TUNNEL).status_code, 401)
        self.assertEqual(self.client.get('/security_feed', headers=TUNNEL).status_code, 401)
        self.assertEqual(self.client.get('/camera_status?ticket=1.abc', headers=TUNNEL).status_code, 401)
        self.assertEqual(self.client.get(f'/camera_status?ticket={self.ticket(-3600)}', headers=TUNNEL).status_code, 401)
        self.assertEqual(self.client.get(f'/camera_status?ticket={self.ticket()}', headers=TUNNEL).status_code, 200)

    def test_control_buttons_still_check_the_admin_login(self):
        self.assertEqual(self.client.post('/switch_camera', json={'source': 'nope'}, headers=TUNNEL).status_code, 401)
        with mock.patch.object(ge, '_is_valid_admin_token', return_value=True):
            response = self.client.post('/switch_camera', json={'source': 'nope'},
                                        headers={**TUNNEL, 'Authorization': 'Bearer admin-token'})
        self.assertEqual(response.status_code, 400)  # reached the button: "Invalid or unavailable camera source"

    def test_browser_pre_checks_pass(self):
        response = self.client.options('/switch_camera', headers={**TUNNEL, 'Origin': 'https://example.com',
                                                                  'Access-Control-Request-Method': 'POST'})
        self.assertNotEqual(response.status_code, 401)

    def test_remote_viewers_get_fewer_frames(self):
        local = {'REMOTE_ADDR': '127.0.0.1'}  # as the real server sets it
        with ge.app.test_request_context('/security_feed', environ_base=local):
            self.assertIsNone(ge._viewer_max_fps())
        with ge.app.test_request_context('/security_feed', headers=TUNNEL, environ_base=local):
            self.assertEqual(ge._viewer_max_fps(), remote_view_fps())


class HeartbeatAddressTests(unittest.TestCase):
    def test_the_heartbeat_sends_the_tunnel_address(self):
        class Tunnel:
            public_url = 'https://quiet-river-blue-moon.trycloudflare.com'

        with mock.patch.object(ge, 'remote_tunnel', Tunnel()), \
                mock.patch.object(ge.requests, 'post', return_value=mock.Mock(status_code=200, headers={})) as post:
            ge.send_heartbeat()
        self.assertEqual(post.call_args.kwargs['json']['public_url'], Tunnel.public_url)

    def test_no_address_without_a_tunnel(self):
        with mock.patch.object(ge, 'remote_tunnel', None), \
                mock.patch.object(ge.requests, 'post', return_value=mock.Mock(status_code=200, headers={})) as post:
            ge.send_heartbeat()
        self.assertIsNone(post.call_args.kwargs['json']['public_url'])


if __name__ == '__main__':
    unittest.main()
