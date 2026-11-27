#!/bin/bash
# One command for the Whisper speech engine: creates the Python environment the first time
# (uv, faster-whisper and the CUDA libraries as pip wheels), then starts the server (run.sh) on
# http://127.0.0.1:8770. Later runs only start it.
set -euo pipefail
VENV="${ST_VENV:-$HOME/.cache/speakthrough-speech/.venv}"
if ! "$VENV/bin/python" -c 'import faster_whisper' >/dev/null 2>&1; then
  if ! command -v uv >/dev/null 2>&1; then
    echo "[speech] uv (the Python package manager) is needed once to create the environment. Install it, then run this again." >&2
    exit 1
  fi
  echo "[speech] creating the environment in $VENV (once, a few minutes)"
  uv venv --python 3.11 "$VENV"
  uv pip install --python "$VENV/bin/python" faster-whisper nvidia-cublas-cu12 'nvidia-cudnn-cu12>=9,<10'
fi
exec "$(dirname "$0")/run.sh"
