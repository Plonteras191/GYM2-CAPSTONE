"""Keep a recognized member's name on their tracked body.

Faces are only recognizable up close, but bodies (pose tracks) are tracked
much farther away. Once a face confirms who a body is, the body keeps that
name while it stays tracked, so members stay named when they train away from
the camera. A clothing-colour check (torso HSV histogram) drops the name if
the tracked body no longer looks like the person the face confirmed, e.g.
after two people cross paths. A body seen again after a moment out of sight
must show the face again when someone else could have stepped into its spot
(recheck_needed).
"""

import os

import cv2
import numpy as np


def _env_seconds(name, default):
    try:
        return float(os.getenv(name, default))
    except (TypeError, ValueError):
        print(f"[WARNING] Invalid {name}; using default {default}.")
        return float(default)


# How long a body keeps its name without the face being seen again.
IDENTITY_MAX_UNCONFIRMED = float(os.getenv('IDENTITY_MAX_UNCONFIRMED', '120'))
# A named body seen again after at least this many seconds out of sight must
# show the member's face again, unless nobody else could be that body (see
# recheck_needed). 0 = off.
IDENTITY_RECHECK_SECONDS = _env_seconds('IDENTITY_RECHECK_SECONDS', '0.5')
# Skeleton checks that must have missed the body too, so a moment when the
# engine was slow (no checks at all) does not count as out of sight.
RECHECK_MIN_MISSED = 2
# Bhattacharyya distance (0 = identical, 1 = completely different).
APPEARANCE_MAX_DISTANCE = 0.55
# Stricter limit right after the body overlapped another person.
APPEARANCE_MAX_DISTANCE_AFTER_OVERLAP = 0.35
APPEARANCE_CHECK_INTERVAL = 1.0
# Torso tilt from vertical (degrees) above which the shirt is not measured.
# Lying or horizontal (bench exercises), the area
# between shoulders and hips is a thin strip of side, arm and floor that
# looks nothing like the shirt seen standing, so the clothing check dropped
# the member's name on every repetition (2026-11-29).
CLOTHING_MAX_TILT = 45.0

_TORSO = (11, 12, 24, 23)  # shoulders and hips (MediaPipe indices)
_MIN_VISIBILITY = 0.5


def torso_histogram(frame_bgr, landmarks):
    """Hue/saturation histogram of the shirt area, or None if not usable.

    None when the torso is hidden or the body is lying or horizontal (see
    CLOTHING_MAX_TILT); the clothing check is then skipped and the name is
    kept. Brightness is ignored so moving between lit and darker parts of
    the gym changes the signature less.
    """
    height, width = frame_bgr.shape[:2]
    points = []
    for index in _TORSO:
        point = landmarks[index]
        visibility = getattr(point, 'visibility', None)
        if visibility is not None and visibility < _MIN_VISIBILITY:
            return None
        if point.x is None or point.y is None:
            return None
        points.append((point.x * width, point.y * height))

    shoulders = np.mean(points[:2], axis=0)
    hips = np.mean(points[2:], axis=0)
    dx, dy = np.abs(shoulders - hips)
    if np.degrees(np.arctan2(dx, dy)) > CLOTHING_MAX_TILT:
        return None

    xs, ys = zip(*points)
    left, right = int(max(0, min(xs))), int(min(width, max(xs)))
    top, bottom = int(max(0, min(ys))), int(min(height, max(ys)))
    # Shrink inward so arms and background at the edges are excluded.
    margin_x, margin_y = (right - left) // 6, (bottom - top) // 8
    left, right = left + margin_x, right - margin_x
    top, bottom = top + margin_y, bottom - margin_y
    if right - left < 6 or bottom - top < 6:
        return None

    hsv = cv2.cvtColor(frame_bgr[top:bottom, left:right], cv2.COLOR_BGR2HSV)
    histogram = cv2.calcHist([hsv], [0, 1], None, [16, 8], [0, 180, 0, 256])
    cv2.normalize(histogram, histogram)
    return histogram


def appearance_distance(first, second):
    return float(cv2.compareHist(first, second, cv2.HISTCMP_BHATTACHARYYA))


def _clear_identity(track, reason=None):
    if reason and track.get('member_id') is not None:
        # In the engine log, so a member going back to "Identifying..." can
        # be explained.
        print(f"[GESTURE] {track.get('name')}: name dropped from body {track.get('id')} ({reason}).")
    track['member_id'] = None
    track['name'] = 'Unknown'
    track['workout_eligible'] = False
    track.pop('appearance_ref', None)
    track['overlapped'] = False


clear_identity = _clear_identity


def duplicate_identity_losers(candidates):
    """One member, one person: which tracks must drop a shared name.

    candidates: (key, member_id, rank) for every track holding a member's
    name, where a higher rank is stronger evidence (e.g. (face seen on it
    right now, time the face last confirmed it)). For each member held by
    more than one track, the highest-ranked keeps the name; the keys of the
    others are returned, so they go back to "Identifying...".

    Without this, a body kept a member's name from memory (up to
    IDENTITY_MAX_UNCONFIRMED) while the member's face was seen on another
    body, and the Gesture Monitor showed two people with the same name
    (2026-11-20).
    """
    best = {}
    for key, member_id, rank in candidates:
        if member_id is None:
            continue
        if member_id not in best or rank > best[member_id][1]:
            best[member_id] = (key, rank)
    return {key for key, member_id, _ in candidates
            if member_id is not None and best[member_id][0] != key}


def update_pose_track_identity(track, face, now, appearance=None, overlapped=False):
    """Update a pose track's identity; returns (name, member_id, eligible).

    face: the recognized face matched to this body this frame, or None.
    appearance: torso_histogram() for this body this frame, or None.
    overlapped: True if this body overlaps another body this frame.
    """
    if face is not None and face.get('member_id') is not None:
        track['member_id'] = face['member_id']
        track['name'] = face['name']
        track['workout_eligible'] = bool(face.get('workout_eligible', False))
        track['identity_seen'] = now
        track['overlapped'] = False
        if appearance is not None:
            track['appearance_ref'] = appearance
            track['appearance_checked'] = now
    elif track.get('member_id') is not None:
        if overlapped:
            track['overlapped'] = True

        if now - track.get('identity_seen', float('-inf')) > IDENTITY_MAX_UNCONFIRMED:
            _clear_identity(track, f"face not seen for {IDENTITY_MAX_UNCONFIRMED:.0f} s")
        elif track.get('overlapped') and (appearance is None or track.get('appearance_ref') is None):
            # Bodies crossed and we cannot tell them apart by clothing:
            # safer to wait for the face than to risk a swapped name.
            if not overlapped:
                _clear_identity(track, "crossed another person; clothing could not be checked")
        elif (
            appearance is not None
            and track.get('appearance_ref') is not None
            and (track.get('overlapped') or now - track.get('appearance_checked', 0.0) >= APPEARANCE_CHECK_INTERVAL)
            and not overlapped
        ):
            limit = APPEARANCE_MAX_DISTANCE_AFTER_OVERLAP if track.get('overlapped') else APPEARANCE_MAX_DISTANCE
            track['appearance_checked'] = now
            distance = appearance_distance(track['appearance_ref'], appearance)
            if distance > limit:
                _clear_identity(track, f"clothing looks different, {distance:.2f} > {limit}")
            else:
                track['overlapped'] = False

    if track.get('member_id') is None:
        track['name'] = 'Unknown'
        track['workout_eligible'] = False
    return track['name'], track['member_id'], track.get('workout_eligible', False)


def box_iou(box_a, box_b):
    """Intersection over union of two (top, right, bottom, left) boxes."""
    top = max(box_a[0], box_b[0])
    left = max(box_a[3], box_b[3])
    bottom = min(box_a[2], box_b[2])
    right = min(box_a[1], box_b[1])
    if bottom <= top or right <= left:
        return 0.0
    intersection = (bottom - top) * (right - left)
    area_a = (box_a[2] - box_a[0]) * (box_a[1] - box_a[3])
    area_b = (box_b[2] - box_b[0]) * (box_b[1] - box_b[3])
    union = area_a + area_b - intersection
    return intersection / union if union > 0 else 0.0


def boxes_overlap(box_a, box_b, min_iou=0.15):
    """True if two (top, right, bottom, left) boxes overlap noticeably."""
    iou = box_iou(box_a, box_b)
    return iou > 0 and iou >= min_iou


def body_match_score(box, old_box):
    """How well a body continues a tracked body's last box; None if too far.

    Between two skeleton checks a person moves only a little: the boxes
    overlap (IoU over 0.1) or the centres are close (under 45 px or a
    quarter of the body's width). Higher is a better match.
    """
    top, right, bottom, left = box
    center_x, center_y = (left + right) // 2, (top + bottom) // 2
    old_center_x = (old_box[1] + old_box[3]) // 2
    old_center_y = (old_box[0] + old_box[2]) // 2
    distance = ((center_x - old_center_x) ** 2 + (center_y - old_center_y) ** 2) ** 0.5
    iou = box_iou(box, old_box)
    if iou > 0.1:
        return iou
    if distance < max(45, (right - left) * 0.25):
        return 1.0 / (1.0 + distance)
    return None


def at_picture_edge(box, frame_width, frame_height, margin=2):
    """True if a body box touches the left, right or bottom edge of the
    picture, where people walk into and out of view."""
    top, right, bottom, left = box
    return left <= margin or right >= frame_width - margin or bottom >= frame_height - margin


def recheck_needed(track, box, unseen, missed, face_member, other_boxes, frame_width, frame_height):
    """True if a named body seen again must show the member's face first.

    track: the tracked body, still holding its box from before it was lost.
    box: where the body is now. unseen: seconds since it was last seen;
    missed: skeleton checks since then. face_member: the member whose
    confirmed face is on the body right now, or None. other_boxes: the
    other bodies in view now and those seen in the last moments.

    While a member is out of sight, someone else can step into the same
    spot, and similar clothes pass the clothing check, so that person's
    exercise could be counted for the member (found 2026-12-10). Without
    the face, the name is kept only when nobody else could be this body:
    no other person near it (now or just before), and not at the edge of
    the picture, where people walk into and out of view. A member alone in
    the middle of the picture whom the camera misses for a moment keeps
    the name, as before.
    """
    if track.get('member_id') is None or IDENTITY_RECHECK_SECONDS <= 0:
        return False
    if unseen < IDENTITY_RECHECK_SECONDS or missed < RECHECK_MIN_MISSED:
        return False
    if face_member is not None and face_member == track['member_id']:
        return False
    old_box = track['box']
    if at_picture_edge(box, frame_width, frame_height) or at_picture_edge(old_box, frame_width, frame_height):
        return True
    return any(
        body_match_score(box, other) is not None or body_match_score(other, old_box) is not None
        for other in other_boxes
    )


def head_region(landmarks, frame_width, frame_height, scale=3.0):
    """Square region around the head from pose landmarks, or None.

    Sized from the ear-to-ear (or eye) span so it fits the face at any
    distance. Used to find faces too small for whole-frame face detection.
    """
    head_points = []
    for index in range(11):  # nose, eyes, ears, mouth
        point = landmarks[index]
        visibility = getattr(point, 'visibility', None)
        if point.x is None or point.y is None or (visibility is not None and visibility < 0.3):
            continue
        head_points.append((point.x * frame_width, point.y * frame_height))
    if len(head_points) < 3:
        return None
    xs, ys = np.array(head_points).T
    span = max(xs.max() - xs.min(), ys.max() - ys.min(), 4.0)
    side = span * scale
    center_x, center_y = xs.mean(), ys.mean()
    top = int(max(0, center_y - side / 2))
    left = int(max(0, center_x - side / 2))
    bottom = int(min(frame_height, center_y + side / 2))
    right = int(min(frame_width, center_x + side / 2))
    if bottom - top < 8 or right - left < 8:
        return None
    return (top, right, bottom, left)
