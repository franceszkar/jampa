#!/usr/bin/env bash
set -euo pipefail

project_root="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
if [[ -f "$project_root/services/tts-service/.venv/Scripts/python.exe" ]]; then
  python_exe="$project_root/services/tts-service/.venv/Scripts/python.exe"
elif [[ -f "$project_root/services/tts-service/.venv/bin/python" ]]; then
  python_exe="$project_root/services/tts-service/.venv/bin/python"
else
  echo 'ไม่พบ Python venv ที่ services/tts-service/.venv' >&2
  exit 1
fi

exec "$python_exe" "$project_root/scripts/tts_file.py" "$@"
