#!/bin/sh
# Railway start command (set in railway.json).
#
# Uploaded files must survive redeploys, so the service has one volume
# mounted at /app/storage/app. It holds:
#   storage/app/private/faces    enrolled face photos (never public)
#   storage/app/public           admin logo
#   storage/app/public/profiles  member profile pictures
# Profile pictures are served from /profiles, so public/profiles is a link
# into the volume. Database paths ("/profiles/<name>") stay the same.
set -e
cd "$(dirname "$0")/.."

mkdir -p storage/app/private/faces storage/app/public/profiles

if [ ! -L public/profiles ]; then
    rm -rf public/profiles
    ln -s ../storage/app/public/profiles public/profiles
fi

# Tables, then the first admin (ADMIN_EMAIL / ADMIN_PASSWORD, only if no admin
# exists) and the exercise library. All three are safe to run on every start.
php artisan migrate --force
php artisan db:seed --force
php artisan db:seed --class=ExerciseSeeder --force

# Railpack's own Laravel start: migrations, storage:link, optimize, then the web server.
exec /start-container.sh
