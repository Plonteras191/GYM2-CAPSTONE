<?php

namespace App\Http\Controllers\Admin;

use App\Http\Controllers\Controller;
use App\Models\Member\Transaction;
use App\Models\Member\Membership;
use App\Models\Member\MembershipPeriod;
use App\Models\Member\Member;
use App\Models\Tracking\Attendance;
use App\Models\Tracking\WorkoutLog;
use App\Http\Controllers\Tracking\WorkoutController;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\DB;
use Carbon\Carbon;

class ReportController extends Controller
{
    public function index(Request $request)
    {
        $request->validate([
            'start' => 'nullable|date_format:Y-m-d',
            'end' => 'nullable|date_format:Y-m-d|after_or_equal:start',
        ], [
            'start.date_format' => 'The start date is not a valid date.',
            'end.date_format' => 'The end date is not a valid date.',
            'end.after_or_equal' => 'The end date must be on or after the start date.',
        ]);

        // Get dates from React, or default to this month
        $start = $request->query('start') ?: Carbon::now()->startOfMonth()->toDateString();
        $end   = $request->query('end') ?: Carbon::now()->toDateString();

        $startDateTime = $start . ' 00:00:00';
        $endDateTime   = $end   . ' 23:59:59';

        // 1. Transactions in date range (only needed columns)
        $txns = Transaction::select(
                'id', 'transaction_id', 'transaction_date', 'member_id', 'member_name_snapshot', 'member_profile_pic_snapshot', 'member_email_snapshot', 'membership_id',
                'type', 'description', 'payment_method', 'amount', 'status', 'package_name_snapshot',
                'package_category_snapshot'
            )
            ->with([
                'member:id,first_name,last_name,email,profile_pic',
                'membership:id,plan_type,plan_id',
                'membership.plan:id,name,category,category_detail',
            ])
            ->whereBetween('transaction_date', [$start, $end])
            ->orderBy('transaction_date', 'desc')
            ->get();

        // 2. Subscription periods that began in the date range. A member has one
        // subscription; each time it starts again, a new period begins. The
        // current periods are in memberships, the ended ones in its history.
        $periodOpened = DB::raw('COALESCE(period_opened_at, created_at)');
        $memberships = Membership::select(
                'id', 'member_id', 'member_name_snapshot', 'member_profile_pic_snapshot', 'member_email_snapshot', 'plan_id', 'plan_type', 'start_date', 'end_date',
                'status', 'created_at', 'period_opened_at'
            )
            ->with(['member:id,first_name,last_name,email,profile_pic', 'plan:id,name,category,category_detail'])
            ->withExists(['transactions as has_upgraded' => function ($query) {
                // Upgrades of the current period only (older ones are in its history).
                $query->where('type', 'Subscription Upgrade')->where('status', 'Complete')
                    ->where(fn ($inPeriod) => $inPeriod->whereNull('memberships.period_opened_at')
                        ->orWhereColumn('transactions.created_at', '>=', 'memberships.period_opened_at'));
            }])
            ->where(function ($query) use ($startDateTime, $endDateTime, $start, $end, $periodOpened) {
                $query->whereBetween($periodOpened, [$startDateTime, $endDateTime])
                    ->orWhereHas('transactions', function ($transactionQuery) use ($start, $end) {
                        $transactionQuery->where('type', 'Subscription Upgrade')
                            ->where('status', 'Complete')
                            ->whereBetween('transaction_date', [$start, $end])
                            ->where(fn ($inPeriod) => $inPeriod->whereNull('memberships.period_opened_at')
                                ->orWhereColumn('transactions.created_at', '>=', 'memberships.period_opened_at'));
                    });
            })
            ->get();
        $pastPeriods = MembershipPeriod::with([
                'membership:id,member_id,member_name_snapshot,member_profile_pic_snapshot,member_email_snapshot',
                'membership.member:id,first_name,last_name,email,profile_pic',
                'plan:id,name,category,category_detail',
            ])
            ->whereBetween($periodOpened, [$startDateTime, $endDateTime])
            ->get();

        // 3. New member signups count
        $newSignups = Member::whereBetween('created_at', [$startDateTime, $endDateTime])->count();

        // 4. Active / Paused / Expired right now, with the same rules as the
        // Overview and Packages pages: one that is past its end date has expired,
        // and one that has not started yet is not running.
        $today = Carbon::today()->toDateString();
        $ofMembers = fn () => Membership::whereNotNull('member_id');
        $activeCount = $ofMembers()->activeOn($today)->count();
        $pausedCount = $ofMembers()->where('status', Membership::PAUSED)->count();
        $expiredCount = $ofMembers()->where(fn ($query) => $query
            ->where('status', 'Expired')
            ->orWhere(fn ($ended) => $ended->where('status', 'Active')->whereDate('end_date', '<', $today)))->count();

        // 5. Attendance records in date range
        $attendances = Attendance::select(
                'id', 'member_id', 'member_name_snapshot', 'date', 'time_in', 'source',
                'camera_source', 'subscription_status', 'plan_snapshot'
            )
            ->with('member:id,first_name,last_name,email,profile_pic')
            ->whereBetween('date', [$start, $end])
            ->orderBy('date', 'desc')
            ->orderBy('time_in', 'desc')
            ->get();

        // 6. Workout tasks and camera detections in date range (Program Monitoring)
        $workouts = WorkoutLog::select(
                'id', 'member_id', 'exercise', 'date', 'sets', 'reps', 'gesture_class',
                'counted_reps', 'verified_by', 'verified_at', 'created_at'
            )
            ->with('member:id,first_name,last_name,email,profile_pic')
            ->whereBetween('date', [$start, $end])
            ->orderBy('date', 'desc')
            ->orderBy('id', 'desc')
            ->get();

        // Build KPIs
        $totalIncome   = $txns->where('status', 'Complete')->where('amount', '>', 0)->sum('amount');
        // Every payment is either for a subscription or a one-time visit, so
        // the two always add up to the total.
        $subscriptionIncome = $txns->where('status', 'Complete')->where('amount', '>', 0)
            ->filter(fn ($t) => str_starts_with((string) $t->type, 'Subscription'))->sum('amount');
        $walkInIncome  = $totalIncome - $subscriptionIncome;
        $totalCheckIns = $attendances->count();

        // Map rows
        $memberDetails = fn($member, $fallback, $snapshot = null, $profilePicSnapshot = null, $emailSnapshot = null) => [
            'id' => $member?->id,
            'name' => $member ? "{$member->first_name} {$member->last_name}" : ($snapshot ?: $fallback),
            'email' => $member?->email ?: $emailSnapshot,
            'profile_pic' => $member?->profile_pic ?: $profilePicSnapshot,
        ];

        $plans = \App\Models\Gym\Plan::select('id', 'name', 'category', 'category_detail')->get();
        $paymentRows = $txns->map(fn($t) => [
            $t->transaction_id,
            $t->transaction_date,
            $memberDetails($t->member, 'Walk-in Guest', $t->member_name_snapshot, $t->member_profile_pic_snapshot, $t->member_email_snapshot),
            $t->packageDetails($plans),
            $t->payment_method,
            (float) $t->amount,
            $t->status === Transaction::VOIDED ? 'Mistake' : $t->status, // stored as Voided; shown as Mistake
        ]);

        $categoryLabel = fn ($plan, bool $upgraded) => match ($plan?->category) {
            'with_coach' => 'With Coach Subscription',
            'walk_in' => 'Walk-In Package',
            default => 'Normal Subscription',
        } . ($upgraded ? ' + Upgraded' : '');
        $currentRows = $memberships->map(fn ($m) => [
            'opened' => (string) ($m->period_opened_at ?? $m->created_at),
            'row' => [
                $memberDetails($m->member, 'Unknown Member', $m->member_name_snapshot, $m->member_profile_pic_snapshot, $m->member_email_snapshot),
                ['title' => $m->plan_type, 'category' => $categoryLabel($m->plan, (bool) $m->has_upgraded)],
                $m->start_date,
                $m->end_date,
                $m->status === 'Active' && $m->end_date && $m->end_date < $today ? 'Expired' : $m->status,
            ],
        ]);
        $pastRows = $pastPeriods->map(fn ($p) => [
            'opened' => (string) ($p->period_opened_at ?? $p->created_at),
            'row' => [
                $memberDetails($p->membership?->member, 'Unknown Member', $p->membership?->member_name_snapshot, $p->membership?->member_profile_pic_snapshot, $p->membership?->member_email_snapshot),
                ['title' => $p->plan_type, 'category' => $categoryLabel($p->plan, $p->was_upgraded)],
                Carbon::parse($p->start_date)->toDateString(),
                Carbon::parse($p->end_date)->toDateString(),
                $p->status,
            ],
        ]);
        $membershipRows = $currentRows->concat($pastRows)->sortByDesc('opened')->pluck('row')->values();

        // Each row shows what was true at check-in (plan, subscription), not
        // the member's current data, so past reports do not change over time.
        $attendanceRows = $attendances->map(fn ($a) => [
            $a->date . ' / ' . Carbon::parse($a->time_in)->format('g:i A'),
            $memberDetails($a->member, 'Deleted Member', $a->member_name_snapshot),
            $a->plan_snapshot ?: 'No plan',
            match ($a->subscription_status) {
                'active' => 'Active',
                'paused' => 'Paused',
                'expired' => 'Expired',
                'none' => 'No Subscription',
                default => 'Not Recorded',
            },
            $a->source === 'manual' ? 'Manual' : 'Face',
            $this->cameraLabel($a->camera_source),
        ]);

        $uniqueMembers = $attendances->map(fn ($a) => $a->member_id ?? 'deleted:' . $a->member_name_snapshot)
            ->unique()
            ->count();

        // Average over the days in the range that have already happened.
        $rangeEnd = Carbon::parse($end)->min(Carbon::today());
        $daysInRange = max(1, Carbon::parse($start)->diffInDays($rangeEnd) + 1);
        $avgDailyVisits = round($totalCheckIns / $daysInRange, 1);

        $busiestHour = $attendances
            ->groupBy(fn ($a) => (int) substr((string) $a->time_in, 0, 2))
            ->map->count()
            ->sortDesc()
            ->keys()
            ->first();
        $busiestHourLabel = $busiestHour === null
            ? 'No check-ins'
            : Carbon::createFromTime($busiestHour)->format('g A') . ' - '
                . Carbon::createFromTime($busiestHour)->addHour()->format('g A');

        // Program Monitoring rows: one per assigned task (pending, missed or
        // verified) or camera detection, with the repetitions the camera
        // counted and who verified the task.
        $prefix = WorkoutController::ASSIGNED_PREFIX;
        $today = Carbon::today()->toDateString();
        $isTask = fn ($w) => $w->sets && $w->reps;
        $isPending = fn ($w) => str_starts_with($w->exercise, $prefix);
        $workoutStatus = function ($w) use ($isPending, $isTask, $today) {
            if ($isPending($w)) {
                return Carbon::parse($w->date)->toDateString() < $today ? 'Missed' : 'Pending';
            }
            return $isTask($w) ? 'Verified' : 'Detected';
        };
        $verifiedWhen = fn ($w) => Carbon::parse($w->verified_at ?: $w->created_at)->format('M j, g:i A');
        $workoutRows = $workouts->map(function ($w) use ($memberDetails, $workoutStatus, $verifiedWhen, $isPending, $prefix) {
            $status = $workoutStatus($w);
            $name = $isPending($w) ? substr($w->exercise, strlen($prefix)) : $w->exercise;
            $verifiedBy = match (true) {
                in_array($status, ['Pending', 'Missed'], true) => '-',
                $w->verified_by === WorkoutLog::VERIFIED_BY_AI => ['title' => 'Camera (AI)', 'category' => $verifiedWhen($w)],
                $w->verified_by === WorkoutLog::VERIFIED_BY_COACH => ['title' => 'Coach', 'category' => $verifiedWhen($w)],
                default => ['title' => 'Not recorded', 'category' => $verifiedWhen($w)],
            };

            return [
                Carbon::parse($w->date)->toDateString(),
                $memberDetails($w->member, 'Deleted Member'),
                [
                    'title' => ucwords(strtolower($name)),
                    'category' => $w->gesture_class ? "Camera checks: {$w->gesture_class}" : 'Coach verification only',
                ],
                $w->sets && $w->reps ? "{$w->sets} sets x {$w->reps} reps" : '-',
                $w->counted_reps === null ? '-' : (string) $w->counted_reps,
                $status,
                $verifiedBy,
            ];
        });

        $tasks = $workouts->filter($isTask);
        $verifiedTasks = $tasks->reject($isPending);
        $dueTasks = $tasks->filter(fn ($w) => Carbon::parse($w->date)->toDateString() <= $today);
        $completionRate = $dueTasks->count() ? round($verifiedTasks->count() / $dueTasks->count() * 100) : 0;

        return response()->json([
            'Payments' => [
                'kpis' => [
                    ['label' => 'Total Income',  'value' => '₱ ' . $this->formatAmount($totalIncome),   'trend' => 'Live'],
                    ['label' => 'Subscription Income', 'value' => '₱ ' . $this->formatAmount($subscriptionIncome), 'trend' => 'Live'],
                    ['label' => 'Walk-in Income', 'value' => '₱ ' . $this->formatAmount($walkInIncome), 'trend' => 'Live'],
                    ['label' => 'Payments',      'value' => (string) $txns->where('status', 'Complete')->count(), 'trend' => 'Live'],
                ],
                'columns' => ['Txn ID', 'Date', 'Member Details', 'Details', 'Method', 'Amount', 'Payment Status'],
                'rows'    => $paymentRows,
            ],
            'Memberships' => [
                'kpis' => [
                    ['label' => 'New Signups',   'value' => (string) $newSignups,   'trend' => 'Live'],
                    ['label' => 'Total Active',  'value' => (string) $activeCount,  'trend' => 'Live'],
                    ['label' => 'Total Paused',  'value' => (string) $pausedCount,  'trend' => 'Live'],
                    ['label' => 'Total Expired', 'value' => (string) $expiredCount, 'trend' => 'Live'],
                    ['label' => 'Total Check-ins', 'value' => (string) $totalCheckIns, 'trend' => 'Live'],
                ],
                'columns' => ['Member Details', 'Plan', 'Start Date', 'Expiry Date', 'Status'],
                'rows'    => $membershipRows,
            ],
            'Attendance' => [
                'kpis' => [
                    ['label' => 'Total Check-ins',   'value' => (string) $totalCheckIns,   'trend' => 'Live'],
                    ['label' => 'Unique Members',    'value' => (string) $uniqueMembers,   'trend' => 'Live'],
                    ['label' => 'Avg. Daily Visits', 'value' => (string) $avgDailyVisits,  'trend' => 'Live'],
                    ['label' => 'Busiest Hour',      'value' => $busiestHourLabel,         'trend' => 'Live'],
                ],
                'columns' => ['Date / Time', 'Member Details', 'Plan', 'Subscription Status', 'Method', 'Camera'],
                'rows'    => $attendanceRows,
            ],
            'Workouts' => [
                'kpis' => [
                    ['label' => 'Assigned Tasks',     'value' => (string) $tasks->count(),                                                 'trend' => 'Live'],
                    ['label' => 'Verified by Camera', 'value' => (string) $verifiedTasks->where('verified_by', WorkoutLog::VERIFIED_BY_AI)->count(),    'trend' => 'Live'],
                    ['label' => 'Verified by Coach',  'value' => (string) $verifiedTasks->where('verified_by', WorkoutLog::VERIFIED_BY_COACH)->count(), 'trend' => 'Live'],
                    ['label' => 'Completion Rate',    'value' => $completionRate . '%',                                                    'trend' => 'Live'],
                ],
                'columns' => ['Date', 'Member Details', 'Exercise', 'Target', 'Reps Counted', 'Status', 'Verified By'],
                'rows'    => $workoutRows,
            ],
        ]);
    }

    private function cameraLabel(?string $source): string
    {
        return match ($source) {
            'cctv' => 'CCTV 1',
            'cctv_2' => 'CCTV 2',
            'cctv_3' => 'CCTV 3',
            'webcam' => 'Webcam',
            'phone' => 'Phone Camera',
            null, '' => '-',
            default => $source,
        };
    }

    private function formatAmount(float|int|string $amount): string
    {
        return rtrim(rtrim(number_format((float) $amount, 2, '.', ','), '0'), '.');
    }
}
