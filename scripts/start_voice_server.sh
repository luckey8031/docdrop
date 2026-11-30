#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
WHISPER_DIR="${ROOT_DIR}/vendor/whisper.cpp"
SERVER_BIN="${WHISPER_DIR}/build/bin/whisper-server"
MODEL_PATH="${WHISPER_MODEL_PATH:-${WHISPER_DIR}/models/ggml-large-v3-turbo-q5_0.bin}"
VAD_MODEL_PATH="${WHISPER_VAD_MODEL_PATH:-${WHISPER_DIR}/models/ggml-silero-v5.1.2.bin}"
HOST="${WHISPER_HOST:-127.0.0.1}"
PORT="${WHISPER_PORT:-8080}"

if [[ ! -x "${SERVER_BIN}" ]]; then
  echo "Error: whisper-server binary not found at ${SERVER_BIN}" >&2
  echo "Build it first with:" >&2
  echo "  cmake -S vendor/whisper.cpp -B vendor/whisper.cpp/build -DCMAKE_BUILD_TYPE=Release -DGGML_METAL=ON -DWHISPER_BUILD_SERVER=ON" >&2
  echo "  cmake --build vendor/whisper.cpp/build --target whisper-server -j" >&2
  exit 1
fi

if [[ ! -f "${MODEL_PATH}" ]]; then
  echo "Error: Model not found at ${MODEL_PATH}" >&2
  echo "Download it with: (cd vendor/whisper.cpp && ./models/download-ggml-model.sh large-v3-turbo-q5_0)" >&2
  exit 1
fi

# Optimal thread count (cap at 8 to leave headroom for Metal GPU + Next.js)
CPU_COUNT="$(sysctl -n hw.ncpu 2>/dev/null || nproc 2>/dev/null || echo 4)"
THREADS="${WHISPER_THREADS:-$(( CPU_COUNT > 8 ? 8 : CPU_COUNT ))}"

EXTRA_ARGS=()
if [[ -f "${VAD_MODEL_PATH}" ]]; then
  EXTRA_ARGS+=(--vad --vad-model "${VAD_MODEL_PATH}")
fi

echo "Starting whisper-server on http://${HOST}:${PORT}"
echo "  Model:   ${MODEL_PATH}"
echo "  Lang:    auto (multilingual)"
echo "  Threads: ${THREADS}"
echo "  VAD:     ${VAD_MODEL_PATH} ($( [[ -f "${VAD_MODEL_PATH}" ]] && echo enabled || echo unavailable ))"

exec "${SERVER_BIN}" \
  --host "${HOST}" \
  --port "${PORT}" \
  -m "${MODEL_PATH}" \
  -l auto \
  -t "${THREADS}" \
  "${EXTRA_ARGS[@]}"
