#!/bin/bash
# Starts the local GPU speech server (tools/speech-server/server.py) on 127.0.0.1:8770.
# One-time setup: uv venv --python 3.11 ~/.cache/speakthrough-speech/.venv
#                 uv pip install --python ~/.cache/speakthrough-speech/.venv/bin/python faster-whisper nvidia-cublas-cu12 'nvidia-cudnn-cu12>=9,<10'
VENV="${ST_VENV:-$HOME/.cache/speakthrough-speech/.venv}"
SITE=$("$VENV/bin/python" -c 'import site; print(site.getsitepackages()[0])')
export LD_LIBRARY_PATH="$SITE/nvidia/cublas/lib:$SITE/nvidia/cudnn/lib:${LD_LIBRARY_PATH:-}"
exec "$VENV/bin/python" "$(dirname "$0")/server.py"
