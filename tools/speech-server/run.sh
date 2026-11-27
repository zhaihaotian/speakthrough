#!/bin/bash
# Starts the local GPU speech server (tools/speech-server/server.py) on 127.0.0.1 (ST_PORT, default
# 8770). setup.sh creates its environment the first time and then runs this.
VENV="${ST_VENV:-$HOME/.cache/speakthrough-speech/.venv}"
SITE=$("$VENV/bin/python" -c 'import site; print(site.getsitepackages()[0])')
export LD_LIBRARY_PATH="$SITE/nvidia/cublas/lib:$SITE/nvidia/cudnn/lib:${LD_LIBRARY_PATH:-}"
exec "$VENV/bin/python" "$(dirname "$0")/server.py"
