<?php

namespace App\Http\Controllers\Member;

use App\Http\Controllers\Controller;
use App\Models\Gym\Plan;
use App\Models\Member\Transaction;
use App\Services\SubscriptionPricing;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\DB;
use Illuminate\Validation\ValidationException;

class TransactionController extends Controller
{
    public function index()
    {
        $transactions = Transaction::select(
                'id', 'transaction_id', 'transaction_date', 'member_id', 'member_name_snapshot', 'member_profile_pic_snapshot', 'member_email_snapshot', 'membership_id',
                    'type', 'description', 'payment_method', 'amount', 'status', 'package_name_snapshot',
                    'package_category_snapshot', 'period_start', 'period_end', 'list_price',
                    'reference_number', 'void_reason', 'voided_at', 'created_at'
            )
            ->with([
                'member:id,first_name,last_name,email,profile_pic',
                'membership:id,plan_type,start_date,end_date'
                ,'membership.plan:id,name,category,category_detail'
            ])
            ->orderBy('transaction_date', 'desc')
            ->orderBy('id', 'desc')
            ->get();
        $plans = Plan::select('name', 'category', 'category_detail')->get();
        $transactions->each(fn ($transaction) => $transaction->package_details = $transaction->packageDetails($plans));

        return response()->json($transactions);
    }

    /**
     * Void a walk-in payment that was recorded by mistake (wrong amount,
     * entered twice, ...). It stays in the list as "Voided" and is no longer
     * income. This is not a refund: the gym gives none.
     *
     * A subscription payment is voided by deleting that subscription in
     * Packages, so the subscription and its payment stay in step.
     */
    public function void(Request $request, $id)
    {
        $validated = $request->validate([
            'reason' => 'required|string|min:3|max:255',
        ], [
            'reason.required' => 'Write why this payment was a mistake.',
            'reason.min' => 'Write why this payment was a mistake.',
        ]);

        return DB::transaction(function () use ($id, $validated) {
            $transaction = Transaction::whereKey($id)->lockForUpdate()->firstOrFail();
            if ($transaction->status === Transaction::VOIDED) {
                throw ValidationException::withMessages(['reason' => ['This payment is already marked as a mistake.']]);
            }
            if ($transaction->membership_id) {
                throw ValidationException::withMessages([
                    'reason' => ['This payment belongs to a subscription. If the sale was a mistake, delete that subscription in Packages.'],
                ]);
            }

            $transaction->update([
                'status' => Transaction::VOIDED,
                'void_reason' => trim($validated['reason']),
                'voided_at' => now(),
            ]);

            return response()->json([
                'message' => 'Marked as a mistake. The payment stays in the list but no longer counts as income.',
                'transaction' => $transaction->fresh(),
            ]);
        });
    }

    /** Records a walk-in. Subscriptions are sold and renewed from the Packages page, with their own payment. */
    public function store(Request $request)
    {
        $validatedData = $request->validate([
            // Today, or a late entry from the last 30 days; never a future day.
            'transaction_date' => [
                'sometimes', 'date',
                'after_or_equal:' . today()->subDays(30)->toDateString(),
                'before_or_equal:' . today()->toDateString(),
            ],
            'member_id' => 'nullable|exists:members,id',
            // A walk-in without an account: the name to show on the payment.
            'guest_name' => 'nullable|string|max:100',
            'plan_id' => 'required|exists:plans,id',
            'description' => 'nullable|string',
            'payment_method' => 'required|string',
            // Staff may lower a walk-in price, but not to nothing.
            'amount' => 'required|numeric|min:1|max:9999999.99',
            'reference_number' => 'nullable|string'
        ], [
            'transaction_date.after_or_equal' => 'The date must be today or within the last 30 days.',
            'transaction_date.before_or_equal' => 'The date must be today or within the last 30 days.',
            'amount.min' => 'The amount must be at least ₱1.',
        ]);
        $validatedData['transaction_date'] = $validatedData['transaction_date'] ?? now()->toDateString();
        $validatedData['payment_method'] = app(SubscriptionPricing::class)->paymentMethod($validatedData['payment_method']);
        $plan = Plan::findOrFail($validatedData['plan_id']);

        // The same walk-in sent twice within a few seconds (a double click) is
        // recorded once.
        $justRecorded = Transaction::where('type', 'Walk-In')
            ->where('status', 'Complete')
            ->where('package_name_snapshot', $plan->name)
            ->where('amount', $validatedData['amount'])
            ->where('payment_method', $validatedData['payment_method'])
            ->where('member_id', $validatedData['member_id'] ?? null)
            ->where('reference_number', $validatedData['reference_number'] ?? null)
            ->where('created_at', '>=', now()->subSeconds(10))
            ->exists();
        if ($justRecorded) {
            throw ValidationException::withMessages([
                'plan_id' => ['This walk-in was just recorded. Check Transactions before recording it again.'],
            ]);
        }

        if ($plan->category !== 'walk_in') {
            throw ValidationException::withMessages([
                'plan_id' => ['Only walk-in packages can be recorded here. Use New Sale in Packages for a subscription.'],
            ]);
        }
        $validatedData['type'] = 'Walk-In';
        unset($validatedData['plan_id']);
        $validatedData['status'] = 'Complete';
        $memberId = $validatedData['member_id'] ?? null;
        $member = $memberId ? \App\Models\Member\Member::find($memberId) : null;
        $validatedData['member_id'] = $memberId;
        $guestName = trim((string) ($validatedData['guest_name'] ?? ''));
        unset($validatedData['guest_name']);
        $validatedData['member_name_snapshot'] = $member
            ? trim($member->first_name . ' ' . $member->last_name)
            : ($guestName !== '' ? $guestName : null);
        $validatedData['member_profile_pic_snapshot'] = $member?->profile_pic;
        $validatedData['member_email_snapshot'] = $member?->email;
        $validatedData['package_name_snapshot'] = $plan->name;
        $validatedData['package_category_snapshot'] = $plan->category;

        // The TXN-001 number is given by the Transaction model once saved.
        $transaction = Transaction::create($validatedData);
        return response()->json(['message' => 'Transaction saved', 'transaction' => $transaction], 201);
    }
}
