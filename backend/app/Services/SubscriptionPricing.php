<?php

namespace App\Services;

use App\Models\Gym\Plan;
use App\Models\Member\Membership;
use App\Models\Member\Transaction;
use Illuminate\Validation\ValidationException;

/**
 * What a subscription costs, decided here and nowhere else.
 *
 * Entrance fee: a member's first month on a normal (Monthly) package costs
 * the package price plus a one-time PHP 200 entrance fee (PHP 500 + 200 =
 * PHP 700). Every month after that is the package price, for good, even after
 * a break. With Coach packages never have the fee. Walk-ins are sold in
 * Transactions at their own price. Voided payments do not count as a month
 * bought.
 *
 * The frontend shows the same numbers (frontend/src/features/subscriptions/pricing.js).
 */
class SubscriptionPricing
{
    public const ENTRANCE_FEE = 200;

    /** The kinds of package whose first month carries the entrance fee. */
    public const ENTRANCE_FEE_CATEGORIES = ['normal'];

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

    /**
     * ['price' => what the member pays, 'entrance_fee' => the part of it that
     * is the one-time entrance fee] for a package, given how many months the
     * member already bought.
     */
    public function priceFor(Plan $plan, int $monthsBought): array
    {
        $listPrice = (float) $plan->price;
        $fee = $monthsBought === 0 && in_array($plan->category ?: 'normal', self::ENTRANCE_FEE_CATEGORIES, true)
            ? (float) self::ENTRANCE_FEE
            : 0.0;

        return ['price' => $listPrice + $fee, 'entrance_fee' => $fee];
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
