#!/usr/bin/env bash
set -euo pipefail
project_root="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
test -f "$project_root/.env" || { echo 'ไม่พบ .env'; exit 1; }

# Git Bash ใช้โครงสร้าง venv แบบ Windows ส่วน WSL/Linux ใช้ bin/python
if [[ -x "$project_root/services/tts-service/.venv/Scripts/python.exe" ]]; then
  python_exe="$project_root/services/tts-service/.venv/Scripts/python.exe"
elif [[ -x "$project_root/services/tts-service/.venv/bin/python" ]]; then
  python_exe="$project_root/services/tts-service/.venv/bin/python"
else
  echo 'ไม่พบ Python venv กรุณาสร้าง services/tts-service/.venv ก่อน'
  exit 1
fi

test -d "$project_root/services/discord-gateway/node_modules" || {
  echo 'ไม่พบ node_modules กรุณารัน npm install ใน services/discord-gateway ก่อน'
  exit 1
}

cleanup() {
  kill "$tts_pid" "$bot_pid" 2>/dev/null || true
}
trap cleanup EXIT INT TERM

(cd "$project_root/services/tts-service" && "$python_exe" -m uvicorn app.main:app --host 127.0.0.1 --port 8000) &
tts_pid=$!
# เรียก node โดยตรงเพื่อให้ trap ปิด process จริงได้บน Git Bash และไม่ทิ้งบอทซ้ำ
(cd "$project_root/services/discord-gateway" && exec node src/index.js) &
bot_pid=$!
wait -n "$tts_pid" "$bot_pid"
