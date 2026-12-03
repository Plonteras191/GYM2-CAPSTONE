<?php

namespace App\Models\Gym;

use Illuminate\Database\Eloquent\Factories\HasFactory;
use Illuminate\Database\Eloquent\Model;

class Exercise extends Model
{
    use HasFactory;

    protected $fillable = [
        'exercise_id', 
        'name',
        'source_name',
        'label',
        'gesture_class',
        'category', 
        'body_part',
        'target',
        'equipment', 
        'gif_path'
    ];
}
