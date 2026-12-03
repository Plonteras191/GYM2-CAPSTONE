<?php

namespace Tests\Feature;

use App\Http\Controllers\Tracking\WorkoutController;
use App\Models\Gym\Exercise;
use Database\Seeders\ExerciseSeeder;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Tests\TestCase;

class ExerciseSeederTest extends TestCase
{
    use RefreshDatabase;

    public function test_the_table_matches_the_labeled_library(): void
    {
        Exercise::create(['exercise_id' => '0001', 'name' => '3/4 sit-up', 'gif_path' => '/dataset/videos/0001.gif']);

        $this->seed(ExerciseSeeder::class);
        $this->seed(ExerciseSeeder::class); // running it again changes nothing

        $this->assertEqualsCanonicalizing([
            'INCLINE DUMBBELL PRESS', 'FLAT BENCH DUMBBELL PRESS', 'DUMBBELL PULLOVER', 'DUMBBELL ROW',
            'DUMBBELL ROMANIAN DEADLIFT', 'STANDING OVERHEAD PRESS', 'DUMBBELL KICKBACK',
            'DUMBBELL HAMMER CURL', 'GOBLET SQUAT', 'DUMBBELL LUNGE', 'DUMBBELL LATERAL RAISE',
        ], Exercise::pluck('label')->all());

        foreach (Exercise::all() as $exercise) {
            // Workout logs save the upper-case name, so it must equal the label.
            $this->assertSame(strtoupper($exercise->name), $exercise->label);
            $this->assertFileExists(base_path('../frontend/public' . $exercise->gif_path));
            $this->assertContains($exercise->gesture_class, WorkoutController::GESTURE_CLASSES);
        }
    }

    public function test_the_backend_copy_matches_the_frontend_library(): void
    {
        // Railway deploys only the backend folder and seeds from this copy.
        $this->assertJsonFileEqualsJsonFile(
            base_path(ExerciseSeeder::FRONTEND_LIBRARY),
            base_path(ExerciseSeeder::BACKEND_COPY),
            'Copy frontend/public/dataset/data/exercises.json to backend/database/data/exercises.json.'
        );
    }
}
