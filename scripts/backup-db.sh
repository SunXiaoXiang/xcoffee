#!/usr/bin/env bash
set -euo pipefail

# Hot backup via SQLite VACUUM INTO. Keeps snapshots for 14 days.
DB_PATH="${DB_PATH:-${1:-./data/xcoffee.db}}"
BACKUP_DIR="${BACKUP_DIR:-${2:-./backups}}"
TIMESTAMP="$(date +%Y%m%d-%H%M%S)"
TARGET="${BACKUP_DIR}/xcoffee-${TIMESTAMP}.db"

mkdir -p "${BACKUP_DIR}"

if [[ ! -f "${DB_PATH}" ]]; then
  echo "Database not found: ${DB_PATH}" >&2
  exit 1
fi

sqlite3 "${DB_PATH}" "VACUUM INTO '${TARGET}';"
find "${BACKUP_DIR}" -name 'xcoffee-*.db' -type f -mtime +14 -delete
echo "Backup created: ${TARGET}"
