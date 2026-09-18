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
  local environment="$directory/.venv"
  local python_exe=""

  if [[ -f "$environment/bin/python" ]]; then
    python_exe="$environment/bin/python"
  elif [[ -f "$environment/Scripts/python.exe" ]]; then
    python_exe="$environment/Scripts/python.exe"
  else
    echo "Creating virtual environment: $environment"
    "${python_cmd[@]}" -m venv "$environment"
    if [[ -f "$environment/bin/python" ]]; then
      python_exe="$environment/bin/python"
    else
      python_exe="$environment/Scripts/python.exe"
    fi
  fi

  echo "Using existing environment: $environment"
  "$python_exe" -m pip install --upgrade pip
  "$python_exe" -m pip install -r "$requirements"
}

create_environment "$project_root/services/tts-service" "$project_root/services/tts-service/requirements.txt"
create_environment "$project_root/control-plane/api" "$project_root/control-plane/api/requirements.txt"
(cd "$project_root/services/discord-gateway" && npm install)
(cd "$project_root/control-panel" && npm install)

echo 'Native dependencies installed. Run: bash scripts/start-all.sh'
