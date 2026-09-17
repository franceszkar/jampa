#!/usr/bin/env bash
set -euo pipefail

project_root="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
test -f "$project_root/.env" || { echo 'ไม่พบ .env ที่ root ของโปรเจกต์'; exit 1; }

# รองรับทั้ง Git Bash บน Windows และ Bash บน WSL/Linux
if [[ -f "$project_root/tts-server/.venv/Scripts/python.exe" ]]; then
  python_exe="$project_root/tts-server/.venv/Scripts/python.exe"
elif [[ -f "$project_root/tts-server/.venv/bin/python" ]]; then
  python_exe="$project_root/tts-server/.venv/bin/python"
else
  echo 'ไม่พบ Python venv ที่ tts-server/.venv'
  exit 1
fi

cd "$project_root/tts-server"
echo 'กำลังเปิด TTS server ที่ http://127.0.0.1:8000'
exec "$python_exe" -m uvicorn app.main:app --host 127.0.0.1 --port 8000

