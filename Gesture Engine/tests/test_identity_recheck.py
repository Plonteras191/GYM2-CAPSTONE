"""Someone stepping into a member's spot is not counted as the member (2026-12-10).

A body seen again after a moment out of sight keeps the member's name
without the face only when nobody else could be that body. A face whose name
is only carried over from a face just lost nearby (not checked yet) does not
name a body.
"""

import os
import random
import sys
import unittest
from types import SimpleNamespace
from unittest import mock

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))

import camera_tracking  # noqa: E402
from camera_tracking import body_match_score, boxes_overlap, recheck_needed  # noqa: E402
import gesture_engine as ge  # noqa: E402  (importing opens no camera and starts no thread)

WIDTH, HEIGHT = 640, 480
MEMBER = 42

# (top, right, bottom, left) boxes in a 640x480 picture.
MIDDLE = (100, 380, 400, 260)
NEAR = (110, 400, 400, 280)    # someone right next to it
FAR = (100, 620, 400, 500)     # someone across the room
LEFT_EDGE = (100, 120, 400, 0)


def named(box, member_id=MEMBER):
    return {'id': 1, 'box': box, 'member_id': member_id, 'name': 'Member One', 'workout_eligible': True}


class RecheckRuleTests(unittest.TestCase):
    def needed(self, track, box=MIDDLE, unseen=1.0, missed=10, face_member=None, others=()):
        return recheck_needed(track, box, unseen, missed, face_member, list(others), WIDTH, HEIGHT)

    def test_member_alone_keeps_the_name(self):
        self.assertFalse(self.needed(named(MIDDLE), others=[FAR]))

    def test_someone_near_means_the_face_is_needed(self):
        self.assertTrue(self.needed(named(MIDDLE), others=[NEAR]))

    def test_someone_near_the_old_spot_counts_too(self):
        # The member could be that other person.
        old_spot = (100, 440, 400, 320)
        self.assertTrue(self.needed(named(old_spot), box=MIDDLE, others=[(100, 520, 400, 400)]))

    def test_the_members_face_keeps_the_name(self):
        self.assertFalse(self.needed(named(MIDDLE), face_member=MEMBER, others=[NEAR]))

    def test_another_members_face_does_not(self):
        self.assertTrue(self.needed(named(MIDDLE), face_member=7, others=[NEAR]))

    def test_edge_of_the_picture_means_the_face_is_needed(self):
        self.assertTrue(self.needed(named(LEFT_EDGE), box=LEFT_EDGE))

    def test_bottom_edge_too(self):
        self.assertTrue(self.needed(named(MIDDLE), box=(100, 380, HEIGHT, 260)))

    def test_short_moment_is_not_checked(self):
        self.assertFalse(self.needed(named(MIDDLE), unseen=0.3, others=[NEAR]))

    def test_slow_engine_is_not_out_of_sight(self):
        # No skeleton check ran in between: the camera did not look away.
        self.assertFalse(self.needed(named(MIDDLE), missed=1, others=[NEAR]))

    def test_body_without_a_name_is_not_checked(self):
        self.assertFalse(self.needed(named(MIDDLE, member_id=None), others=[NEAR]))

    def test_zero_turns_it_off(self):
        with mock.patch.object(camera_tracking, 'IDENTITY_RECHECK_SECONDS', 0):
            self.assertFalse(self.needed(named(MIDDLE), others=[NEAR]))


def old_match_score(box, old_box):
    """The body matching test as it was written inside the engine."""
    top, right, bottom, left = box
    center_x, center_y = (left + right) // 2, (top + bottom) // 2
    old_center_x = (old_box[1] + old_box[3]) // 2
    old_center_y = (old_box[0] + old_box[2]) // 2
    distance = ((center_x - old_center_x) ** 2 + (center_y - old_center_y) ** 2) ** 0.5
    iou = ge.compute_iou(box, old_box)
    if iou > 0.1 or distance < max(45, (right - left) * 0.25):
        return iou if iou > 0.1 else 1.0 / (1.0 + distance)
    return None


def old_boxes_overlap(box_a, box_b, min_iou=0.15):
    top = max(box_a[0], box_b[0])
    left = max(box_a[3], box_b[3])
    bottom = min(box_a[2], box_b[2])
    right = min(box_a[1], box_b[1])
    if bottom <= top or right <= left:
        return False
    intersection = (bottom - top) * (right - left)
    area_a = (box_a[2] - box_a[0]) * (box_a[1] - box_a[3])
    area_b = (box_b[2] - box_b[0]) * (box_b[1] - box_b[3])
    union = area_a + area_b - intersection
    return union > 0 and intersection / union >= min_iou


class SameMatchingAsBeforeTests(unittest.TestCase):
    def random_box(self, rng):
        top, left = rng.randint(0, 400), rng.randint(0, 560)
        return (top, left + rng.randint(1, 300), top + rng.randint(1, 300), left)

    def test_body_matching_unchanged(self):
        rng = random.Random(7)
        for _ in range(5000):
            box, old_box = self.random_box(rng), self.random_box(rng)
            self.assertEqual(body_match_score(box, old_box), old_match_score(box, old_box))

    def test_overlap_test_unchanged(self):
        rng = random.Random(11)
        for _ in range(5000):
            box_a, box_b = self.random_box(rng), self.random_box(rng)
            self.assertEqual(boxes_overlap(box_a, box_b), old_boxes_overlap(box_a, box_b))


def body(center_x):
    """33 pose landmarks of a person standing at center_x (0-1 across)."""
    points = []
    for index in range(33):
        if index == 0:        # nose
            x, y = center_x, 0.2
        elif index <= 10:     # eyes, ears, mouth
            x, y = center_x + (0.01 if index % 2 else -0.01), 0.19
        elif index <= 22:     # shoulders, arms, hands
            x, y = center_x + (0.08 if index % 2 else -0.08), 0.35
        else:                 # hips, legs, feet
            x, y = center_x + (0.05 if index % 2 else -0.05), 0.55 + (index - 23) * 0.025
        points.append(SimpleNamespace(x=x, y=y, z=0.0, visibility=0.9))
    return points


def face_of(center_x, confirmed=True):
    middle = int(center_x * WIDTH)
    return {
        'id': 1, 'box': (71, middle + 25, 121, middle - 25),
        'name': 'Member One', 'member_id': MEMBER, 'workout_eligible': True,
        'confirmed': confirmed,
    }


# Another person walking up to the middle of the picture.
WALK_UP = (0.85, 0.80, 0.75, 0.70, 0.65, 0.60)


class SteppingIntoTheSpotTests(unittest.TestCase):
    def setUp(self):
        self.saved = (ge.pose_tracks, ge.next_pose_track_id)
        ge.pose_tracks, ge.next_pose_track_id = [], 1
        self.now = 100.0

    def tearDown(self):
        ge.pose_tracks, ge.next_pose_track_id = self.saved

    def check(self, bodies, faces=()):
        """One skeleton check, 0.1 s after the last one."""
        self.now += 0.1
        with mock.patch('builtins.print'):
            return ge.associate_poses_with_people(
                [body(x) for x in bodies], list(faces), WIDTH, HEIGHT, self.now,
            )

    def name_member(self, center_x):
        for _ in range(3):
            people = self.check([center_x], [face_of(center_x)])
        self.assertEqual(people[0]['member_id'], MEMBER)

    def member_out_of_sight_while_someone_walks_up(self):
        self.name_member(0.5)
        for center_x in WALK_UP:
            people = self.check([center_x])
            self.assertIsNone(people[0]['member_id'])

    def test_person_stepping_into_the_members_spot_is_not_the_member(self):
        self.member_out_of_sight_while_someone_walks_up()
        people = self.check([0.5])  # exactly where the member was
        self.assertIsNone(people[0]['member_id'])

    def test_without_the_recheck_they_got_the_members_name(self):
        # The weak spot this fixes: the same steps named them as the member.
        with mock.patch.object(camera_tracking, 'IDENTITY_RECHECK_SECONDS', 0):
            self.member_out_of_sight_while_someone_walks_up()
            people = self.check([0.5])
        self.assertEqual(people[0]['member_id'], MEMBER)

    def test_member_coming_back_with_their_face_keeps_the_name(self):
        self.member_out_of_sight_while_someone_walks_up()
        people = self.check([0.5, 0.6], [face_of(0.5)])
        self.assertEqual([person['member_id'] for person in people], [MEMBER, None])

    def test_a_carried_over_face_name_is_not_the_members_face(self):
        # The new face where the member's face was lost shows their name
        # until it is checked; that is not proof it is them.
        self.member_out_of_sight_while_someone_walks_up()
        people = self.check([0.5], [face_of(0.5, confirmed=False)])
        self.assertIsNone(people[0]['member_id'])

    def test_member_alone_keeps_the_name_after_a_moment_out_of_sight(self):
        self.name_member(0.5)
        for _ in range(8):
            self.check([])  # the camera misses them for 0.8 s
        people = self.check([0.5])  # face turned away
        self.assertEqual(people[0]['member_id'], MEMBER)

    def test_person_walking_in_where_the_member_walked_out_is_not_the_member(self):
        self.name_member(0.06)  # at the left edge of the picture
        for _ in range(8):
            self.check([])
        people = self.check([0.06])
        self.assertIsNone(people[0]['member_id'])

    def test_a_face_not_checked_yet_does_not_name_a_body(self):
        people = self.check([0.5], [face_of(0.5, confirmed=False)])
        self.assertIsNone(people[0]['member_id'])
        people = self.check([0.5], [face_of(0.5)])
        self.assertEqual(people[0]['member_id'], MEMBER)


if __name__ == '__main__':
    unittest.main()
