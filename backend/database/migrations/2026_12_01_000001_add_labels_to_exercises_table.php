<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    public function up(): void
    {
        Schema::table('exercises', function (Blueprint $table) {
            $table->string('source_name')->nullable()->after('name'); // name in the original dataset
            $table->string('label')->nullable()->unique()->after('source_name');
            $table->string('gesture_class')->nullable()->after('label'); // null = coach confirms by hand
            $table->string('target')->nullable()->after('body_part');
        });
    }

    public function down(): void
    {
        Schema::table('exercises', function (Blueprint $table) {
            $table->dropUnique(['label']);
            $table->dropColumn(['source_name', 'label', 'gesture_class', 'target']);
        });
    }
};
