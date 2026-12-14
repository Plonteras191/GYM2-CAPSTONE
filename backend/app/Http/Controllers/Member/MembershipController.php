<?php

namespace App\Http\Controllers\Member;

use App\Http\Controllers\Controller;
use App\Models\Member\Membership;
use App\Models\Member\MembershipPause;
use App\Models\Member\MembershipPeriod;
use App\Models\Member\Member;
use App\Models\Member\Transaction;
use App\Models\Gym\Plan;
use App\Models\Tracking\WorkoutProgram;
use App\Services\SubscriptionPricing;
use App\Services\WorkoutProgramService;
use Illuminate\Http\Request;
use Carbon\Carbon;
use Illuminate\Support\Facades\DB;
use Illuminate\Validation\Rule;
use Illuminate\Validation\ValidationException;

class MembershipController extends Controller
{
    /** The plan of a member who has no subscription (same as the registration form). */
    private const NO_SUBSCRIPTION_PLAN = 'Walk-in';

    private const VALIDATION_MESSAGES = [
        'status.in' => 'That is not a valid subscription status.',
        'end_date.after_or_equal' => 'The end date must be on or after the start date.',
        'start_date.after_or_equal' => self::START_DATE_MESSAGE,
        'start_date.before_or_equal' => self::START_DATE_MESSAGE,
    ];

    /** How far from today a start date may be: a late entry, or a sale paid ahead. */
    private const START_DAYS_BACK = 30;

    private const START_DAYS_AHEAD = 60;

    private const START_DATE_MESSAGE = 'The start date must be within 30 days before or 60 days after today.';

    public function index()
    {
        $memberships = Membership::with([
                'member:id,first_name,last_name,email,profile_pic',
                'plan',
                'periods:id,membership_id,plan_id,plan_type,start_date,end_date,status,was_upgraded',
            ])
            ->withSum(['transactions as amount_paid' => function ($query) {
                // Everything paid in the current period, early renewals too:
                // an upgrade starts over, so all of it counts as upgrade credit.
                $this->inCurrentPeriod($query->where('status', 'Complete')->where('amount', '>', 0));
            }], 'amount')
            // The part of it that was a one-time entrance fee (not package
            // money, so it is not upgrade credit).
            ->withSum(['transactions as entrance_fee_paid' => function ($query) {
                $this->inCurrentPeriod($query->where('status', 'Complete')->where('amount', '>', 0));
            }], DB::raw(self::ENTRANCE_FEE_SQL))
            ->withExists(['transactions as has_upgraded' => function ($query) {
                $this->inCurrentPeriod($query->where('type', 'Subscription Upgrade')->where('status', 'Complete'));
            }])
            // The entrance fee depends on the months bought (see SubscriptionPricing).
            // A member's subscription payments are all on their one subscription.
            ->withCount(['transactions as loyalty_count' => function ($query) {
                $this->purchases($query);
            }])
            ->withCount(['transactions as loyalty_count_before_period' => function ($query) {
                $this->purchases($query)->whereRaw('transactions.created_at < COALESCE(memberships.period_opened_at, memberships.created_at)');
            }])
            ->whereNotNull('member_id')
            ->orderBy('created_at', 'desc')
            ->get();

        $memberships->each(function (Membership $membership) {
            if ($membership->status === 'Active' && $membership->end_date < today()->toDateString()) {
                $membership->status = 'Expired';
            }
            // Days left are frozen while paused: counted from the day it was paused.
            $membership->paused_days_left = $membership->status === Membership::PAUSED && $membership->paused_at
                ? max(0, (int) Carbon::parse($membership->paused_at)->diffInDays(Carbon::parse($membership->end_date)))
                : null;
        });

        return response()->json($memberships);
    }

    public function store(Request $request)
    {
        $validatedData = $request->validate([
            'member_id' => 'required|exists:members,id',
            'plan_id' => 'nullable|exists:plans,id',
            'plan_type' => 'nullable|string',
            'start_date' => [
                'required', 'date',
                'after_or_equal:' . today()->subDays(self::START_DAYS_BACK)->toDateString(),
                'before_or_equal:' . today()->addDays(self::START_DAYS_AHEAD)->toDateString(),
            ],
            'end_date' => 'nullable|date|after_or_equal:start_date',
            // A new subscription always starts as Active.
            'status' => ['required', Rule::in(['Active'])],
            'auto_renew' => 'boolean',
            'payment_method' => 'required|string',
            'color' => 'required|string',
            'notes' => 'nullable|string'
        ], self::VALIDATION_MESSAGES);

        // Payment fields go to the Transaction, not the Membership, so they are
        // validated separately (blocks negative or non-numeric payments).
        $request->validate([
            'amount' => 'nullable|numeric|min:0|max:9999999.99',
            'reference_number' => 'nullable|string|max:100',
        ]);
        $goal = $request->validate(WorkoutProgramService::rules());

        // A subscription needs a subscription package (not a walk-in one). The
        // package decides how long it lasts, whatever end date was sent.
        $plan = !empty($request->plan_id)
            ? Plan::find($request->plan_id)
            : (!empty($request->plan_type) ? Plan::where('name', $request->plan_type)->first() : null);
        $plan = $this->pricing()->ensureSubscriptionPackage($plan);
        $validatedData['plan_id'] = $plan->id;
        $validatedData['plan_type'] = $plan->name;
        $validatedData['end_date'] = Carbon::parse($request->start_date)->addDays($plan->duration_days ?: 30)->toDateString();
        $validatedData['payment_method'] = $this->pricing()->paymentMethod($request->payment_method);

        // The subscription, the member's plan and the payment are saved together,
        // or not at all. Locking the member stops two sales at the same moment.
        $membership = DB::transaction(function () use ($request, $validatedData, $plan, $goal, &$price, &$program) {
            Member::whereKey($validatedData['member_id'])->lockForUpdate()->first();

            // A member has one subscription record. If it is still going, this
            // is not a new sale; if it has ended, it starts a new period.
            $this->ensureNoPausedSubscription($validatedData['member_id']);
            $existing = Membership::where('member_id', $validatedData['member_id'])->lockForUpdate()->first();
            if ($existing && $existing->isOngoing()) {
                throw ValidationException::withMessages([
                    'member_id' => ['This member already has an active subscription. Upgrade the existing subscription instead.'],
                ]);
            }

            $validatedData['period_opened_at'] = now();
            if ($existing) {
                $this->archiveCurrentPeriod($existing);
                if (empty($validatedData['notes'])) {
                    unset($validatedData['notes']);
                }
                $existing->update($validatedData + ['paused_at' => null]);
                $membership = $existing;
            } else {
                $membership = Membership::create($validatedData);
            }

            // 🚨 CAPSTONE RULE: Auto-Update the Member's Profile Plan & Status!
            $member = Member::find($request->member_id);
            $memberNameSnapshot = $member ? trim($member->first_name . ' ' . $member->last_name) : null;
            $membership->update([
                'member_name_snapshot' => $memberNameSnapshot,
                'member_profile_pic_snapshot' => $member?->profile_pic,
                'member_email_snapshot' => $member?->email,
            ]);
            if ($member) {
                $member->update([
                    'plan' => $validatedData['plan_type'],
                    'status' => 'Active'
                ]);
            }

            // The price is decided here (with the first-month entrance fee), not by the page.
            $price = $this->pricing()->priceFor($plan, $this->pricing()->loyaltyCount((int) $validatedData['member_id']))['price'];

            Transaction::create([
                // The day it was paid, even when the subscription starts later.
                'transaction_date' => today()->toDateString(),
                'period_start' => Carbon::parse($membership->start_date)->toDateString(),
                'period_end' => Carbon::parse($membership->end_date)->toDateString(),
                'list_price' => $plan?->price,
                'member_id' => $request->member_id,
                'member_name_snapshot' => $memberNameSnapshot,
                'member_profile_pic_snapshot' => $member?->profile_pic,
                'member_email_snapshot' => $member?->email,
                'membership_id' => $membership->id,  // Link to exact subscription period
                'type' => 'Subscription Payment',
                'description' => $plan->name . ' Plan Payment',
                'payment_method' => $validatedData['payment_method'],
                'amount' => $price,
                'package_name_snapshot' => $plan->name,
                'package_category_snapshot' => $plan->category,
                'status' => 'Complete',
                'reference_number' => $request->reference_number
            ]);
            $program = $this->giveTrainingPlan($plan, $membership->member_id, $goal, $membership->start_date);
            $this->afterChange($membership->member_id);

            return $membership;
        });

        return response()->json([
            'message' => 'Subscription and Transaction created',
            'membership' => $membership,
            'amount_charged' => $price,
            'training_plan' => $this->trainingPlanSummary($program),
        ], 201);
    }

    public function update(Request $request, $id)
    {
        $membership = Membership::findOrFail($id);

        $validatedData = $request->validate([
            'plan_id' => 'nullable|exists:plans,id',
            'plan_type' => 'sometimes|required|string',
            'start_date' => 'sometimes|required|date',
            'end_date' => 'sometimes|required|date',
            'status' => ['sometimes', 'required', Rule::in(Membership::STATUSES)],
            'auto_renew' => 'boolean',
            'payment_method' => 'sometimes|required|string',
            'color' => 'sometimes|required|string',
            'notes' => 'nullable|string'
            ,'reference_number' => 'nullable|string'
        ], self::VALIDATION_MESSAGES);
        $goal = $request->validate(WorkoutProgramService::rules());

        // A subscription belongs to one member for good (a wrong member is fixed
        // by deleting the sale and selling to the right member).
        if ($request->filled('member_id') && (string) $request->member_id !== (string) $membership->member_id) {
            throw ValidationException::withMessages([
                'member_id' => ['The member of a subscription cannot be changed. If it was sold to the wrong member, delete it and sell it again to the right one.'],
            ]);
        }
        if ($request->filled('payment_method')) {
            $validatedData['payment_method'] = $this->pricing()->paymentMethod($request->payment_method);
            $request->merge(['payment_method' => $validatedData['payment_method']]);
        }
        $oldPlan = $membership->plan;
        $newPlan = null;
        if (!empty($request->plan_id)) {
            $newPlan = Plan::find($request->plan_id);
            if ($newPlan) {
                $validatedData['plan_id'] = $newPlan->id;
                $validatedData['plan_type'] = $newPlan->name;
            }
        } elseif (!empty($request->plan_type)) {
            $newPlan = Plan::where('name', $request->plan_type)->first();
            if ($newPlan) {
                $validatedData['plan_id'] = $newPlan->id;
                $validatedData['plan_type'] = $newPlan->name;
            }
        }

        $isRunning = $membership->status === 'Active'
            && (!$membership->end_date || Carbon::parse($membership->end_date)->gte(Carbon::today()));
        // Editing never changes the status. Pages opened before this rule still
        // send "Active", so that one is left out instead of refused.
        if (isset($validatedData['status']) && !in_array($validatedData['status'], ['Active', $membership->status], true)) {
            throw ValidationException::withMessages([
                'status' => ['The status cannot be changed by editing. Use Pause, Resume, Renew or Delete.'],
            ]);
        }
        unset($validatedData['status']);

        // Editing never turns a paused or ended subscription back on, and never
        // changes its package: Resume and Renew do that, with the days or the
        // payment that go with it.
        if (!$isRunning) {
            $this->ensureEditKeepsItOff($membership, $newPlan, $validatedData);
            unset($validatedData['plan_id'], $validatedData['plan_type']);
            if ($membership->status === Membership::PAUSED) {
                unset($validatedData['start_date'], $validatedData['end_date']);
            }
        }

        if ($isRunning && $newPlan && $membership->plan_id !== $newPlan->id) {
            $this->pricing()->ensureSubscriptionPackage($newPlan);
            return DB::transaction(function () use ($membership, $newPlan, $validatedData, $request, $oldPlan, $goal) {
                $membership = Membership::whereKey($membership->id)->lockForUpdate()->firstOrFail();
                $oldPlan = $membership->plan;
                $oldPlanName = $oldPlan?->name ?: $membership->plan_type;
                if ($oldPlan && (float) $newPlan->price <= (float) $oldPlan->price) {
                    throw \Illuminate\Validation\ValidationException::withMessages([
                        'plan_id' => ['Choose a higher-priced package to upgrade this subscription.'],
                    ]);
                }

                // The gym's rule: an upgrade is a new With Coach package at its
                // full price. What was paid for the old package is not credited,
                // and its days left end today (the page warns staff first, so the
                // member can choose to finish the old package instead).
                $difference = (float) $newPlan->price;
                $upgradeStartDate = today();
                $membership->update([
                    'plan_id' => $newPlan->id,
                    'plan_type' => $newPlan->name,
                    'start_date' => $upgradeStartDate->toDateString(),
                    'end_date' => $upgradeStartDate->copy()->addDays($newPlan->duration_days ?: 30)->toDateString(),
                    'status' => 'Active',
                    'payment_method' => $request->payment_method ?? $membership->payment_method,
                    'color' => $validatedData['color'] ?? $membership->color,
                    'notes' => $validatedData['notes'] ?? $membership->notes,
                ]);
                if ($membership->member_id) {
                    Member::whereKey($membership->member_id)->update([
                        'plan' => $newPlan->name,
                        'status' => 'Active',
                    ]);
                    Membership::where('member_id', $membership->member_id)
                        ->where('id', '!=', $membership->id)
                        ->where('status', 'Active')
                        ->update(['status' => 'Expired']);
                }

                Transaction::create([
                    'transaction_date' => today()->toDateString(),
                    'member_id' => $membership->member_id,
                    'member_name_snapshot' => $membership->member_name_snapshot,
                    'member_email_snapshot' => $membership->member_email_snapshot,
                    'membership_id' => $membership->id,
                    'type' => 'Subscription Upgrade',
                    'description' => 'Upgrade from ' . $oldPlanName . ' to ' . $newPlan->name,
                    'list_price' => $newPlan->price,
                    'payment_method' => $request->payment_method ?? $membership->payment_method,
                    'amount' => $difference,
                    'period_start' => $membership->start_date,
                    'period_end' => $membership->end_date,
                    'package_name_snapshot' => $newPlan->name,
                    'package_category_snapshot' => $newPlan->category,
                    'status' => 'Complete',
                    'reference_number' => $request->reference_number,
                ]);
                $program = $this->giveTrainingPlan($newPlan, $membership->member_id, $goal, $membership->start_date);
                $this->afterChange($membership->member_id);
                return response()->json([
                    'message' => 'Subscription upgraded. The full price of ' . $newPlan->name . ' was charged.',
                    'amount_charged' => $difference,
                    'training_plan' => $this->trainingPlanSummary($program),
                    'membership' => $membership->fresh()->load('plan'),
                ]);
            });
        }

        if ($isRunning) {
            $validatedData = $this->keepDaysOfRunning($membership, $validatedData);
        }
        $start = $validatedData['start_date'] ?? $membership->start_date;
        $end = $validatedData['end_date'] ?? $membership->end_date;
        if ($start && $end && Carbon::parse($end)->lt(Carbon::parse($start))) {
            throw ValidationException::withMessages(['end_date' => [self::VALIDATION_MESSAGES['end_date.after_or_equal']]]);
        }

        DB::transaction(function () use ($membership, $validatedData, $request) {
            // Only a subscription that has not begun can move: its 30-day plan moves with it.
            $oldStart = substr((string) $membership->start_date, 0, 10);
            $membership->update($validatedData);
            if ($membership->member_id && $membership->wasChanged('start_date') && $oldStart > today()->toDateString()) {
                $moved = (int) Carbon::parse($oldStart)->diffInDays(Carbon::parse($membership->start_date), false);
                app(WorkoutProgramService::class)->shift($membership->member_id, $oldStart, $moved);
            }

            // The payment method and reference number belong to the payment
            // too: the one that started this period (the sale or the renewal).
            $payment = $this->inCurrentPeriod($membership->transactions(), $membership)
                ->where('status', 'Complete')
                ->whereIn('type', ['Subscription Payment', 'New Subscription'])
                ->orderBy('id')
                ->first();
            if ($payment) {
                $changes = [];
                if ($request->filled('payment_method')) {
                    $changes['payment_method'] = $request->payment_method;
                }
                if ($request->exists('reference_number')) {
                    $changes['reference_number'] = $request->reference_number ?: null;
                }
                $payment->update($changes);
            }
        });
        $this->afterChange($membership->member_id);
        return response()->json(['message' => 'Subscription updated successfully', 'membership' => $membership->load('plan')]);
    }

    /**
     * Renew a subscription.
     *
     * - Still active: the same package is extended from its current end date,
     *   so the member keeps every day already paid for. The payment is a
     *   "Subscription Renewal". If the member upgrades later, it counts as
     *   already paid (the upgrade starts over today).
     * - Ended: the same subscription starts a new period today (any package),
     *   with a normal "Subscription Payment". The period that ended is kept
     *   in its history.
     *
     * The amount defaults to the package price; the Packages page sends the
     * same price as for a new subscriber (with the entrance fee only on a
     * member's very first month).
     */
    public function renew(Request $request, $id)
    {
        $validated = $request->validate([
            'plan_id' => 'nullable|exists:plans,id',
            'payment_method' => 'required|string',
            'reference_number' => 'nullable|string|max:100',
            // Ignored: the price is decided here (see SubscriptionPricing).
            'amount' => 'nullable|numeric|min:0|max:9999999.99',
        ]);
        $goal = $request->validate(WorkoutProgramService::rules());
        $validated['payment_method'] = $this->pricing()->paymentMethod($validated['payment_method']);

        return DB::transaction(function () use ($id, $validated, $goal) {
            $membership = Membership::whereKey($id)->lockForUpdate()->firstOrFail();
            $member = $membership->member_id ? Member::find($membership->member_id) : null;
            if ($member) {
                $this->ensureNoPausedSubscription($member->id);
            }
            if (!$member) {
                throw \Illuminate\Validation\ValidationException::withMessages([
                    'member_id' => ['This member no longer exists, so the subscription cannot be renewed.'],
                ]);
            }

            $plan = !empty($validated['plan_id']) ? Plan::find($validated['plan_id']) : $membership->plan;
            if (!$plan) {
                throw \Illuminate\Validation\ValidationException::withMessages([
                    'plan_id' => ['The package of this subscription no longer exists. Choose a package to renew with.'],
                ]);
            }
            $this->pricing()->ensureSubscriptionPackage($plan);

            $today = Carbon::today();
            $isActive = $membership->status === 'Active'
                && $membership->end_date
                && Carbon::parse($membership->end_date)->gte($today);
            if ($isActive && (int) $plan->id !== (int) $membership->plan_id) {
                throw \Illuminate\Validation\ValidationException::withMessages([
                    'plan_id' => ['While a subscription is active it can only be renewed with the same package. Use Edit to upgrade it.'],
                ]);
            }

            $days = $plan->duration_days ?: 30;
            if ($isActive) {
                $periodStart = Carbon::parse($membership->end_date);
                $periodEnd = $periodStart->copy()->addDays($days);
                $membership->update(['end_date' => $periodEnd->toDateString()]);
                $target = $membership;
                $type = 'Subscription Renewal';
            } else {
                $periodStart = $today->copy();
                $periodEnd = $today->copy()->addDays($days);
                $this->archiveCurrentPeriod($membership);
                $membership->update([
                    'member_name_snapshot' => trim($member->first_name . ' ' . $member->last_name),
                    'member_profile_pic_snapshot' => $member->profile_pic,
                    'member_email_snapshot' => $member->email,
                    'plan_id' => $plan->id,
                    'plan_type' => $plan->name,
                    'start_date' => $periodStart->toDateString(),
                    'end_date' => $periodEnd->toDateString(),
                    'status' => 'Active',
                    'paused_at' => null,
                    'period_opened_at' => now(),
                    'auto_renew' => false,
                    'payment_method' => $validated['payment_method'],
                    'color' => $plan->color ?: ($membership->color ?: '#10b981'),
                ]);
                $target = $membership;
                $type = 'Subscription Payment';
            }

            $wasInactive = $member->status !== 'Active';
            $member->fill(['plan' => $plan->name, 'status' => 'Active']);
            if ($wasInactive) {
                // Gives the returning member a fresh month before the inactivity rule applies
                // (status_updated_at is not mass-assignable, so it is set directly).
                $member->status_updated_at = Carbon::now();
            }
            $member->save();

            // The package price (plus the entrance fee only if this is the
            // member's very first month, see SubscriptionPricing).
            $amount = $this->pricing()->priceFor($plan, $this->pricing()->loyaltyCount($member->id))['price'];
            Transaction::create([
                'transaction_date' => $today->toDateString(),
                'member_id' => $member->id,
                'member_name_snapshot' => trim($member->first_name . ' ' . $member->last_name),
                'member_profile_pic_snapshot' => $member->profile_pic,
                'member_email_snapshot' => $member->email,
                'membership_id' => $target->id,
                'type' => $type,
                'description' => $plan->name . ' renewal (' . $periodStart->format('M j, Y') . ' to ' . $periodEnd->format('M j, Y') . ')',
                'payment_method' => $validated['payment_method'],
                'amount' => $amount,
                'period_start' => $periodStart->toDateString(),
                'period_end' => $periodEnd->toDateString(),
                'list_price' => $plan->price,
                'package_name_snapshot' => $plan->name,
                'package_category_snapshot' => $plan->category,
                'status' => 'Complete',
                'reference_number' => $validated['reference_number'] ?? null,
            ]);
            // Renewed early: the new 30-day plan waits until the current one is finished.
            $program = $this->giveTrainingPlan($plan, $member->id, $goal, $periodStart->toDateString(), afterCurrent: $isActive);
            $this->afterChange($member->id);

            return response()->json([
                'message' => $isActive
                    ? 'Subscription renewed. The new end date is ' . $periodEnd->format('M j, Y') . '.'
                    : 'Subscription renewed. A new period starts today.',
                'amount_charged' => (float) $amount,
                'period_start' => $periodStart->toDateString(),
                'period_end' => $periodEnd->toDateString(),
                'training_plan' => $this->trainingPlanSummary($program),
                'membership' => $target->fresh()->load('plan'),
            ]);
        });
    }

    /**
     * Pause a running subscription (Muscle Bros.ph does not refund).
     *
     * The days left are kept: when the subscription is resumed, its end date
     * moves later by the number of days it was paused. There is no limit on
     * how often or how long; every pause is kept in membership_pauses.
     */
    public function pause(Request $request, $id)
    {
        return DB::transaction(function () use ($request, $id) {
            $membership = Membership::whereKey($id)->lockForUpdate()->firstOrFail();
            $today = Carbon::today();

            if ($membership->status === Membership::PAUSED) {
                throw ValidationException::withMessages([
                    'membership' => ['This subscription is already paused.'],
                ]);
            }
            $isRunning = $membership->status === 'Active'
                && $membership->start_date && Carbon::parse($membership->start_date)->lte($today)
                && $membership->end_date && Carbon::parse($membership->end_date)->gte($today);
            if (!$isRunning) {
                throw ValidationException::withMessages([
                    'membership' => ['Only a subscription that is running today can be paused.'],
                ]);
            }

            $membership->update(['status' => Membership::PAUSED, 'paused_at' => $today->toDateString()]);
            MembershipPause::create([
                'membership_id' => $membership->id,
                'paused_on' => $today->toDateString(),
                'paused_by_admin_id' => $request->user()?->getKey(),
            ]);
            // No training tasks while paused (they would count as missed).
            $this->afterChange($membership->member_id);

            $daysLeft = (int) $today->diffInDays(Carbon::parse($membership->end_date));

            return response()->json([
                'message' => "Subscription paused. The {$daysLeft} day(s) left are kept until it is resumed.",
                'days_left' => $daysLeft,
                'membership' => $membership->fresh()->load('plan'),
            ]);
        });
    }

    /** Resume a paused subscription: its end date moves later by the days it was paused. */
    public function resume(Request $request, $id)
    {
        return DB::transaction(function () use ($request, $id) {
            $membership = Membership::whereKey($id)->lockForUpdate()->firstOrFail();
            if ($membership->status !== Membership::PAUSED) {
                throw ValidationException::withMessages([
                    'membership' => ['Only a paused subscription can be resumed.'],
                ]);
            }

            $today = Carbon::today();
            $pausedOn = $membership->paused_at ? Carbon::parse($membership->paused_at) : $today->copy();
            $days = $pausedOn->lt($today) ? (int) $pausedOn->diffInDays($today) : 0;
            $newEnd = Carbon::parse($membership->end_date)->addDays($days);

            $membership->update([
                'status' => 'Active',
                'paused_at' => null,
                'end_date' => $newEnd->toDateString(),
            ]);
            MembershipPause::where('membership_id', $membership->id)
                ->whereNull('resumed_on')
                ->update([
                    'resumed_on' => $today->toDateString(),
                    'days' => $days,
                    'resumed_by_admin_id' => $request->user()?->getKey(),
                ]);

            // The member is back: active again, with a fresh month before the inactivity rule.
            $member = $membership->member_id ? Member::find($membership->member_id) : null;
            if ($member) {
                $member->forceFill(['status' => 'Active', 'status_updated_at' => Carbon::now()])->save();
                app(WorkoutProgramService::class)->resume($member->id, $pausedOn->toDateString(), $days);
            }
            $this->afterChange($membership->member_id);

            return response()->json([
                'message' => $days > 0
                    ? "Subscription resumed. It was paused {$days} day(s), so it now ends " . $newEnd->format('M j, Y') . '.'
                    : 'Subscription resumed. Its end date is unchanged.',
                'days_paused' => $days,
                'end_date' => $newEnd->toDateString(),
                'membership' => $membership->fresh()->load('plan'),
            ]);
        });
    }

    /**
     * The dates an edit may save for an active subscription. Once it has started
     * they stay as they are. Before that, the start date may move to a later or
     * earlier coming day, and the end date moves with it, so the member always
     * has the same number of days.
     */
    private function keepDaysOfRunning(Membership $membership, array $data): array
    {
        $day = fn ($value) => Carbon::parse($value)->startOfDay();
        $start = $day($membership->start_date);
        $end = $day($membership->end_date);
        $newStart = isset($data['start_date']) ? $day($data['start_date']) : $start->copy();
        $newEnd = isset($data['end_date']) ? $day($data['end_date']) : $end->copy();

        if ($start->lte(Carbon::today())) {
            if (!$newStart->equalTo($start) || !$newEnd->equalTo($end)) {
                throw ValidationException::withMessages([
                    'start_date' => ['This subscription has already started, so its dates cannot be changed. Use Renew to add days.'],
                ]);
            }
            unset($data['start_date'], $data['end_date']);

            return $data;
        }

        if ($newStart->lt(Carbon::today())) {
            throw ValidationException::withMessages(['start_date' => ['The start date cannot be in the past.']]);
        }
        if ($newStart->gt(Carbon::today()->addDays(self::START_DAYS_AHEAD))) {
            throw ValidationException::withMessages(['start_date' => [self::START_DATE_MESSAGE]]);
        }
        $data['start_date'] = $newStart->toDateString();
        $data['end_date'] = $end->addDays((int) $start->diffInDays($newStart, false))->toDateString();

        return $data;
    }

    /** Stops an edit that would give a paused or ended subscription a new package or new days for free. */
    private function ensureEditKeepsItOff(Membership $membership, ?Plan $newPlan, array $data): void
    {
        $isPaused = $membership->status === Membership::PAUSED;
        // Older records have no package id: those are compared by name.
        $changesPlan = $newPlan && ($membership->plan_id
            ? (int) $membership->plan_id !== (int) $newPlan->id
            : $membership->plan_type !== $newPlan->name);

        if ($changesPlan) {
            throw ValidationException::withMessages([
                'plan_id' => [$isPaused
                    ? 'This subscription is paused. Resume it first, then change its package so the balance is charged.'
                    : 'This subscription has ended. Use Renew to choose a package and record the payment.'],
            ]);
        }
        if (!$isPaused && isset($data['end_date']) && Carbon::parse($data['end_date'])->gte(Carbon::today())) {
            throw ValidationException::withMessages([
                'end_date' => ['This subscription has ended. Use Renew to start a new one and record the payment.'],
            ]);
        }
    }

    /**
     * The entrance fee in a payment: what a sale or renewal took above the
     * package price it was sold at (only a member's first month has one).
     */
    private const ENTRANCE_FEE_SQL = "CASE WHEN list_price IS NOT NULL AND amount > list_price AND type <> 'Subscription Upgrade' THEN amount - list_price ELSE 0 END";

    private function pricing(): SubscriptionPricing
    {
        return app(SubscriptionPricing::class);
    }

    /** The payments that are a month bought (what the entrance fee rule counts). */
    private function purchases($query)
    {
        return $query->where('status', 'Complete')->where('amount', '>', 0)
            ->whereIn('type', SubscriptionPricing::PURCHASE_TYPES);
    }

    /**
     * Paid for With Coach with a body goal chosen: the ready-made 30-day plan
     * goes into the member's Training Plan. Without a goal (a page opened before
     * this existed) nothing is made, and the coach plans by hand.
     */
    private function giveTrainingPlan(Plan $plan, ?int $memberId, array $goal, $from, bool $afterCurrent = false): ?WorkoutProgram
    {
        if (!$memberId || $plan->category !== 'with_coach' || empty($goal['body_goal'])) {
            return null;
        }

        return app(WorkoutProgramService::class)->assign(
            $memberId,
            $goal['body_goal'],
            $goal['days_per_week'] ?? null,
            substr((string) $from, 0, 10),
            $afterCurrent,
        );
    }

    /** What the page tells staff about the new 30-day plan. */
    private function trainingPlanSummary(?WorkoutProgram $program): ?array
    {
        return $program ? [
            'goal' => WorkoutProgramService::GOALS[$program->goal],
            'days_per_week' => $program->days_per_week,
            'start_date' => substr((string) $program->start_date, 0, 10),
        ] : null;
    }

    /**
     * After a subscription changes: today's check-in shows the new subscription,
     * and the member's training tasks follow it (tasks only while a With Coach
     * subscription runs; a pause or a delete removes the pending ones).
     */
    private function afterChange(?int $memberId): void
    {
        $this->attendance()->refreshTodaysSubscription($memberId);
        if ($memberId) {
            $scheduler = app(\App\Services\WorkoutPlanScheduler::class);
            $scheduler->removePendingOutsideCoachDays((int) $memberId, today()->toDateString());
            $scheduler->fillUpcomingWeek($memberId);
        }
    }

    /** Updates today's check-in when the member subscribes after checking in. */
    private function attendance(): \App\Services\AttendanceService
    {
        return app(\App\Services\AttendanceService::class);
    }

    /** A paused subscription goes on with Resume, not with a new sale or a renewal. */
    private function ensureNoPausedSubscription(int|string $memberId): void
    {
        if (Membership::where('member_id', $memberId)->where('status', Membership::PAUSED)->exists()) {
            throw ValidationException::withMessages([
                'member_id' => ['This member has a paused subscription. Resume it first.'],
            ]);
        }
    }

    /**
     * Keep the period that is ending in the subscription's history, before the
     * same record starts a new one.
     */
    private function archiveCurrentPeriod(Membership $membership): void
    {
        MembershipPeriod::create([
            'membership_id' => $membership->id,
            'plan_id' => $membership->plan_id,
            'plan_type' => $membership->plan_type,
            'start_date' => $membership->start_date,
            'end_date' => $membership->end_date,
            'status' => $membership->status === 'Cancelled' ? 'Cancelled' : 'Expired',
            'was_upgraded' => $this->inCurrentPeriod($membership->transactions(), $membership)
                ->where('type', 'Subscription Upgrade')->where('status', 'Complete')->exists(),
            'period_opened_at' => $membership->period_opened_at,
            'closed_at' => now(),
        ]);
    }

    /**
     * Only the payments of the current period: those made since it began.
     * With $membership the period is that subscription's; without, the query
     * runs inside a memberships query (withSum / withExists).
     */
    private function inCurrentPeriod($query, ?Membership $membership = null)
    {
        if ($membership) {
            return $membership->period_opened_at
                ? $query->where('created_at', '>=', $membership->period_opened_at)
                : $query;
        }

        return $query->where(function ($inPeriod) {
            $inPeriod->whereNull('memberships.period_opened_at')
                ->orWhereColumn('transactions.created_at', '>=', 'memberships.period_opened_at');
        });
    }

    /**
     * Delete the current period of a subscription (only for a mistake).
     *
     * If the subscription has history, it goes back to the period before; if
     * not, the record is removed. The payments of the deleted period stay in
     * the list as "Voided" and no longer count as income (not a refund: the
     * sale was recorded by mistake).
     */
    public function destroy($id)
    {
        $restored = DB::transaction(function () use ($id) {
            $membership = Membership::whereKey($id)->lockForUpdate()->firstOrFail();
            $memberId = $membership->member_id;
            $previous = $membership->periods()->first();

            // The 30-day plans that came with the deleted period go with it.
            WorkoutProgram::where('member_id', $memberId)
                ->when($membership->period_opened_at, fn ($query, $openedAt) => $query->where('created_at', '>=', $openedAt))
                ->delete();

            $this->inCurrentPeriod($membership->transactions(), $membership)
                ->where('status', 'Complete')
                ->update([
                    'status' => Transaction::VOIDED,
                    'void_reason' => 'The subscription was deleted as a mistake.',
                    'voided_at' => now(),
                ]);

            if ($previous) {
                $membership->update([
                    'plan_id' => $previous->plan_id,
                    'plan_type' => $previous->plan_type,
                    'start_date' => $previous->start_date,
                    'end_date' => $previous->end_date,
                    'status' => $previous->status,
                    'paused_at' => null,
                    'period_opened_at' => $previous->period_opened_at,
                ]);
                $previous->delete();
            } else {
                $membership->delete();
            }

            // The member's plan follows the subscription they still have, if any.
            // Their Active / Inactive status is about attendance, so it stays.
            if ($memberId) {
                $stillGoing = $previous && $membership->fresh()->isOngoing();
                Member::whereKey($memberId)->update([
                    'plan' => $stillGoing ? $membership->plan_type : self::NO_SUBSCRIPTION_PLAN,
                ]);
                $this->afterChange($memberId);
            }

            return (bool) $previous;
        });

        return response()->json(['message' => ($restored
            ? 'The latest period was deleted. The subscription is back to its previous period.'
            : 'Subscription deleted.') . ' Its payment is marked as a mistake and no longer counts as income.']);
    }
}
