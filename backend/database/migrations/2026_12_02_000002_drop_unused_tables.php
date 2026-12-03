<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Schema;

/**
 * Removes tables no part of the system uses. A table that has any row is
 * kept, so nothing is ever lost.
 */
return new class extends Migration
{
    // gesture_logs points to exercise_sessions, so it goes first.
    private const UNUSED = ['gesture_logs', 'exercise_sessions', 'face_encodings', 'payments', 'auth_verification_codes'];

    public function up(): void
    {
        foreach (self::UNUSED as $table) {
            if (Schema::hasTable($table) && ! DB::table($table)->exists()) {
                Schema::drop($table);
            }
        }
    }

    public function down(): void
    {
        foreach ([
            'face_encodings' => '2026_07_08_110011_create_face_encodings_table.php',
            'payments' => '2026_07_08_110011_create_payments_table.php',
            'exercise_sessions' => '2026_07_08_110012_create_exercise_sessions_table.php',
            'gesture_logs' => '2026_07_08_110012_create_gesture_logs_table.php',
            'auth_verification_codes' => '2026_11_05_000003_create_auth_verification_codes_table.php',
        ] as $table => $file) {
            if (! Schema::hasTable($table)) {
                (require __DIR__ . '/' . $file)->up();
            }
        }
    }
};
