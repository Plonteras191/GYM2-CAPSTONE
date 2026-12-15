<?php

namespace Database\Seeders;

use App\Models\Gym\Plan;
use Illuminate\Database\Seeder;

/**
 * The gym's packages, so a new database can sell right away. Only used while
 * there are no packages at all: this runs on every deploy, and prices the
 * owner changed on the Packages page must stay as they are.
 *
 * The one-time entrance fee is not a package (see SubscriptionPricing).
 */
class PlanSeeder extends Seeder
{
    public const PLANS = [
        ['name' => 'Daily', 'price' => 60, 'duration_days' => 1, 'category' => 'walk_in'],
        ['name' => 'Monthly', 'price' => 500, 'duration_days' => 30, 'category' => 'normal'],
        ['name' => 'With Coach', 'price' => 2500, 'duration_days' => 30, 'category' => 'with_coach'],
    ];

    public function run(): void
    {
        if (Plan::query()->exists()) {
            return;
        }

        foreach (self::PLANS as $plan) {
            Plan::create($plan);
        }
    }
}
