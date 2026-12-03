# Backend

The API of the Muscle Bros.ph Fitness Gym Management System (Laravel 12, PHP 8.2, MySQL).

```bash
composer install
copy .env.example .env      # then set the database, email and AI_ENGINE_TOKEN
php artisan key:generate
php artisan migrate --seed
php artisan serve           # http://127.0.0.1:8000
```

| Command | What it does |
|---|---|
| `php artisan test` | Runs the tests (needs the PHP `gd` extension). They use their own database in memory |
| `php artisan migrate` | Updates the database after new code is copied |
| `php artisan admin:password` | Changes the admin password on this computer |
| `php artisan schedule:work` | Runs the daily jobs: inactive members, weekly training plans, old logins |
| `php artisan faces:secure` | Moves face photos saved by old versions to private storage |

The routes are in `routes/api.php`. Routes under `/api/ai` are for the camera engine and need `AI_ENGINE_TOKEN`.
