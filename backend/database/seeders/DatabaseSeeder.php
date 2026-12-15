<?php

namespace Database\Seeders;

use App\Models\Auth\Admin;
use Illuminate\Database\Console\Seeds\WithoutModelEvents;
use Illuminate\Database\Seeder;
use Illuminate\Support\Facades\Hash;
use Illuminate\Support\Str;

class DatabaseSeeder extends Seeder
{
    use WithoutModelEvents;

    /**
     * Only what the system needs to work: the first admin login, the gym's
     * packages and the exercise library. No sample members, attendance or
     * payments. Safe to run again.
     */
    public function run(): void
    {
        if (! Admin::query()->exists()) {
            // The first admin's password comes from ADMIN_PASSWORD in .env.
            // If it is not set, a strong random password is generated and
            // printed once, so no known default password ever exists.
            $email = env('ADMIN_EMAIL', 'admin@example.com');
            $password = env('ADMIN_PASSWORD');

            if (empty($password)) {
                $password = Str::password(16);
                $this->command?->warn("ADMIN_PASSWORD not set. Generated admin password for {$email}: {$password}");
            }

            Admin::create([
                'email' => $email,
                'name' => 'System Administrator',
                'password' => Hash::make($password),
            ]);
        }

        $this->call([PlanSeeder::class, ExerciseSeeder::class]);
    }
}
