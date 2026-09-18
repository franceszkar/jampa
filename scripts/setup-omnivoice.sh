#!/usr/bin/env bash
set -euo pipefail
project_root="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
service_root="$project_root/services/tts-service"

if command -v python3.11 >/dev/null 2>&1; then python_cmd=(python3.11)
elif command -v python3 >/dev/null 2>&1; then python_cmd=(python3)
elif command -v python >/dev/null 2>&1; then python_cmd=(python)
elif command -v py >/dev/null 2>&1; then python_cmd=(py -3.11)
else echo 'Python 3.11 is required.' >&2; exit 1
fi

"${python_cmd[@]}" -m venv "$service_root/.venv-omnivoice"
if [[ -x "$service_root/.venv-omnivoice/bin/python" ]]; then
  python_exe="$service_root/.venv-omnivoice/bin/python"
else
  python_exe="$service_root/.venv-omnivoice/Scripts/python.exe"
fi

"$python_exe" -m pip install --upgrade pip
"$python_exe" -m pip install torch==2.8.0 torchvision==0.23.0 torchaudio==2.8.0 --index-url https://download.pytorch.org/whl/cu128
"$python_exe" -m pip install -r "$service_root/requirements-omnivoice.txt"
echo 'OmniVoice environment installed. Select OmniVoice while TTS is stopped, then press Start.'
