<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    /**
     * Run the migrations.
     */
    public function up()
    {
        Schema::create('plans', function (Blueprint $table) {
            $table->id();
            $table->string('name');
            $table->decimal('price', 8, 2);
            $table->integer('duration_days');
            $table->timestamps();
        });

        // The gym's packages are added by PlanSeeder.

        // memberships (created by the previous migration) links each
        // membership to its plan. The link can only be added now that plans
        // exists; adding it earlier made "migrate:fresh" fail.
        if (Schema::hasColumn('memberships', 'plan_id')) {
            Schema::table('memberships', function (Blueprint $table) {
                $table->foreign('plan_id')->references('id')->on('plans')->nullOnDelete();
            });
        }
    }

    /**
     * Reverse the migrations.
     */
    public function down(): void
    {
        if (Schema::hasColumn('memberships', 'plan_id')) {
            Schema::table('memberships', function (Blueprint $table) {
                $table->dropForeign(['plan_id']);
            });
        }
        Schema::dropIfExists('plans');
    }
};
