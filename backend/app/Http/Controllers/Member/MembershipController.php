<?php

namespace App\Http\Controllers\Member;

use App\Http\Controllers\Controller;
use App\Models\Member\Membership;
use App\Models\Member\MembershipPause;
use App\Models\Member\Member;
use App\Models\Member\Transaction;
use App\Models\Gym\Plan;
use Illuminate\Http\Request;
use Carbon\Carbon;
use Illuminate\Support\Facades\DB;
use Illuminate\Validation\ValidationException;

class MembershipController extends Controller
{
    public function index()
    {
        $memberships = Membership::with(['member:id,first_name,last_name,email,profile_pic', 'plan'])
            ->withSum(['transactions as amount_paid' => function ($query) {
                // Early renewals pay for a later period, so they are not
                // upgrade credit for the current one.
                $query->where('status', 'Complete')
                    ->where('type', '!=', 'Subscription Renewal')
                    ->where('amount', '>', 0);
            }], 'amount')
            ->withExists(['transactions as has_upgraded' => function ($query) {
                $query->where('type', 'Subscription Upgrade')
                    ->where('status', 'Complete');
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
            'start_date' => 'required|date',
            'end_date' => 'nullable|date',
            'status' => 'required|string',
            'auto_renew' => 'boolean',
            'payment_method' => 'required|string',
            'color' => 'required|string',
            'notes' => 'nullable|string'
        ]);

        // Payment fields go to the Transaction, not the Membership, so they are
        // validated separately (blocks negative or non-numeric payments).
        $request->validate([
            'amount' => 'nullable|numeric|min:0|max:9999999.99',
            'reference_number' => 'nullable|string|max:100',
        ]);

        // If plan_id is provided, resolve Plan catalog entity & auto-calculate end_date if missing
        $plan = null;
        if (!empty($request->plan_id)) {
            $plan = Plan::find($request->plan_id);
        } elseif (!empty($request->plan_type)) {
            $plan = Plan::where('name', $request->plan_type)->first();
        }

        if ($plan) {
            $validatedData['plan_id'] = $plan->id;
            $validatedData['plan_type'] = $plan->name;
            if (empty($validatedData['end_date']) && $plan->duration_days) {
                $validatedData['end_date'] = Carbon::parse($request->start_date)->addDays($plan->duration_days)->toDateString();
            }
        }

        // Fallback for end_date if still missing
        if (empty($validatedData['end_date'])) {
            $validatedData['end_date'] = Carbon::parse($request->start_date)->addDays(30)->toDateString();
        }

        // Fallback for plan_type if missing
        if (empty($validatedData['plan_type'])) {
            $validatedData['plan_type'] = 'General Pass';
        }

        $activeMembership = Membership::query()
            ->where('member_id', $validatedData['member_id'])
            ->where('status', 'Active')
            ->whereDate('end_date', '>=', today())
            ->first();
        if ($activeMembership) {
            throw \Illuminate\Validation\ValidationException::withMessages([
                'member_id' => ['This member already has an active subscription. Upgrade the existing subscription instead.'],
            ]);
        }
        $this->ensureNoPausedSubscription($validatedData['member_id']);

        $membership = Membership::create($validatedData);
        Membership::where('member_id', $validatedData['member_id'])
            ->where('id', '!=', $membership->id)
            ->where('status', 'Active')
            ->update(['status' => 'Expired']);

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

        $latest = Transaction::latest('id')->first();
        $nextId = $latest ? $latest->id + 1 : 1;
        $isDailyPlan = str_contains(strtolower($validatedData['plan_type']), 'daily');
        
        Transaction::create([
            'transaction_id' => 'TXN-' . str_pad($nextId, 3, '0', STR_PAD_LEFT),
            'transaction_date' => $validatedData['start_date'],
            'member_id' => $request->member_id,
            'member_name_snapshot' => $memberNameSnapshot,
            'member_profile_pic_snapshot' => $member?->profile_pic,
            'member_email_snapshot' => $member?->email,
            'membership_id' => $membership->id,  // Link to exact subscription period
            'type' => $isDailyPlan ? 'Walk-in Guest' : 'Subscription Payment',
            'description' => $isDailyPlan ? 'Walk-in Guest' : $validatedData['plan_type'] . ' Plan Payment',
            'payment_method' => $request->payment_method,
            'amount' => $request->amount ?? ($plan ? $plan->price : 0),
            'package_name_snapshot' => $plan?->name ?: $validatedData['plan_type'],
            'package_category_snapshot' => $plan?->category,
            'status' => 'Complete',
            'reference_number' => $request->reference_number
        ]);
        $this->attendance()->refreshTodaysSubscription($membership->member_id);

        return response()->json(['message' => 'Subscription and Transaction created', 'membership' => $membership], 201);
    }

    public function update(Request $request, $id)
    {
        $membership = Membership::findOrFail($id);

        $validatedData = $request->validate([
            'plan_id' => 'nullable|exists:plans,id',
            'plan_type' => 'sometimes|required|string',
            'start_date' => 'sometimes|required|date',
            'end_date' => 'sometimes|required|date',
            'status' => 'sometimes|required|string',
            'auto_renew' => 'boolean',
            'payment_method' => 'sometimes|required|string',
            'color' => 'sometimes|required|string',
            'notes' => 'nullable|string'
            ,'reference_number' => 'nullable|string'
        ]);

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

        if ($newPlan && $membership->plan_id !== $newPlan->id && $membership->status === 'Active') {
            return DB::transaction(function () use ($membership, $newPlan, $validatedData, $request, $oldPlan) {
                $membership = Membership::whereKey($membership->id)->lockForUpdate()->firstOrFail();
                $oldPlan = $membership->plan;
                $oldPlanName = $oldPlan?->name ?: $membership->plan_type;
                if ($oldPlan && (float) $newPlan->price <= (float) $oldPlan->price) {
                    throw \Illuminate\Validation\ValidationException::withMessages([
                        'plan_id' => ['Choose a higher-priced package to upgrade this subscription.'],
                    ]);
                }

                $paid = (float) Transaction::where('membership_id', $membership->id)
                    ->where('type', '!=', 'Subscription Renewal')
                    ->where('status', 'Complete')
                    ->where('amount', '>', 0)
                    ->sum('amount');
                $difference = max(0, (float) $newPlan->price - $paid);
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

                $latest = Transaction::latest('id')->first();
                Transaction::create([
                    'transaction_id' => 'TXN-' . str_pad(($latest?->id ?? 0) + 1, 3, '0', STR_PAD_LEFT),
                    'transaction_date' => today()->toDateString(),
                    'member_id' => $membership->member_id,
                    'member_name_snapshot' => $membership->member_name_snapshot,
                    'member_email_snapshot' => $membership->member_email_snapshot,
                    'membership_id' => $membership->id,
                    'type' => 'Subscription Upgrade',
                    'description' => 'Upgrade from ' . $oldPlanName . ' to ' . $newPlan->name,
                    'payment_method' => $request->payment_method ?? $membership->payment_method,
                    'amount' => $difference,
                    'package_name_snapshot' => $newPlan->name,
                    'package_category_snapshot' => $newPlan->category,
                    'status' => 'Complete',
                    'reference_number' => $request->reference_number,
                ]);
                $this->attendance()->refreshTodaysSubscription($membership->member_id);
                return response()->json([
                    'message' => 'Subscription upgraded. Only the remaining balance was charged.',
                    'amount_charged' => $difference,
                    'membership' => $membership->fresh()->load('plan'),
                ]);
            });
        }

        $membership->update($validatedData);
        if ($membership->member_id && $membership->status === 'Active') {
            Membership::where('member_id', $membership->member_id)
                ->where('id', '!=', $membership->id)
                ->where('status', 'Active')
                ->update(['status' => 'Expired']);
        }
        $this->attendance()->refreshTodaysSubscription($membership->member_id);
        return response()->json(['message' => 'Subscription updated successfully', 'membership' => $membership->load('plan')]);
    }

    /**
     * Renew a subscription.
     *
     * - Still active: the same package is extended from its current end date,
     *   so the member keeps every day already paid for. The payment is a
     *   "Subscription Renewal" and does not count as upgrade credit.
     * - Expired (or cancelled): a new subscription starts today, with a
     *   normal "Subscription Payment" (it is the first payment of that period).
     *
     * The amount defaults to the package price; the Packages page sends the
     * loyalty-discounted price, as it does for a new subscriber.
     */
    public function renew(Request $request, $id)
    {
        $validated = $request->validate([
            'plan_id' => 'nullable|exists:plans,id',
            'payment_method' => 'required|string',
            'reference_number' => 'nullable|string|max:100',
            'amount' => 'nullable|numeric|min:0|max:9999999.99',
        ]);

        return DB::transaction(function () use ($id, $validated) {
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
                $target = Membership::create([
                    'member_id' => $member->id,
                    'member_name_snapshot' => trim($member->first_name . ' ' . $member->last_name),
                    'member_profile_pic_snapshot' => $member->profile_pic,
                    'member_email_snapshot' => $member->email,
                    'plan_id' => $plan->id,
                    'plan_type' => $plan->name,
                    'start_date' => $periodStart->toDateString(),
                    'end_date' => $periodEnd->toDateString(),
                    'status' => 'Active',
                    'auto_renew' => false,
                    'payment_method' => $validated['payment_method'],
                    'color' => $plan->color ?: ($membership->color ?: '#10b981'),
                ]);
                Membership::where('member_id', $member->id)
                    ->where('id', '!=', $target->id)
                    ->where('status', 'Active')
                    ->update(['status' => 'Expired']);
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

            $amount = $validated['amount'] ?? $plan->price;
            $latest = Transaction::latest('id')->first();
            Transaction::create([
                'transaction_id' => 'TXN-' . str_pad(($latest?->id ?? 0) + 1, 3, '0', STR_PAD_LEFT),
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
                'package_name_snapshot' => $plan->name,
                'package_category_snapshot' => $plan->category,
                'status' => 'Complete',
                'reference_number' => $validated['reference_number'] ?? null,
            ]);
            $this->attendance()->refreshTodaysSubscription($member->id);

            return response()->json([
                'message' => $isActive
                    ? 'Subscription renewed. The new end date is ' . $periodEnd->format('M j, Y') . '.'
                    : 'Subscription renewed. A new subscription starts today.',
                'amount_charged' => (float) $amount,
                'period_start' => $periodStart->toDateString(),
                'period_end' => $periodEnd->toDateString(),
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
            }
            $this->attendance()->refreshTodaysSubscription($membership->member_id);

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

    /** Updates today's check-in when the member subscribes after checking in. */
    private function attendance(): \App\Services\AttendanceService
    {
        return app(\App\Services\AttendanceService::class);
    }

    /** A member with a paused subscription must resume it before buying or renewing another. */
    private function ensureNoPausedSubscription(int|string $memberId): void
    {
        if (Membership::where('member_id', $memberId)->where('status', Membership::PAUSED)->exists()) {
            throw ValidationException::withMessages([
                'member_id' => ['This member has a paused subscription. Resume it first.'],
            ]);
        }
    }

    public function destroy($id)
    {
        $membership = Membership::findOrFail($id);
        $membership->delete();
        return response()->json(['message' => 'Subscription deleted successfully']);
    }
}
