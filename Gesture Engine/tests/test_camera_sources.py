"""Only the cameras set up in .env are offered, each with its own name."""

import os
import sys
import unittest

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))

import camera_sources as cs  # noqa: E402

GYM = {
    'CCTV_2_URL': 'rtsp://user:pass@192.168.1.39:554/Preview_01_main',
    'CCTV_2_LABEL': 'Reolink CCTV',
    'WEBCAM_LABEL': 'Laptop Webcam',
    'CAMERA_SOURCE': 'cctv_2',
}


class CameraSourcesTest(unittest.TestCase):
    def test_only_the_cameras_that_are_set_up_are_offered(self):
        self.assertEqual(cs.available_sources(GYM), ['cctv_2', 'webcam'])

    def test_each_camera_has_the_name_from_the_settings(self):
        self.assertEqual(cs.source_labels(GYM), {'cctv_2': 'Reolink CCTV', 'webcam': 'Laptop Webcam'})

    def test_a_camera_without_a_name_gets_a_plain_one(self):
        env = {'CCTV_URL': 'rtsp://a', 'PHONE_CAMERA_URL': 'rtsp://b'}
        self.assertEqual(cs.source_labels(env), {'cctv': 'CCTV 1', 'webcam': 'Webcam', 'phone': 'Phone camera'})

    def test_the_phone_is_only_offered_when_its_address_is_set(self):
        self.assertNotIn('phone', cs.available_sources({}))
        self.assertIn('phone', cs.available_sources({'PHONE_CAMERA_URL': 'rtsp://192.168.1.55:8554/live'}))

    def test_an_empty_or_blank_address_is_not_set_up(self):
        self.assertEqual(cs.available_sources({'CCTV_URL': '   ', 'CCTV_2_URL': ''}), ['webcam'])

    def test_the_webcam_can_be_hidden(self):
        self.assertEqual(cs.available_sources({**GYM, 'WEBCAM_ENABLED': 'false'}), ['cctv_2'])

    def test_the_starting_camera_must_be_offered(self):
        self.assertEqual(cs.starting_source(GYM), 'cctv_2')
        self.assertEqual(cs.starting_source({**GYM, 'CAMERA_SOURCE': 'phone'}), 'cctv_2')  # no phone: first offered
        self.assertEqual(cs.starting_source({'CAMERA_SOURCE': 'CCTV_2'}), 'webcam')  # no CCTV set up


if __name__ == '__main__':
    unittest.main()
