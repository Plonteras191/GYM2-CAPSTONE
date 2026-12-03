<?php

namespace App\Services;

use App\Models\Gym\Plan;
use App\Models\Member\Membership;
use App\Models\Member\Transaction;
use Illuminate\Validation\ValidationException;

/**
 * What a subscription costs, decided here and nowhere else.
 *
 * Loyalty discount: PHP 20 off for every month the member already bought
 * (each paid sale or renewal), on packages above PHP 300, and never below
 * PHP 300. It applies to a new sale, a renewal (early or late) and an
 * upgrade alike, so renewing on time is never more expensive than letting a
 * subscription lapse. Voided payments do not count.
 *
 * The frontend shows the same numbers (frontend/src/features/subscriptions/pricing.js).
 */
class SubscriptionPricing
{
    public const DISCOUNT_STEP = 20;

    public const PRICE_FLOOR = 300;

    /** The payments that are a month bought: a sale or a renewal, paid and not voided. */
    public const PURCHASE_TYPES = ['Subscription Payment', 'Subscription Renewal', 'New Subscription'];

    /** The payment methods the gym takes, as they are saved. */
    public const PAYMENT_METHODS = ['Cash', 'Gcash', 'Maya'];

    /**
     * How many months the member already bought. With $beforePeriodOf, only
     * those bought before that subscription's current period began (what the
     * period itself was priced with, used for an upgrade).
     */
    public function loyaltyCount(?int $memberId, ?Membership $beforePeriodOf = null): int
    {
        if (! $memberId) {
            return 0;
        }

        return Transaction::where('member_id', $memberId)
            ->where('status', 'Complete')
            ->where('amount', '>', 0)
            ->whereIn('type', self::PURCHASE_TYPES)
            ->when($beforePeriodOf, fn ($query) => $query->where('created_at', '<', $beforePeriodOf->period_opened_at ?? $beforePeriodOf->created_at))
            ->count();
    }

    /** ['price' => what the member pays, 'discount' => the loyalty discount] for a package. */
    public function priceFor(Plan $plan, int $loyaltyCount): array
    {
        $listPrice = (float) $plan->price;
        if ($listPrice <= self::PRICE_FLOOR) {
            return ['price' => $listPrice, 'discount' => 0.0];
        }

        $price = max(self::PRICE_FLOOR, $listPrice - $loyaltyCount * self::DISCOUNT_STEP);

        return ['price' => (float) $price, 'discount' => (float) ($listPrice - $price)];
    }

    /** Walk-in packages are one-time visits: they are recorded in Transactions, not subscribed to. */
    public function ensureSubscriptionPackage(?Plan $plan, string $field = 'plan_id'): Plan
    {
        if (! $plan) {
            throw ValidationException::withMessages([$field => ['Choose a package.']]);
        }
        if ($plan->category === 'walk_in') {
            throw ValidationException::withMessages([
                $field => ['“' . $plan->name . '” is a walk-in package. Record it in Transactions with Record Walk-In.'],
            ]);
        }

        return $plan;
    }

    /** "cash", "GCASH" or "Maya" as it is saved ("Cash", "Gcash", "Maya"); anything else is refused. */
    public function paymentMethod(?string $value, string $field = 'payment_method'): string
    {
        foreach (self::PAYMENT_METHODS as $method) {
            if (strcasecmp(trim((string) $value), $method) === 0) {
                return $method;
            }
        }

        throw ValidationException::withMessages([$field => ['Choose Cash, GCash or Maya.']]);
    }
}
