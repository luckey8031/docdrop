#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "${ROOT_DIR}"

# 1. Ensure PostgreSQL is running (if Docker is available)
if command -v docker >/dev/null 2>&1; then
  docker compose up -d db >/dev/null 2>&1 || true
fi

# 2. Load default local DB URL if unset
export DATABASE_URL="${DATABASE_URL:-postgres://clinic:clinicpass@localhost:5432/clinic_os}"
export CLINIC_UPI_ID="${CLINIC_UPI_ID:-careclinic@upi}"
export WHISPER_SERVER_URL="${WHISPER_SERVER_URL:-http://127.0.0.1:8080}"

# 3. Start SwasthyaFlow (automatically starts whisper-server + /ws/call + Next.js)
if [[ -d ".next" ]]; then
  export NODE_ENV=production
fi
exec node server.mjs
