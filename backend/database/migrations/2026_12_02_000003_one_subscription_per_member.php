<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Schema;

/**
 * One subscription per member.
 *
 * A member keeps the same subscription record for good. When it has ended
 * and they pay again (Renew or New Sale), the same record starts a new
 * period, and the period that ended is kept in membership_periods.
 *
 * memberships.period_opened_at: when the current period began. Payments made
 * since then belong to it (they count toward an upgrade).
 *
 * Members who already had several records keep one (paused, running or about
 * to start, or else their newest). The others become history, and their
 * payments and pauses move to the record that stays.
 */
return new class extends Migration
{
    public function up(): void
    {
        Schema::create('membership_periods', function (Blueprint $table) {
            $table->id();
            $table->foreignId('membership_id')->constrained('memberships')->cascadeOnDelete();
            $table->foreignId('plan_id')->nullable()->constrained('plans')->nullOnDelete();
            $table->string('plan_type');
            $table->date('start_date');
            $table->date('end_date');
            // How the period finished: Expired, or Cancelled.
            $table->string('status');
            $table->boolean('was_upgraded')->default(false);
            $table->timestamp('period_opened_at')->nullable();
            $table->timestamp('closed_at')->nullable();
            $table->timestamps();
            $table->index(['membership_id', 'start_date']);
        });

        Schema::table('memberships', function (Blueprint $table) {
            $table->timestamp('period_opened_at')->nullable()->after('paused_at');
        });

        $today = now()->toDateString();

        // When each record's period began: when it was made, or its first
        // payment if that is older (a record restored by hand).
        foreach (DB::table('memberships')->get() as $row) {
            $firstPayment = DB::table('transactions')->where('membership_id', $row->id)->min('created_at');
            $opened = collect([$row->created_at, $firstPayment])->filter()->min();
            DB::table('memberships')->where('id', $row->id)->update(['period_opened_at' => $opened]);
        }

        $memberIds = DB::table('memberships')->whereNotNull('member_id')
            ->groupBy('member_id')->havingRaw('COUNT(*) > 1')->pluck('member_id');

        foreach ($memberIds as $memberId) {
            $rows = DB::table('memberships')->where('member_id', $memberId)->orderByDesc('id')->get();
            $isOngoing = fn ($row) => $row->status === 'Paused'
                || ($row->status === 'Active' && $row->end_date >= $today);
            $keep = $rows->first($isOngoing) ?? $rows->first();

            foreach ($rows->where('id', '!=', $keep->id) as $old) {
                $opened = DB::table('memberships')->where('id', $old->id)->value('period_opened_at');
                DB::table('membership_periods')->insert([
                    'membership_id' => $keep->id,
                    'plan_id' => $old->plan_id,
                    'plan_type' => $old->plan_type,
                    'start_date' => $old->start_date,
                    'end_date' => $old->end_date,
                    'status' => $old->status === 'Cancelled' ? 'Cancelled' : 'Expired',
                    'was_upgraded' => DB::table('transactions')->where('membership_id', $old->id)
                        ->where('type', 'Subscription Upgrade')->where('status', 'Complete')->exists(),
                    'period_opened_at' => $opened,
                    'closed_at' => $old->end_date,
                    'created_at' => now(),
                    'updated_at' => now(),
                ]);
                DB::table('transactions')->where('membership_id', $old->id)->update(['membership_id' => $keep->id]);
                DB::table('membership_pauses')->where('membership_id', $old->id)->update(['membership_id' => $keep->id]);
                DB::table('memberships')->where('id', $old->id)->delete();
            }
        }

        // From now on the database itself refuses a second record for a member.
        Schema::table('memberships', function (Blueprint $table) {
            $table->unique('member_id', 'memberships_one_per_member');
        });
    }

    public function down(): void
    {
        // The merged records are not split again; their periods stay readable
        // in the backup taken before this change.
        Schema::table('memberships', function (Blueprint $table) {
            $table->dropUnique('memberships_one_per_member');
            $table->dropColumn('period_opened_at');
        });
        Schema::dropIfExists('membership_periods');
    }
};
