"""One face gets one box, also while the member moves fast."""
import unittest

from face_matching import IdentityVote
from face_tracks import already_found, settle_overlaps

FACE = (355, 637, 441, 553)       # the two boxes of the screenshot of 2026-12-15
SAME_FACE = (335, 622, 420, 537)
NEIGHBOUR = (355, 770, 441, 686)


def track(number, box, seen, member_id=None, votes=(), first=0.0):
    vote = IdentityVote(window=10, required=3)
    vote.history.extend(votes)
    return {'id': number, 'box': box, 'aligned_box': box, 'first_seen': first, 'last_seen': seen,
            'member_id': member_id, 'vote': vote}


class AlreadyFoundTests(unittest.TestCase):
    def test_the_same_face_again(self):
        self.assertTrue(already_found(SAME_FACE, [FACE]))

    def test_only_a_piece_of_the_face(self):
        # Really found by the head search at the edge of an old head area.
        self.assertTrue(already_found((314, 676, 343, 648), [(236, 675, 324, 589), (236, 690, 350, 600)]))

    def test_the_person_next_to_them_is_someone_else(self):
        self.assertFalse(already_found(NEIGHBOUR, [FACE]))
        self.assertFalse(already_found(FACE, []))


class SettleOverlapsTests(unittest.TestCase):
    def test_the_name_stays_on_a_face_that_moved(self):
        named = track(1, FACE, 9.9, member_id=15)
        new = track(2, SAME_FACE, 10.0)
        kept = settle_overlaps([new, named], 10.0)
        self.assertEqual([t['id'] for t in kept], [1])
        self.assertEqual(kept[0]['box'], SAME_FACE)
        self.assertEqual(kept[0]['last_seen'], 10.0)
        self.assertFalse(kept[0]['hidden'])

    def test_someone_stepping_in_front_does_not_get_the_name(self):
        named = track(1, FACE, 9.9, member_id=15)
        for votes in ([(None, 1.0)], [(3, 1.0)]):  # checked: not a member, or another one
            stranger = track(2, SAME_FACE, 10.0, votes=votes)
            kept = settle_overlaps([named, stranger], 10.0)
            self.assertEqual([t['id'] for t in kept], [1, 2])
            self.assertIsNone(stranger['member_id'])
            self.assertTrue(named['hidden'])
            self.assertFalse(stranger['hidden'])

    def test_an_old_unknown_box_is_not_drawn_over_a_member(self):
        named = track(1, FACE, 10.0, member_id=15)
        old = track(2, SAME_FACE, 9.8)
        settle_overlaps([named, old], 10.0)
        self.assertTrue(old['hidden'])
        self.assertFalse(named['hidden'])

    def test_old_unknown_boxes_do_not_trail_behind_a_moving_face(self):
        # Found again 1.5 face widths further; also while this picture missed it.
        old, newer = track(1, FACE, 9.7), track(2, NEIGHBOUR, 9.9)
        settle_overlaps([old, newer], 10.0)
        self.assertTrue(old['hidden'])
        self.assertFalse(newer['hidden'])

    def test_a_named_box_is_not_left_behind_either(self):
        old = track(1, FACE, 9.7, member_id=15)
        newer = track(2, NEIGHBOUR, 10.0, first=9.9)  # appeared after the member was lost
        settle_overlaps([old, newer], 10.0)
        self.assertTrue(old['hidden'])

    def test_a_stranger_further_away_stays_on_screen(self):
        old, newer = track(1, (355, 937, 441, 853), 9.7), track(2, FACE, 10.0)
        settle_overlaps([old, newer], 10.0)
        self.assertFalse(old['hidden'])

    def test_two_people_side_by_side_both_stay(self):
        first, second = track(1, FACE, 9.9, member_id=15), track(2, NEIGHBOUR, 10.0)
        kept = settle_overlaps([first, second], 10.0)
        self.assertEqual(len(kept), 2)
        self.assertFalse(first['hidden'] or second['hidden'])


if __name__ == '__main__':
    unittest.main()
