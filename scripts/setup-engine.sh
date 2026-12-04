#!/usr/bin/env bash
# Creates the Pixvani engine virtual environment and installs core dependencies.
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
PY="${PIXVANI_PYTHON:-python3}"
"$PY" -m venv "$ROOT/engine/.venv"
"$ROOT/engine/.venv/bin/python" -m pip install --upgrade pip >/dev/null
"$ROOT/engine/.venv/bin/python" -m pip install -r "$ROOT/engine/requirements.txt"
echo "Pixvani engine environment ready at $ROOT/engine/.venv"
