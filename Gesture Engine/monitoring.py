"""Who the Gesture Monitor watches.

Only members with an active with-coach membership AND an exercise in today's
plan that the camera checks or can name are monitored (skeleton, exercise
check, workout log). Laravel reports the membership as `workout_eligible`
(Membership::scopeActiveWithCoach). Since 2026-12-13 a recognized member
without that (no coach membership, or no plan today) gets nothing on the
Gesture Monitor: no skeleton, no box, no tag, and never the one-person turn.
A body whose face is not recognized yet still gets "Identifying...".

Exercises are checked for one person at a time (FocusLock): the CPU-only
laptop cannot check several bodies reliably, and attendance needs most of it.
"""

IDENTIFYING = 'identifying'   # body tracked, face not recognized yet
EXCLUDED = 'excluded'         # recognized member without an active coach membership or a plan today
MONITORED = 'monitored'       # recognized member with an active coach membership and a plan today
WAITING_TURN = 'waiting_turn' # monitored, but another member is being checked


def subscription_tag(status):
    """Text added after a member's name on the Security Monitor.

    A paused member keeps their days, so staff are told it is paused instead
    of being asked to renew it.
    """
    return {'expired': ' - RENEW', 'paused': ' - PAUSED'}.get(status, '')


def monitoring_status(member_id, workout_eligible, has_plan=True):
    """has_plan: today's plan has an exercise the camera checks or can name."""
    if member_id is None:
        return IDENTIFYING
    return MONITORED if workout_eligible and has_plan else EXCLUDED


# The website fills its video box, which hides a little of the left and right
# of the picture (about 6% each side on a desktop).
CROPPED_SIDE = 0.07
# Longer lists of exercises do not fit over the video.
NAMES_MAX_CHARACTERS = 45


def exercise_names(exercises):
    """The exercises a member can do now, short enough for the caption.

    A 30-day plan has up to 7 exercises a day: naming them all ran off both
    sides of the video (2026-12-15). The website lists them beside it.
    """
    exercises = sorted(exercises)
    names = ' OR '.join(exercises)
    if len(exercises) < 2 or len(names) <= NAMES_MAX_CHARACTERS:
        return names
    return f"ONE OF YOUR {len(exercises)} EXERCISES"


def caption_left(wanted, caption_width, frame_width):
    """Left edge for a caption, away from the sides the website hides."""
    margin = int(frame_width * CROPPED_SIDE)
    if caption_width > frame_width - 2 * margin:
        return max(0, (frame_width - caption_width) // 2)
    return min(max(margin, wanted), frame_width - margin - caption_width)


class FocusLock:
    """Picks the one member whose exercises are checked, and keeps them.

    The focus stays on the same member while they are in view, and for
    `release_seconds` after they leave it (a member who steps out briefly or
    is hidden for a moment keeps their turn). Then the next member is chosen:
    one with an exercise today that the camera marks done first (not only
    one it names for the coach), then the one closest to the camera (largest
    body).
    """

    def __init__(self, release_seconds=3.0):
        self.release_seconds = float(release_seconds)
        self.member_id = None
        self.last_seen = None

    def choose(self, candidates, now):
        """Return the member id to check, or None.

        candidates: (member_id, camera_marks_done, body_area) for every
        monitored member in view this frame.
        """
        in_view = {member_id for member_id, _, _ in candidates}
        if self.member_id is not None:
            if self.member_id in in_view:
                self.last_seen = now
                return self.member_id
            if now - self.last_seen < self.release_seconds:
                return self.member_id
        if not candidates:
            self.member_id = None
            self.last_seen = None
            return None
        member_id, _, _ = max(candidates, key=lambda c: (bool(c[1]), float(c[2])))
        self.member_id = member_id
        self.last_seen = now
        return member_id
