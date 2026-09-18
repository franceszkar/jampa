#!/usr/bin/env bash
set -euo pipefail
project_root="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"

if [[ -x "$project_root/services/tts-service/.venv/bin/python" ]]; then
  python_exe="$project_root/services/tts-service/.venv/bin/python"
elif [[ -x "$project_root/services/tts-service/.venv/Scripts/python.exe" ]]; then
  python_exe="$project_root/services/tts-service/.venv/Scripts/python.exe"
else
  echo 'TTS virtual environment is missing. Run bash scripts/setup-native.sh first.' >&2
  exit 1
fi

"$python_exe" -m compileall -q \
  "$project_root/control-plane/api/app" \
  "$project_root/services/stt-service/app" \
  "$project_root/services/agent-service/app" \
  "$project_root/services/tts-service/app"

(cd "$project_root/services/tts-service" && "$python_exe" - <<'PY'
from app.normalizer import normalize_text

assert "ฮ่าๆ" in normalize_text("ตลกมาก 55555")
result = normalize_text("ดู **นี่** https://example.com เลข 12")
assert "https" not in result and "**" not in result and "สิบสอง" in result
print("TTS normalizer checks: OK")
PY
)

npm run check --prefix "$project_root/services/discord-gateway"
echo 'Native verification: OK'
