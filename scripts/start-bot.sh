#!/usr/bin/env bash
set -euo pipefail

project_root="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
test -f "$project_root/.env" || { echo 'ไม่พบ .env ที่ root ของโปรเจกต์'; exit 1; }
test -d "$project_root/services/discord-gateway/node_modules" || {
  echo 'ไม่พบ node_modules กรุณารัน npm install ใน services/discord-gateway ก่อน'
  exit 1
}

cd "$project_root/services/discord-gateway"
echo 'กำลังเปิด Discord bot (กด Ctrl+C เพื่อหยุด)'
exec node src/index.js
