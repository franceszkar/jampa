#!/usr/bin/env bash
set -euo pipefail

project_root="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
test -f "$project_root/.env" || { echo '.env was not found at the project root'; exit 1; }

tts_model="${1:-${TTS_MODEL:-thonburian}}"
case "$tts_model" in
  thonburian) venv_name=".venv" ;;
  omnivoice) venv_name=".venv-omnivoice" ;;
  *) echo "Unknown TTS model: $tts_model (use thonburian or omnivoice)"; exit 1 ;;
esac

# Supports Git Bash on Windows and Bash on WSL/Linux.
if [[ -f "$project_root/services/tts-service/$venv_name/Scripts/python.exe" ]]; then
  python_exe="$project_root/services/tts-service/$venv_name/Scripts/python.exe"
elif [[ -f "$project_root/services/tts-service/$venv_name/bin/python" ]]; then
  python_exe="$project_root/services/tts-service/$venv_name/bin/python"
else
  echo "Python environment not found: services/tts-service/$venv_name"
  exit 1
fi

cd "$project_root/services/tts-service"
export TTS_MODEL="$tts_model"
echo "Starting $tts_model TTS server at http://127.0.0.1:8000"
exec "$python_exe" -m uvicorn app.main:app --host 127.0.0.1 --port 8000
