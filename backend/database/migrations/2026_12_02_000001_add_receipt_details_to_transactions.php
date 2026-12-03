<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Carbon;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Schema;

/**
 * What a payment paid for, saved on the payment itself, so a reprinted receipt
 * never changes: the days it covers and the package price at that time.
 */
return new class extends Migration
{
    public function up(): void
    {
        Schema::table('transactions', function (Blueprint $table) {
            $table->date('period_start')->nullable();
            $table->date('period_end')->nullable();
            $table->decimal('list_price', 10, 2)->nullable();
        });

        $durations = DB::table('plans')->pluck('duration_days', 'name');

        DB::table('transactions')
            ->where('type', 'like', 'Subscription%')
            ->orderBy('id')
            ->get(['id', 'transaction_date', 'description', 'package_name_snapshot'])
            ->each(function ($payment) use ($durations) {
                // Renewals wrote their days in the description.
                if (preg_match('/\((\w{3} \d{1,2}, \d{4}) to (\w{3} \d{1,2}, \d{4})\)/', (string) $payment->description, $found)) {
                    $start = Carbon::createFromFormat('M j, Y', $found[1]);
                    $end = Carbon::createFromFormat('M j, Y', $found[2]);
                } else {
                    // Sales and upgrades were saved with their start date as the payment date.
                    $days = (int) ($durations[$payment->package_name_snapshot] ?? 0);
                    if ($days < 1) {
                        return;
                    }
                    $start = Carbon::parse($payment->transaction_date);
                    $end = $start->copy()->addDays($days);
                }

                DB::table('transactions')->where('id', $payment->id)->update([
                    'period_start' => $start->toDateString(),
                    'period_end' => $end->toDateString(),
                ]);
            });
    }

    public function down(): void
    {
        Schema::table('transactions', function (Blueprint $table) {
            $table->dropColumn(['period_start', 'period_end', 'list_price']);
        });
    }
};
