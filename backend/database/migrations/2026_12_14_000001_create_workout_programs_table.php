<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

/**
 * A member's 30-day training plan, made from a ready-made preset when With
 * Coach is sold (body goal + days per week). `days` holds the whole plan with
 * the date of each day, so its sets and reps can change every week and the
 * coach can change a single day. (workout_plan_items is the older weekly plan,
 * which repeats the same week.)
 */
return new class extends Migration
{
    public function up(): void
    {
        Schema::create('workout_programs', function (Blueprint $table) {
            $table->id();
            $table->foreignId('member_id')->constrained()->cascadeOnDelete();
            $table->string('goal', 20); // reduce_weight or gain_muscle
            $table->unsignedTinyInteger('days_per_week');
            $table->date('start_date');
            $table->date('end_date');
            $table->json('days');
            $table->timestamps();

            $table->index(['member_id', 'end_date']);
        });
    }

    public function down(): void
    {
        Schema::dropIfExists('workout_programs');
    }
};
