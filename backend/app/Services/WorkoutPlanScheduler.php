<?php

namespace App\Services;

use App\Http\Controllers\Tracking\WorkoutController;
use App\Models\Member\Membership;
use App\Models\Tracking\WorkoutLog;
use App\Models\Tracking\WorkoutPlanItem;
use App\Models\Tracking\WorkoutProgram;
use Carbon\Carbon;
use Illuminate\Support\Facades\Cache;
use Throwable;

/**
 * Keeps every member's training plan scheduled for the coming 7 days.
 *
 * A 30-day plan (workout_programs, see WorkoutProgramService) has its own
 * exercises for each date. A member without one can have a weekly plan: the
 * coach saves it once (as weekday templates in workout_plan_items) and it
 * repeats every week. Each day the tasks for the next 7 days are created.
 */
class WorkoutPlanScheduler
{
    /**
     * Create the missing tasks for today and the next 6 days. A task is not
     * created again when that exercise already has a task (pending or done)
     * on that date, so running this more than once is harmless.
     *
     * On a day of a 30-day plan the pending tasks follow that plan: changed
     * sets and reps are updated (the reps already counted stay), and tasks that
     * are no longer planned are removed. From a member's first 30-day plan on,
     * their weekly plan is not used anymore.
     *
     * Tasks are only made on days the member's With Coach subscription runs:
     * not while it is paused, not after it ends, and not before it starts.
     * (Tasks nobody can do would count as missed in Reports.)
     *
     * @return int number of tasks created
     */
    public function fillUpcomingWeek(?int $memberId = null): int
    {
        $today = Carbon::today();
        $dates = collect(range(0, 6))->map(fn ($offset) => $today->copy()->addDays($offset));
        $firstDate = $today->toDateString();
        $lastDate = $today->copy()->addDays(6)->toDateString();

        $weeklyItems = WorkoutPlanItem::query()
            ->when($memberId, fn ($query) => $query->where('member_id', $memberId))
            ->orderBy('member_id')->orderBy('weekday')->orderBy('position')->orderBy('id')
            ->get()
            ->groupBy('member_id');
        $programs = WorkoutProgram::query()
            ->when($memberId, fn ($query) => $query->where('member_id', $memberId))
            ->whereDate('start_date', '<=', $lastDate)
            ->whereDate('end_date', '>=', $firstDate)
            ->orderBy('start_date')->orderBy('id')
            ->get()
            ->groupBy('member_id');
        $memberIds = $weeklyItems->keys()->merge($programs->keys())->unique()->values()->all();
        if (!$memberIds) {
            return 0;
        }

        $firstProgramDay = WorkoutProgram::query()
            ->whereIn('member_id', $memberIds)
            ->selectRaw('member_id, MIN(start_date) AS first_day')
            ->groupBy('member_id')
            ->pluck('first_day', 'member_id')
            ->map(fn ($date) => substr((string) $date, 0, 10));
        $coachDays = $this->coachDays($memberIds);
        $logs = WorkoutLog::query()
            ->whereIn('member_id', $memberIds)
            ->whereBetween('date', [$firstDate, $lastDate])
            ->orderBy('id')
            ->get()
            ->groupBy(fn (WorkoutLog $log) => $log->member_id . '|' . substr((string) $log->date, 0, 10));

        $created = 0;
        foreach ($memberIds as $id) {
            foreach ($dates as $date) {
                $day = $date->toDateString();
                if (!$this->coaches($coachDays, $id, $day)) {
                    continue;
                }
                $dayLogs = $logs->get($id . '|' . $day, collect());
                $programDay = $this->programDay($programs->get($id), $day);
                if ($programDay) {
                    $dayLogs = $this->followProgram($dayLogs, $programDay['exercises']);
                    $tasks = $programDay['exercises'];
                } elseif ($firstProgramDay->has($id) && $firstProgramDay->get($id) <= $day) {
                    continue;
                } else {
                    $tasks = $weeklyItems->get($id, collect())->where('weekday', $date->dayOfWeekIso)->all();
                }
                $created += $this->createMissing((int) $id, $day, $tasks, $dayLogs);
            }
        }

        return $created;
    }

    /** The day of the member's 30-day plan on that date (the newest plan, if two cover it), or null. */
    private function programDay($programs, string $date): ?array
    {
        foreach (($programs ?? collect())->reverse() as $program) {
            if ($day = $program->dayOn($date)) {
                return $day;
            }
        }

        return null;
    }

    /**
     * Make the day's pending tasks match the 30-day plan: new sets and reps are
     * saved on them, and the ones no longer planned (or already done) go.
     *
     * @return \Illuminate\Support\Collection the tasks that are left on the day
     */
    private function followProgram($logs, array $exercises)
    {
        $planned = array_column($exercises, null, 'exercise');
        [$pending, $done] = $logs->partition(
            fn (WorkoutLog $log) => str_starts_with((string) $log->exercise, WorkoutController::ASSIGNED_PREFIX)
        );
        $kept = $done->keyBy(fn (WorkoutLog $log) => $this->exerciseOf($log));

        foreach ($pending as $log) {
            $name = $this->exerciseOf($log);
            if (!isset($planned[$name]) || $kept->has($name)) {
                $log->delete();
                continue;
            }
            $log->update(['sets' => $planned[$name]['sets'], 'reps' => $planned[$name]['reps']]);
            $kept->put($name, $log);
        }

        return $kept->values();
    }

    /** Create the day's tasks that are not there yet. Returns how many were created. */
    private function createMissing(int $memberId, string $date, iterable $tasks, $logs): int
    {
        $existing = $logs->map(fn (WorkoutLog $log) => $this->exerciseOf($log))->flip();
        $created = 0;
        foreach ($tasks as $task) {
            $name = strtoupper(trim($task['exercise']));
            if ($existing->has($name)) {
                continue;
            }
            WorkoutLog::create([
                'member_id' => $memberId,
                'exercise' => WorkoutController::ASSIGNED_PREFIX . $task['exercise'],
                'date' => $date,
                'sets' => $task['sets'],
                'reps' => $task['reps'],
                // A weekly item was saved with its camera class; a 30-day plan goes by the exercise's name.
                'gesture_class' => $task instanceof WorkoutPlanItem
                    ? $task->gesture_class
                    : (in_array($name, WorkoutController::GESTURE_CLASSES, true) ? $name : null),
            ]);
            $existing->put($name, true);
            $created++;
        }

        return $created;
    }

    /** Runs fillUpcomingWeek() at most once a day, for pages that load plans. */
    public function fillOncePerDay(): void
    {
        $key = 'workout-plans:filled:' . Carbon::today()->toDateString();

        try {
            if (!Cache::add($key, true, Carbon::now()->endOfDay())) {
                return;
            }
        } catch (Throwable) {
            // Cache unavailable: filling again creates nothing new.
        }

        $this->fillUpcomingWeek();
    }

    /**
     * For each member, the days their With Coach subscription runs:
     * [member_id => [start, end]] (YYYY-MM-DD). A member who has none, or whose
     * subscription is paused, is left out.
     */
    public function coachDays(array $memberIds): array
    {
        return Membership::with('plan:id,category')
            ->whereIn('member_id', $memberIds)
            ->where('status', 'Active')
            ->get()
            ->filter(fn (Membership $sub) => $this->isWithCoach($sub))
            ->mapWithKeys(fn (Membership $sub) => [$sub->member_id => [
                substr((string) $sub->start_date, 0, 10),
                substr((string) $sub->end_date, 0, 10),
            ]])
            ->all();
    }

    /**
     * The member's With Coach subscription that is running, paused or about to
     * start, or null: only these members have a training plan.
     */
    public function coachSubscription(int $memberId): ?Membership
    {
        return Membership::with('plan:id,category')
            ->where('member_id', $memberId)
            ->orderByDesc('id')
            ->get()
            ->first(fn (Membership $sub) => $sub->isOngoing() && $this->isWithCoach($sub));
    }

    /** Older subscriptions without a package row go by their name. */
    private function isWithCoach(Membership $sub): bool
    {
        return $sub->plan
            ? $sub->plan->category === 'with_coach'
            : str_contains(strtolower((string) $sub->plan_type), 'with coach');
    }

    /** True when the member's With Coach subscription runs on that day. */
    public function coaches(array $coachDays, $memberId, string $date): bool
    {
        [$start, $end] = $coachDays[$memberId] ?? [null, null];

        return $start !== null && $start <= $date && $date <= $end;
    }

    /**
     * Remove the member's pending tasks from a day on that their With Coach
     * subscription no longer covers (paused, ended, deleted or changed), so
     * tasks nobody can do are not counted as missed. Tasks on covered days stay.
     */
    public function removePendingOutsideCoachDays(?int $memberId, string $fromDate): void
    {
        if (!$memberId) {
            return;
        }
        $coachDays = $this->coachDays([$memberId]);
        WorkoutLog::where('member_id', $memberId)
            ->whereDate('date', '>=', $fromDate)
            ->where('exercise', 'like', WorkoutController::ASSIGNED_PREFIX . '%')
            ->get(['id', 'date'])
            ->reject(fn (WorkoutLog $log) => $this->coaches($coachDays, $memberId, substr((string) $log->date, 0, 10)))
            ->each(fn (WorkoutLog $log) => $log->delete());
    }

    /** The exercise of a task, without the "ASSIGNED: " tag of a pending one. */
    private function exerciseOf(WorkoutLog $log): string
    {
        return strtoupper(trim(str_replace(WorkoutController::ASSIGNED_PREFIX, '', (string) $log->exercise)));
    }
}
