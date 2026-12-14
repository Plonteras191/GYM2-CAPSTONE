<?php

namespace App\Http\Controllers\Tracking;

use App\Http\Controllers\Controller;
use App\Models\Member\Member;
use App\Models\Member\Membership;
use App\Models\Tracking\WorkoutLog;
use App\Models\Tracking\WorkoutPlanItem;
use App\Services\WorkoutPlanScheduler;
use Carbon\Carbon;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\DB;
use Illuminate\Validation\ValidationException;

/**
 * Coach-facing workout routes (Supervisor Mode) used by the React dashboard.
 *
 * Assigned-but-unverified tasks are stored with an "ASSIGNED: " prefix on
 * `exercise`; verifying a task (by the AI or a coach) strips the prefix.
 */
class WorkoutController extends Controller
{
    public const ASSIGNED_PREFIX = 'ASSIGNED: ';

    /**
     * The Training Plan exercises the camera checks, as the Gesture Engine
     * labels them (pose_features.WORKOUT_CLASSES). All 25 since
     * 2026-12-14; a coach can still verify a task the camera missed.
     */
    public const GESTURE_CLASSES = [
        'INCLINE DUMBBELL PRESS',
        'FLAT BENCH DUMBBELL PRESS',
        'DUMBBELL PULLOVER',
        'DUMBBELL ROW',
        'DUMBBELL ROMANIAN DEADLIFT',
        'STANDING OVERHEAD PRESS',
        'DUMBBELL KICKBACK',
        'DUMBBELL HAMMER CURL',
        'GOBLET SQUAT',
        'DUMBBELL LUNGE',
        'DUMBBELL LATERAL RAISE',
        'DUMBBELL FRONT RAISE',
        'DUMBBELL STEP UP',
        'DUMBBELL FLY',
        'DUMBBELL INCLINE FLY',
        'DUMBBELL SINGLE LEG DEADLIFT',
        'DUMBBELL DEADLIFT',
        'DUMBBELL SHRUG',
        'DUMBBELL REAR LATERAL RAISE',
        'DUMBBELL UPRIGHT ROW',
        'DUMBBELL ARNOLD PRESS',
        'DUMBBELL CONCENTRATION CURL',
        'DUMBBELL BICEPS CURL',
        'DUMBBELL STANDING TRICEPS EXTENSION',
        'DUMBBELL STANDING CALF RAISE',
    ];

    private static function gestureClassRule(): string
    {
        return 'nullable|string|in:' . implode(',', self::GESTURE_CLASSES);
    }

    /** The member's 7-day plan: pending tasks plus completed sets/reps tasks. */
    public function showPlan($id, WorkoutPlanScheduler $scheduler)
    {
        abort_unless(Member::whereKey($id)->exists(), 404);

        // The plan repeats weekly: make sure the coming 7 days are scheduled.
        $scheduler->fillUpcomingWeek((int) $id);

        $today = Carbon::today()->toDateString();
        $lastDate = Carbon::today()->addDays(6)->toDateString();

        return WorkoutLog::where('member_id', $id)
            ->whereBetween('date', [$today, $lastDate])
            ->where(function ($query) {
                $query->where('exercise', 'like', self::ASSIGNED_PREFIX . '%')
                    ->orWhere(function ($completed) {
                        $completed->whereNotNull('sets')->whereNotNull('reps');
                    });
            })
            ->orderBy('date')
            ->orderBy('id')
            ->get();
    }

    /**
     * Save the member's weekly plan. The submitted tasks (one per exercise and
     * date in the next 7 days) become the weekly template, so the same plan is
     * scheduled again every week; the pending tasks in the next 7 days are
     * replaced with the submitted ones.
     *
     * An exercise is planned once a day; a task already done today is not
     * assigned again; and tasks are only made on days the member's With Coach
     * subscription runs (the weekly template is saved either way).
     */
    public function syncPlan(Request $request, $id, WorkoutPlanScheduler $scheduler)
    {
        abort_unless(Member::whereKey($id)->exists(), 404);

        $today = Carbon::today();
        $lastDate = $today->copy()->addDays(6);
        $validated = $request->validate([
            'tasks' => 'present|array',
            'tasks.*.exercise' => 'required|string|max:255',
            'tasks.*.sets' => 'required|integer|min:1|max:99',
            'tasks.*.reps' => 'required|integer|min:1|max:999',
            'tasks.*.date' => 'required|date_format:Y-m-d|after_or_equal:' . $today->toDateString() . '|before_or_equal:' . $lastDate->toDateString(),
            'tasks.*.gesture_class' => self::gestureClassRule(),
        ]);

        // Training plans are part of the With Coach package: a walk-in or a
        // Monthly member cannot get one. A paused With Coach member keeps
        // theirs (they are coming back). An empty plan may always be saved,
        // so an old plan can be cleared.
        if (!empty($validated['tasks']) && !$this->hasWithCoachSubscription((int) $id)) {
            throw ValidationException::withMessages([
                'tasks' => ['Training plans are for With Coach members. Sell or upgrade this member to With Coach first.'],
            ]);
        }

        // Each exercise once a day: the camera could verify neither of two copies.
        $seen = [];
        foreach ($validated['tasks'] as $index => $task) {
            $key = $task['date'] . '|' . strtoupper(trim($task['exercise']));
            if (isset($seen[$key])) {
                throw ValidationException::withMessages([
                    "tasks.{$index}.exercise" => [strtoupper(trim($task['exercise'])) . ' is already planned on ' . Carbon::parse($task['date'])->format('D, M j') . '. Plan each exercise once a day.'],
                ]);
            }
            $seen[$key] = true;
        }

        $startDate = $today->toDateString();
        $endDate = $lastDate->toDateString();
        $coachDays = $scheduler->coachDays([(int) $id]);
        $scheduled = 0;
        DB::transaction(function () use ($id, $validated, $startDate, $endDate, $scheduler, $coachDays, &$scheduled) {
            WorkoutLog::where('member_id', $id)
                ->whereBetween('date', [$startDate, $endDate])
                ->where('exercise', 'like', self::ASSIGNED_PREFIX . '%')
                ->delete();

            // The weekly template: which exercises repeat on which weekday.
            WorkoutPlanItem::where('member_id', $id)->delete();
            foreach (array_values($validated['tasks']) as $position => $task) {
                WorkoutPlanItem::create([
                    'member_id' => $id,
                    'weekday' => Carbon::parse($task['date'])->dayOfWeekIso,
                    'exercise' => strtoupper($task['exercise']),
                    'sets' => $task['sets'],
                    'reps' => $task['reps'],
                    'gesture_class' => $task['gesture_class'] ?? null,
                    'position' => $position,
                ]);
            }

            // Tasks already done in these days stay done: they are not assigned again.
            $done = WorkoutLog::where('member_id', $id)
                ->whereBetween('date', [$startDate, $endDate])
                ->where('exercise', 'not like', self::ASSIGNED_PREFIX . '%')
                ->get(['date', 'exercise'])
                ->map(fn ($log) => substr((string) $log->date, 0, 10) . '|' . strtoupper(trim($log->exercise)))
                ->flip();

            foreach ($validated['tasks'] as $task) {
                $key = $task['date'] . '|' . strtoupper(trim($task['exercise']));
                if ($done->has($key) || !$scheduler->coaches($coachDays, (int) $id, $task['date'])) {
                    continue;
                }
                $scheduled++;
                WorkoutLog::create([
                    'member_id' => $id,
                    'exercise' => self::ASSIGNED_PREFIX . strtoupper($task['exercise']),
                    'date' => $task['date'],
                    'sets' => $task['sets'],
                    'reps' => $task['reps'],
                    'gesture_class' => $task['gesture_class'] ?? null,
                ]);
            }
        });

        return response()->json([
            'message' => 'Workout plan synchronized.',
            'task_count' => count($validated['tasks']),
            // Tasks made now: only on days the With Coach subscription runs, and not again when done today.
            'scheduled_count' => $scheduled,
            'has_coach_subscription' => !empty($coachDays),
        ]);
    }

    /**
     * True when the member's With Coach subscription is running, starts later,
     * or is paused. Older subscriptions without a package row go by their name.
     */
    private function hasWithCoachSubscription(int $memberId): bool
    {
        return Membership::where('member_id', $memberId)
            ->where(function ($query) {
                $query->where('status', Membership::PAUSED)
                    ->orWhere(function ($running) {
                        $running->where('status', 'Active')->whereDate('end_date', '>=', Carbon::today());
                    });
            })
            ->where(function ($query) {
                $query->whereHas('plan', fn ($plan) => $plan->where('category', 'with_coach'))
                    ->orWhere(function ($unlinked) {
                        $unlinked->whereDoesntHave('plan')
                            ->whereRaw('LOWER(plan_type) LIKE ?', ['%with coach%']);
                    });
            })
            ->exists();
    }

    /** A member's 50 most recent workout logs. */
    public function history($id)
    {
        return WorkoutLog::where('member_id', $id)
            ->orderBy('created_at', 'desc')
            ->take(50)
            ->get();
    }

    /** Coach manually verifies a task the camera cannot detect. */
    public function manualVerify($id)
    {
        $log = WorkoutLog::findOrFail($id);
        if (!str_starts_with((string) $log->exercise, self::ASSIGNED_PREFIX)) {
            throw ValidationException::withMessages([
                'task' => ['This task is already verified' . ($log->verified_by === WorkoutLog::VERIFIED_BY_AI ? ' by the camera.' : '.')],
            ]);
        }

        // Strip the "ASSIGNED: " tag to officially mark it as complete
        $cleanExerciseName = str_replace(self::ASSIGNED_PREFIX, '', $log->exercise);

        // The task keeps the day it was planned for. Only a task done ahead of
        // schedule (planned for a later day) is moved to today, the day it was done.
        $plannedDate = Carbon::parse($log->date)->startOfDay();
        $log->update([
            'exercise' => $cleanExerciseName,
            'date' => $plannedDate->isFuture() ? Carbon::today() : $plannedDate,
            'verified_by' => WorkoutLog::VERIFIED_BY_COACH,
            'verified_at' => Carbon::now(),
            'created_at' => Carbon::now() // Log the exact time the coach verified it
        ]);

        return response()->json(['message' => 'Task manually verified!']);
    }

    /** Live gesture feed: pending tasks plus detections from the last day. */
    public function live()
    {
        return WorkoutLog::with('member:id,first_name,last_name')
            ->where(function ($query) {
                $query->where(function ($pending) {
                    $pending->where('exercise', 'like', self::ASSIGNED_PREFIX . '%')
                        ->whereDate('date', '>=', Carbon::today());
                })->orWhere('created_at', '>=', Carbon::now()->subDay());
            })
            ->orderBy('created_at', 'desc')
            ->take(50)
            ->get()
            ->map(function ($log) {
                $isPending = str_starts_with($log->exercise, self::ASSIGNED_PREFIX);
                $exerciseName = $isPending ? substr($log->exercise, strlen(self::ASSIGNED_PREFIX)) : $log->exercise;
                $status = $isPending
                    ? ($log->gesture_class ? 'Pending AI verification' : 'Pending manual verification')
                    : ($log->verified_by === WorkoutLog::VERIFIED_BY_COACH ? 'Coach verified' : 'AI detected');
                $target = $log->sets && $log->reps ? " · {$log->sets} sets x {$log->reps} reps" : '';
                $counted = $log->counted_reps !== null ? " · {$log->counted_reps} reps counted" : '';

                return [
                    'id' => $log->id,
                    'member_id' => $log->member_id,
                    'time' => $isPending ? Carbon::parse($log->date)->format('M j') : Carbon::parse($log->created_at)->format('h:i:s A'),
                    'name' => $log->member ? $log->member->first_name . ' ' . $log->member->last_name : 'Unknown Member',
                    'event' => "{$status} · {$exerciseName}{$target}{$counted}",
                ];
            });
    }
}
