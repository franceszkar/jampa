#!/usr/bin/env bash
set -euo pipefail
project_root="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
if [[ -x "$project_root/control-plane/api/.venv/bin/python" ]]; then
  python_exe="$project_root/control-plane/api/.venv/bin/python"
elif [[ -x "$project_root/control-plane/api/.venv/Scripts/python.exe" ]]; then
  python_exe="$project_root/control-plane/api/.venv/Scripts/python.exe"
else
  echo 'Create control-plane/api/.venv and install requirements.txt first.' >&2
  exit 1
fi
cd "$project_root/control-plane/api"
exec "$python_exe" -m uvicorn app.main:app --host 127.0.0.1 --port 8080
