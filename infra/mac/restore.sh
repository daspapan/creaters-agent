#!/usr/bin/env bash
# ---------------------------------------------------------------------------
# Restore a backup made by backup.sh into the running stack.
#
#   bash infra/mac/restore.sh /Volumes/KidsSSD/kids-agent/backups/2026-12-01_0200
#
# WARNING: this replaces the current database and stored files.
# ---------------------------------------------------------------------------
set -euo pipefail
FROM="${1:?Usage: restore.sh <backup folder>}"
cd "$(dirname "$0")/../.."
source .env
COMPOSE="docker compose --env-file .env -f infra/compose/docker-compose.yml"

read -r -p "This replaces the current database and files with $FROM. Type RESTORE to continue: " answer
[ "$answer" = "RESTORE" ] || { echo "Cancelled."; exit 1; }

echo "Stopping api and workers..."
$COMPOSE --profile core stop api workers

echo "Restoring Postgres..."
$COMPOSE exec -T postgres dropdb -U kids --if-exists kids
$COMPOSE exec -T postgres createdb -U kids kids
$COMPOSE exec -T postgres pg_restore -U kids -d kids --no-owner < "$FROM/kids.pgdump"

echo "Restoring stored files..."
$COMPOSE --profile core stop storage
rsync -a --delete "$FROM/storage/" "$DATA_DIR/storage/"
$COMPOSE --profile core start storage

echo "Verifying file checksums..."
( cd "$DATA_DIR" && shasum -a 256 -c "$FROM/files.sha256" --quiet ) && echo "All files match."

$COMPOSE --profile core start api workers
echo "Restore finished."
