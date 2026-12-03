<?php

namespace Database\Seeders;

use App\Models\Gym\Exercise;
use Illuminate\Database\Seeder;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\File;

/**
 * Makes the exercises table match the Training Plan library the frontend uses
 * (frontend/public/dataset/data/exercises.json). Safe to run again.
 */
class ExerciseSeeder extends Seeder
{
    public function run()
    {
        $jsonPath = base_path('../frontend/public/dataset/data/exercises.json');

        if (!File::exists($jsonPath)) {
            $this->command?->error('JSON file not found at: ' . $jsonPath);
            return;
        }

        $exercises = json_decode(File::get($jsonPath), true);
        $exercises = $exercises['data'] ?? $exercises;

        // Never empty the table because of an unreadable file.
        if (!is_array($exercises) || $exercises === []) {
            $this->command?->error('No exercises found in: ' . $jsonPath);
            return;
        }

        $removed = DB::transaction(function () use ($exercises) {
            $keptIds = [];

            foreach ($exercises as $ex) {
                $exId = str_pad($ex['id'], 4, '0', STR_PAD_LEFT);
                $keptIds[] = $exId;

                Exercise::updateOrCreate(
                    ['exercise_id' => $exId],
                    [
                        'name' => $ex['name'],
                        'source_name' => $ex['source_name'] ?? null,
                        'label' => $ex['label'] ?? null,
                        'gesture_class' => $ex['gesture_class'] ?? null,
                        'category' => $ex['category'] ?? null,
                        'body_part' => $ex['body_part'] ?? null,
                        'target' => $ex['target'] ?? null,
                        'equipment' => $ex['equipment'] ?? null,
                        'gif_path' => '/dataset/' . ltrim($ex['gif_url'], '/'),
                    ]
                );
            }

            // Exercises that are no longer in the library.
            return Exercise::whereNotIn('exercise_id', $keptIds)->delete();
        });

        $this->command?->info(count($exercises) . " exercises saved, {$removed} removed.");
    }
}
