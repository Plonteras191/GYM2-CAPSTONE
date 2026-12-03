<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

/**
 * A payment recorded by mistake can be voided: its status becomes "Voided",
 * with the reason and the time. It stays in the list but is not income.
 * (Muscle Bros.ph gives no refunds; voiding only corrects a wrong entry.)
 */
return new class extends Migration
{
    public function up(): void
    {
        Schema::table('transactions', function (Blueprint $table) {
            $table->string('void_reason')->nullable()->after('status');
            $table->timestamp('voided_at')->nullable()->after('void_reason');
        });
    }

    public function down(): void
    {
        Schema::table('transactions', function (Blueprint $table) {
            $table->dropColumn(['void_reason', 'voided_at']);
        });
    }
};
