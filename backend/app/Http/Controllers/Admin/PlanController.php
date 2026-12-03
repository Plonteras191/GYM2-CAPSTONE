<?php

namespace App\Http\Controllers\Admin;

use App\Http\Controllers\Controller;
use App\Models\Gym\Plan;
use App\Models\Member\Member;
use App\Models\Member\Membership;
use Illuminate\Support\Facades\DB;
use Illuminate\Http\Request;

class PlanController extends Controller
{
    // 1. Get all plans
    public function index()
    {
        return response()->json(Plan::all());
    }

    // 2. Add a brand new plan
    public function store(Request $request)
    {
        $request->merge(['name' => trim((string) $request->input('name'))]);
        $validated = $request->validate([
            'name' => ['required', 'string', 'max:255', $this->nameIsFree()],
            'price' => ['required', 'numeric', 'min:1', 'max:9999999.99', 'regex:/^\d+(?:\.\d{1,2})?$/'],
            'duration_days' => 'required|integer|min:1|max:3650',
            // The three package kinds the gym sells.
            'category' => 'required|in:normal,with_coach,walk_in',
            'color' => ['nullable', 'regex:/^#[0-9a-fA-F]{6}$/'],
        ], self::MESSAGES);

        $validated['category_detail'] = null;

        $plan = Plan::create($validated);
        return response()->json(['message' => 'Plan added successfully!', 'plan' => $plan]);
    }

    // 3. Delete a plan
    //
    // A package that members are still subscribed to cannot be deleted: their
    // subscriptions would lose their package (and, for a With Coach package,
    // the member would stop being tracked by the Gesture Monitor). Once those
    // subscriptions have ended, the package can go; ended subscriptions keep
    // the package name saved on them.
    public function destroy($id)
    {
        $plan = Plan::findOrFail($id);

        $running = $this->subscriptionsInUse($plan)->count();

        if ($running > 0) {
            return response()->json([
                'message' => $running === 1
                    ? "“{$plan->name}” cannot be deleted: 1 member is still subscribed to it. Delete it after that subscription ends."
                    : "“{$plan->name}” cannot be deleted: {$running} members are still subscribed to it. Delete it after those subscriptions end.",
                'running_subscriptions' => $running,
            ], 422);
        }

        $plan->delete();
        return response()->json(['message' => 'Plan deleted!']);
    }

    private const MESSAGES = [
        'price.min' => 'The price must be at least ₱1.',
    ];

    /** Subscriptions that still need this package: paused, running or about to start. */
    private function subscriptionsInUse(Plan $plan)
    {
        return Membership::query()
            ->where(function ($query) use ($plan) {
                $query->where('plan_id', $plan->id)
                    ->orWhere(function ($legacy) use ($plan) {
                        $legacy->whereNull('plan_id')->where('plan_type', $plan->name);
                    });
            })
            ->where(fn ($query) => $query
                ->where('status', Membership::PAUSED)
                ->orWhere(fn ($active) => $active->where('status', 'Active')->whereDate('end_date', '>=', today())));
    }

    /** Each package name is used only once ("monthly" and "Monthly" are the same name). */
    private function nameIsFree(int|string|null $exceptId = null): \Closure
    {
        return function (string $attribute, mixed $value, \Closure $fail) use ($exceptId) {
            $taken = Plan::whereRaw('LOWER(TRIM(name)) = ?', [mb_strtolower(trim((string) $value))])
                ->when($exceptId, fn ($query) => $query->whereKeyNot($exceptId))
                ->exists();
            if ($taken) {
                $fail('There is already a package with this name.');
            }
        };
    }

    public function update(Request $request, $id)
    {
        $request->merge(['name' => trim((string) $request->input('name'))]);
        $validated = $request->validate([
            'name' => ['required', 'string', 'max:255', $this->nameIsFree($id)],
            'price' => ['required', 'numeric', 'min:1', 'max:9999999.99', 'regex:/^\d+(?:\.\d{1,2})?$/'],
            'duration_days' => 'required|integer|min:1|max:3650',
            // The three package kinds the gym sells.
            'category' => 'required|in:normal,with_coach,walk_in',
            'color' => ['nullable', 'regex:/^#[0-9a-fA-F]{6}$/'],
        ], self::MESSAGES);

        $validated['category_detail'] = null;

        $plan = Plan::findOrFail($id);

        // The kind decides what a member gets (a coach and training tracking, or
        // a one-time visit), so it cannot change while members use the package.
        $inUse = $this->subscriptionsInUse($plan)->count();
        if ($validated['category'] !== $plan->category && $inUse > 0) {
            return response()->json([
                'message' => "The kind of “{$plan->name}” cannot change while "
                    . ($inUse === 1 ? '1 member uses it' : "{$inUse} members use it")
                    . '. Make a new package of the other kind instead.',
                'errors' => ['category' => ['The kind cannot change while members use this package.']],
            ], 422);
        }

        DB::transaction(function () use ($plan, $validated) {
            $oldName = $plan->name;
            $inUseIds = $this->subscriptionsInUse($plan)->pluck('id');
            $plan->update($validated);

            // A new name shows on the subscriptions that use the package now.
            // Ended periods and payments keep the name they had.
            if ($oldName !== $plan->name && $inUseIds->isNotEmpty()) {
                Membership::whereIn('id', $inUseIds)->update(['plan_id' => $plan->id, 'plan_type' => $plan->name]);
                Member::whereIn('id', Membership::whereIn('id', $inUseIds)->whereNotNull('member_id')->pluck('member_id'))
                    ->update(['plan' => $plan->name]);
            }
        });

        return response()->json(['message' => 'Plan updated successfully!', 'plan' => $plan]);
    }

}
