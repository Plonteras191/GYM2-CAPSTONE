"""One face, one box on the Attendance Monitor.

A face is searched for in three ways: the whole picture, around each head the
skeleton shows, and a sweep for small faces. Someone moving fast has already
left the head area of a moment ago, so the second search found the same face
again. The detector also misses a moving face in some pictures, and its old
box stayed on screen next to the new one. Both showed two boxes on one person:
their name and "Unknown" (2026-12-15).
"""

from camera_tracking import box_iou

# Overlap (IoU) from which two boxes are the same face. The same limit the
# engine uses to follow a face from one picture to the next.
SAME_FACE_IOU = 0.30
# An old box is left out when a newer face is this near (in face
# widths): how far a face can move between two pictures it is found in.
TRAIL_WIDTHS = 2.0


def _holds_centre(box, other):
    top, right, bottom, left = box
    return (left <= (other[1] + other[3]) / 2 <= right
            and top <= (other[0] + other[2]) / 2 <= bottom)


def already_found(box, found):
    """True if `box` is a face that is already in `found` (this picture)."""
    return any(
        box_iou(box, other) > SAME_FACE_IOU or _holds_centre(box, other) or _holds_centre(other, box)
        for other in found
    )


def _left_behind(old, newer):
    """True if the box `old` is where the face of `newer` was a moment ago."""
    if box_iou(old['box'], newer['box']) > 0:
        return True
    if old.get('member_id') is not None and newer['first_seen'] <= old['last_seen']:
        # Both were in view together: two people. A member missed for one
        # picture stays on screen next to the other person.
        return False
    top, right, bottom, left = old['box']
    n_top, n_right, n_bottom, n_left = newer['box']
    across = (left + right - n_left - n_right) / 2
    down = (top + bottom - n_top - n_bottom) / 2
    width = max(right - left, n_right - n_left)
    return (across ** 2 + down ** 2) ** 0.5 <= TRAIL_WIDTHS * width


def settle_overlaps(tracks, now):
    """Leave one visible track per face; returns the tracks to keep.

    A track not seen in this picture stays a moment in case its face comes
    back. When its box is on a face that IS seen:
    - the one seen is brand new (no check has said anything else): the named
      track takes its place, so the name stays on the face;
    - otherwise the one seen stands (it may be someone who stepped in front).
    A box left behind by a face found more recently is kept for matching but
    marked `hidden`, so it is not drawn.
    """
    kept = list(tracks)
    for old in [track for track in tracks if track['last_seen'] < now]:
        for seen in [track for track in kept if track['last_seen'] == now]:
            if box_iou(old['box'], seen['box']) <= SAME_FACE_IOU:
                continue
            member_id = old.get('member_id')
            if member_id is not None and seen.get('member_id') is None and all(
                voted == member_id for voted, _ in seen['vote'].history
            ):
                old.update({'box': seen['box'], 'aligned_box': seen['aligned_box'], 'last_seen': now})
                # By identity: tracks hold values that cannot be compared.
                kept = [track for track in kept if track is not seen]
            break
    for old in kept:
        old['hidden'] = old['last_seen'] < now and any(
            newer['last_seen'] > old['last_seen'] and _left_behind(old, newer) for newer in kept
        )
    return kept
