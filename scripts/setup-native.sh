#!/usr/bin/env bash
set -euo pipefail

project_root="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"

if command -v python3.11 >/dev/null 2>&1; then
  python_cmd=(python3.11)
elif command -v python3 >/dev/null 2>&1; then
  python_cmd=(python3)
elif command -v python >/dev/null 2>&1; then
  python_cmd=(python)
elif command -v py >/dev/null 2>&1; then
  # Windows Python launcher, invoked from Git Bash.
  python_cmd=(py -3.11)
else
  echo 'Python 3.11 is required.' >&2
  exit 1
fi

create_environment() {
  local directory="$1"
  local requirements="$2"
  "${python_cmd[@]}" -m venv "$directory/.venv"
  if [[ -x "$directory/.venv/bin/python" ]]; then
    "$directory/.venv/bin/python" -m pip install --upgrade pip
    "$directory/.venv/bin/python" -m pip install -r "$requirements"
  else
    "$directory/.venv/Scripts/python.exe" -m pip install --upgrade pip
    "$directory/.venv/Scripts/python.exe" -m pip install -r "$requirements"
  fi
}

create_environment "$project_root/services/tts-service" "$project_root/services/tts-service/requirements.txt"
create_environment "$project_root/control-plane/api" "$project_root/control-plane/api/requirements.txt"
npm install --prefix "$project_root/services/discord-gateway"

echo 'Native dependencies installed. Run: bash scripts/start-control.sh'
