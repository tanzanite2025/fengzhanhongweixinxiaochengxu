#!/bin/sh
set -e

echo "[entrypoint] Syncing Prisma schema..."
./node_modules/.bin/prisma db push --skip-generate

if [ "$AUTO_SEED" = "true" ]; then
  echo "[entrypoint] Running idempotent database seed..."
  node dist/prisma/seed.js
fi

echo "[entrypoint] Starting API server..."
exec "$@"
