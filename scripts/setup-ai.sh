#!/usr/bin/env bash
set -euo pipefail

project_root="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
if command -v py >/dev/null 2>&1; then python_cmd=(py -3.11)
elif command -v python3.11 >/dev/null 2>&1; then python_cmd=(python3.11)
elif command -v python3 >/dev/null 2>&1; then python_cmd=(python3)
else python_cmd=(python); fi

install_service() {
  local service="$1"
  local root="$project_root/services/$service"
  local environment="$root/.venv"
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
  if [[ "$service" == "agent-service" ]]; then
    "$python_exe" -m pip install torch==2.8.0 torchvision==0.23.0 --index-url https://download.pytorch.org/whl/cu128
  fi
  "$python_exe" -m pip install -r "$root/requirements.txt"
}

install_service stt-service
install_service agent-service
echo 'AI services installed. Model weights download on first service start.'
