"""Faces load on their own once Laravel is reachable (item: engine started first)."""

import os
import sys
import unittest
from unittest import mock

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))

import gesture_engine as ge  # noqa: E402  (importing opens no camera and starts no thread)

MEMBERS = [{'id': 1, 'name': 'Ana', 'subscription_status': 'active', 'face_image': 'a.jpg'}]


class FakeResponse:
    def raise_for_status(self):
        pass

    def json(self):
        return MEMBERS


class FaceSyncRetryTest(unittest.TestCase):
    def setUp(self):
        self.saved_signature = ge.loaded_faces_signature

    def tearDown(self):
        ge.loaded_faces_signature = self.saved_signature

    def started_loads(self):
        with mock.patch.object(ge.requests, 'get', return_value=FakeResponse()), \
                mock.patch.object(ge.threading, 'Thread') as thread:
            ge.refresh_member_subscriptions()
        return [call.kwargs.get('target') for call in thread.call_args_list]

    def test_faces_that_never_loaded_are_loaded_when_laravel_answers(self):
        ge.loaded_faces_signature = None
        self.assertEqual(self.started_loads(), [ge.load_registered_faces])

    def test_nothing_is_reloaded_when_the_faces_are_current(self):
        ge.loaded_faces_signature = ge.faces_signature(MEMBERS)
        self.assertEqual(self.started_loads(), [])

    def test_a_changed_member_list_reloads_the_faces(self):
        ge.loaded_faces_signature = ge.faces_signature([])
        self.assertEqual(self.started_loads(), [ge.load_registered_faces])

    def test_no_second_load_while_one_is_running(self):
        ge.loaded_faces_signature = None
        with ge.face_db_reload_lock:
            self.assertEqual(self.started_loads(), [])

    def test_laravel_still_down_changes_nothing(self):
        ge.loaded_faces_signature = None
        with mock.patch.object(ge.requests, 'get', side_effect=ge.requests.ConnectionError('refused')), \
                mock.patch.object(ge.threading, 'Thread') as thread:
            ge.refresh_member_subscriptions()
        thread.assert_not_called()


if __name__ == '__main__':
    unittest.main()
