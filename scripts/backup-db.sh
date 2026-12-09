#!/usr/bin/env bash
set -euo pipefail

DB_PATH="${1:-./data/xcoffee.db}"
BACKUP_DIR="${2:-./backups}"
TIMESTAMP="$(date +%Y%m%d_%H%M%S)"
TARGET="${BACKUP_DIR}/xcoffee_${TIMESTAMP}.db"

mkdir -p "${BACKUP_DIR}"
sqlite3 "${DB_PATH}" "VACUUM INTO '${TARGET}';"
find "${BACKUP_DIR}" -name "xcoffee_*.db" -type f -mtime +14 -delete
echo "Backup created: ${TARGET}"
