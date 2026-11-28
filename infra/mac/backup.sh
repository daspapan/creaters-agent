#!/usr/bin/env bash
# ---------------------------------------------------------------------------
# Nightly backup: Postgres dump + a copy of the object storage folder.
#
#   bash infra/mac/backup.sh
#
# Schedule it with launchd or cron at 02:00 (see docs/setup-mac.md).
# Keeps the last 14 backups. Restore with infra/mac/restore.sh (test P0-T13).
# ---------------------------------------------------------------------------
set -euo pipefail
cd "$(dirname "$0")/../.."
source .env

STAMP="$(date +%Y-%m-%d_%H%M)"
TARGET="$DATA_DIR/backups/$STAMP"
mkdir -p "$TARGET"

echo "Dumping Postgres..."
docker compose --env-file .env -f infra/compose/docker-compose.yml exec -T postgres \
  pg_dump -U kids --format=custom kids > "$TARGET/kids.pgdump"

echo "Copying stored files..."
rsync -a "$DATA_DIR/storage/" "$TARGET/storage/"

# A small checksum list lets the restore drill prove nothing changed.
( cd "$TARGET" && find storage -type f -print0 | sort -z | xargs -0 shasum -a 256 > files.sha256 )

echo "Removing backups older than the newest 14..."
# (written for macOS's BSD tools: newest first, skip 14, delete the rest)
ls -1d "$DATA_DIR"/backups/*/ | sort -r | tail -n +15 | while read -r old; do rm -rf "$old"; done

echo "Backup written to $TARGET"
