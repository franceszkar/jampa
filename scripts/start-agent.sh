#!/usr/bin/env bash
set -euo pipefail
project_root="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
python_exe="$project_root/services/agent-service/.venv/bin/python"
[[ -x "$python_exe" ]] || python_exe="$project_root/services/agent-service/.venv/Scripts/python.exe"
[[ -f "$python_exe" ]] || { echo 'Agent environment missing. Run: bash scripts/setup-ai.sh'; exit 1; }
cd "$project_root/services/agent-service"
exec "$python_exe" -m uvicorn app.main:app --host 127.0.0.1 --port 8030
