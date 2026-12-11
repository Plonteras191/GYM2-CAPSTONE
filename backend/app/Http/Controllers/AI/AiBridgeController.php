<?php

namespace App\Http\Controllers\AI;

use App\Http\Controllers\Controller;
use App\Http\Controllers\Tracking\WorkoutController;
use App\Models\Member\Member;
use App\Models\Tracking\WorkoutLog;
use App\Services\AttendanceService;
use App\Support\MemberMediaStorage;
use Carbon\Carbon;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\Cache;

/**
 * Routes called by the Python Gesture Engine (guarded by the ai.engine
 * middleware). Attendance logging lives in AttendanceController.
 */
class AiBridgeController extends Controller
{
    private const ASSIGNED_PREFIX = WorkoutController::ASSIGNED_PREFIX;

    /** The engine counts as running this long after its last heartbeat (it sends one every 30 s). */
    public const ENGINE_ONLINE_SECONDS = 120;
    // How long a ticket for watching the video from another device lasts.
    // The website asks for a new one when it runs out.
    public const REMOTE_VIEW_TICKET_SECONDS = 2 * 60 * 60;

    private const ENGINE_STATUS_KEY = 'ai_engine_status';

    /** Tells Python which face image belongs to which member. */
    public function memberFaces()
    {
        return Member::whereNotNull('enrolled_face_id')
            ->select('id', 'first_name', 'last_name', 'enrolled_face_id')
            ->withExists(['memberships as has_active_coach_membership' => function ($query) {
                $query->activeWithCoach();
            }])
            ->withExists(['memberships as has_active_membership' => function ($query) {
                $query->activeOn(Carbon::today()->toDateString());
            }])
            ->withExists(['memberships as has_paused_membership' => function ($query) {
                $query->where('status', \App\Models\Member\Membership::PAUSED);
            }])
            ->withExists('memberships as has_any_membership')
            ->get()
            ->map(function ($member) {
                return [
                    'id' => $member->id,
                    'name' => $member->first_name . ' ' . $member->last_name,
                    'image_file' => $member->enrolled_face_id,
                    'workout_eligible' => (bool) $member->has_active_coach_membership,
                    // Lets the Security Monitor flag members who need to renew.
                    'subscription_status' => match (true) {
                        (bool) $member->has_active_membership => 'active',
                        (bool) $member->has_paused_membership => 'paused',
                        (bool) $member->has_any_membership => 'expired',
                        default => 'none',
                    },
                ];
            });
    }

    /**
     * The member's enrolled face photo. The engine downloads it when the
     * backend is hosted elsewhere (Railway) and the file is not on its disk.
     */
    public function memberFace(Member $member, MemberMediaStorage $media)
    {
        $path = $media->facePath($member->enrolled_face_id);
        abort_if($path === null, 404, 'This member has no face photo.');

        return response()->file($path, ['Cache-Control' => 'private, no-store']);
    }

    /** Today's pending tasks for active members with a coach membership. */
    public function workoutPlans()
    {
        // Weekly plans repeat: create today's tasks if the daily job has not run.
        app(\App\Services\WorkoutPlanScheduler::class)->fillOncePerDay();

        return WorkoutLog::whereDate('date', Carbon::today())
            ->where('exercise', 'like', self::ASSIGNED_PREFIX . '%')
            ->whereHas('member', function ($query) {
                $query->where('status', 'Active')
                    ->whereHas('memberships', function ($membershipQuery) {
                        $membershipQuery->activeWithCoach();
                    });
            })
            ->get(['id', 'member_id', 'exercise', 'gesture_class', 'sets', 'reps', 'counted_reps']);
    }

    /**
     * The AI saw a member perform an exercise: verify a task or log it.
     *
     * For the exercises whose repetitions the camera counts, the engine
     * first sends progress (completed=false, counted_reps=N) while the
     * member is still working, and then a completed request once the
     * target sets x reps has been counted.
     */
    public function logWorkout(Request $request)
    {
        $request->validate([
            'member_id' => 'required|exists:members,id',
            'exercise' => 'required|string',
            'counted_reps' => 'nullable|integer|min:0|max:9999',
            'completed' => 'nullable|boolean',
        ]);
        $completed = $request->boolean('completed', true);
        $countedReps = $request->filled('counted_reps') ? (int) $request->input('counted_reps') : null;

        $isEligibleForAi = Member::whereKey($request->member_id)
            ->where('status', 'Active')
            ->whereHas('memberships', function ($query) {
                $query->activeWithCoach();
            })
            ->exists();

        if (!$isEligibleForAi) {
            return response()->json([
                'status' => 'ineligible',
                'message' => 'AI workout verification requires an active With Coach membership.',
            ], 403);
        }

        $exerciseName = strtoupper($request->exercise);
        $today = Carbon::today()->toDateString();

        // Check if there is a PENDING task assigned for this exercise today
        $assignedTasks = WorkoutLog::where('member_id', $request->member_id)
            ->where('date', $today)
            ->where('exercise', 'like', self::ASSIGNED_PREFIX . '%')
            ->where(function ($query) use ($exerciseName) {
                $query->where('gesture_class', $exerciseName)
                    ->orWhere(function ($legacyQuery) use ($exerciseName) {
                        $legacyQuery->whereNull('gesture_class')
                            ->where('exercise', self::ASSIGNED_PREFIX . $exerciseName);
                    });
            })
            ->get();

        if ($assignedTasks->count() > 1) {
            return response()->json([
                'status' => 'ambiguous',
                'message' => 'More than one assigned exercise matches this Gesture Engine class. Coach verification is required.',
            ], 409);
        }

        if (!$completed) {
            // Progress only: the camera is still counting repetitions. The
            // count never goes down, so a restarted engine cannot undo reps.
            $task = $assignedTasks->first();
            if (!$task || $countedReps === null) {
                return response()->json(['status' => 'ignored']);
            }
            $task->update(['counted_reps' => max((int) $task->counted_reps, $countedReps)]);

            return response()->json(['status' => 'progress', 'counted_reps' => $task->counted_reps]);
        }

        if ($assignedTasks->count() === 1) {
            $assignedTask = $assignedTasks->first();
            // Task Verified! Strip the "ASSIGNED: " tag to mark it completed
            $assignedTask->update([
                'exercise' => substr($assignedTask->exercise, strlen(self::ASSIGNED_PREFIX)),
                'date' => $today,
                'counted_reps' => $countedReps ?? $assignedTask->counted_reps,
                'verified_by' => WorkoutLog::VERIFIED_BY_AI,
                'verified_at' => Carbon::now(),
                'created_at' => Carbon::now() // Log the exact time it was verified
            ]);
            return response()->json(['status' => 'logged', 'message' => 'Task verified!']);
        }

        // Anti-Spam: Normal unassigned logging
        $recentlyLogged = WorkoutLog::where('member_id', $request->member_id)
            ->where('exercise', $exerciseName)
            ->where('created_at', '>=', Carbon::now()->subMinutes(2))
            ->exists();

        if (!$recentlyLogged) {
            WorkoutLog::create([
                'member_id' => $request->member_id,
                'exercise' => $exerciseName,
                'date' => Carbon::today(),
                'counted_reps' => $countedReps,
                'verified_by' => WorkoutLog::VERIFIED_BY_AI,
                'verified_at' => Carbon::now(),
            ]);
            return response()->json(['status' => 'logged']);
        }

        return response()->json(['status' => 'ignored']);
    }

    /**
     * The engine reports every 30 s that it is running and whether its
     * camera gives pictures. The engine records with nobody watching it, so
     * without this a stopped engine or camera was only noticed when someone
     * opened a monitor page (2026-12-10). The website warns from it.
     */
    public function heartbeat(Request $request)
    {
        $validated = $request->validate([
            'camera_connected' => 'required|boolean',
            'camera_label' => 'nullable|string|max:60',
            'fps' => 'nullable|numeric|min:0|max:240',
            'pending_check_ins' => 'nullable|integer|min:0|max:100000',
            'pending_workouts' => 'nullable|integer|min:0|max:100000',
            // The engine's tunnel address when REMOTE_VIEW is on (2026-12-11).
            'public_url' => 'nullable|string|max:255|url:https',
        ]);

        $now = Carbon::now()->toIso8601String();
        $connected = $request->boolean('camera_connected');
        $previous = Cache::get(self::ENGINE_STATUS_KEY, []);
        Cache::forever(self::ENGINE_STATUS_KEY, [
            'seen_at' => $now,
            'camera_connected' => $connected,
            // The last time the camera gave pictures (kept while it is down).
            'camera_seen_at' => $connected ? $now : ($previous['camera_seen_at'] ?? null),
            'camera_label' => $validated['camera_label'] ?? null,
            'fps' => isset($validated['fps']) ? round((float) $validated['fps'], 1) : null,
            'pending_check_ins' => (int) ($validated['pending_check_ins'] ?? 0),
            'pending_workouts' => (int) ($validated['pending_workouts'] ?? 0),
            'public_url' => isset($validated['public_url']) ? rtrim($validated['public_url'], '/') : null,
        ]);

        return response()->json(['status' => 'ok']);
    }

    /**
     * For the website: is the engine running, and is its camera giving
     * pictures? known=false until an engine has reported at least once.
     * gym_open: within operating hours. The website warns only then, so a
     * laptop switched off at night raises no alarm.
     */
    public function engineStatus(AttendanceService $attendance)
    {
        $status = Cache::get(self::ENGINE_STATUS_KEY);
        if (!is_array($status) || empty($status['seen_at'])) {
            return response()->json(['known' => false]);
        }

        $online = Carbon::parse($status['seen_at'])->gt(Carbon::now()->subSeconds(self::ENGINE_ONLINE_SECONDS));

        return response()->json([
            'known' => true,
            'gym_open' => $attendance->isWithinOperatingHours(Carbon::now()),
            'online' => $online,
            'seen_at' => $status['seen_at'],
            'camera_connected' => $online && !empty($status['camera_connected']),
            'camera_seen_at' => $status['camera_seen_at'] ?? null,
            'camera_label' => $status['camera_label'] ?? null,
            'fps' => $status['fps'] ?? null,
            'pending_check_ins' => $status['pending_check_ins'] ?? 0,
            'pending_workouts' => $status['pending_workouts'] ?? 0,
            'remote_view' => $this->remoteView($online, $status['public_url'] ?? null),
        ]);
    }

    /**
     * Watching the live video from a phone or another computer (2026-12-11).
     * The engine's tunnel address, and a ticket the engine accepts because it
     * is signed with the shared AI_ENGINE_TOKEN ("<expiry>.<hmac>", checked
     * in remote_view.py). Only for a logged-in admin (this route needs one).
     * Null while the engine is offline or remote viewing is off.
     */
    private function remoteView(bool $online, ?string $url): ?array
    {
        $secret = (string) config('services.ai_engine.token');
        if (!$online || !$url || $secret === '') {
            return null;
        }
        $expires = Carbon::now()->addSeconds(self::REMOTE_VIEW_TICKET_SECONDS)->getTimestamp();

        return [
            'url' => $url,
            'ticket' => $expires . '.' . hash_hmac('sha256', 'remote-view:' . $expires, $secret),
        ];
    }
}
