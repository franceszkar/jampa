#!/usr/bin/env bash
set -euo pipefail

project_root="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
manager_url="${SERVICE_MANAGER_URL:-http://127.0.0.1:8080}"
panel_url="http://127.0.0.1:3000"
manager_pid=""
panel_pid=""
open_browser=true
[[ "${1:-}" == "--no-open" ]] && open_browser=false

command -v curl >/dev/null 2>&1 || { echo 'curl is required.' >&2; exit 1; }
[[ -f "$project_root/.env" ]] || { echo 'Missing .env at the project root.' >&2; exit 1; }
[[ -d "$project_root/control-panel/node_modules" ]] || {
  echo 'Control Panel dependencies are missing. Run: bash scripts/setup-native.sh' >&2
  exit 1
}

cleanup() {
  echo
  echo 'Stopping the Control Panel shell. Managed JAMPA services are left running.'
  [[ -z "$panel_pid" ]] || kill "$panel_pid" 2>/dev/null || true
  [[ -z "$manager_pid" ]] || kill "$manager_pid" 2>/dev/null || true
}
trap cleanup EXIT INT TERM

service_state=""
panel_state=""

monitor() {
  echo 'Monitoring JAMPA. Press Ctrl+C to stop processes started by this script.'
  while true; do
    local next_service_state="offline"
    local next_panel_state="offline"
    curl --silent --fail --max-time 2 "$manager_url/health" >/dev/null 2>&1 && next_service_state="online"
    curl --silent --fail --max-time 2 "$panel_url" >/dev/null 2>&1 && next_panel_state="online"

    if [[ "$next_service_state" != "$service_state" || "$next_panel_state" != "$panel_state" ]]; then
      printf '[monitor] Service Manager: %s | Next.js: %s\n' "$next_service_state" "$next_panel_state"
      service_state="$next_service_state"
      panel_state="$next_panel_state"
    fi

    if [[ -n "$manager_pid" ]] && ! kill -0 "$manager_pid" 2>/dev/null; then
      echo '[monitor] Service Manager process exited.' >&2
      return 1
    fi
    if [[ -n "$panel_pid" ]] && ! kill -0 "$panel_pid" 2>/dev/null; then
      echo '[monitor] Next.js process exited.' >&2
      return 1
    fi
    sleep 3
  done
}

if curl --silent --fail --max-time 2 "$manager_url/health" >/dev/null 2>&1; then
  echo "Service Manager is already running at $manager_url"
else
  echo 'Starting Python Service Manager...'
  python_exe="$project_root/control-plane/api/.venv/Scripts/python.exe"
  [[ -f "$python_exe" ]] || python_exe="$project_root/control-plane/api/.venv/bin/python"
  [[ -f "$python_exe" ]] || { echo 'Service Manager environment is missing. Run: bash scripts/setup-native.sh' >&2; exit 1; }
  (cd "$project_root/control-plane/api" && exec "$python_exe" -m uvicorn app.main:app --host 127.0.0.1 --port 8080) &
  manager_pid=$!
  for _ in {1..20}; do
    curl --silent --fail --max-time 2 "$manager_url/health" >/dev/null 2>&1 && break
    kill -0 "$manager_pid" 2>/dev/null || { echo 'Service Manager exited during startup.' >&2; exit 1; }
    sleep 0.5
  done
  curl --silent --fail --max-time 2 "$manager_url/health" >/dev/null || {
    echo 'Service Manager did not become ready.' >&2
    exit 1
  }
fi

echo 'Applying Full profile: Discord, TTS, STT, and Agent...'
curl --silent --show-error --fail --max-time 120 \
  --request POST "$manager_url/api/profiles/full" >/dev/null

if curl --silent --fail --max-time 2 "$panel_url" >/dev/null 2>&1; then
  echo "Next.js Control Panel is already running at $panel_url"
else
  echo 'Starting Next.js Control Panel...'
  (cd "$project_root/control-panel" && exec npm run dev) &
  panel_pid=$!
  for _ in {1..30}; do
    curl --silent --fail --max-time 2 "$panel_url" >/dev/null 2>&1 && break
    kill -0 "$panel_pid" 2>/dev/null || { echo 'Control Panel exited during startup.' >&2; exit 1; }
    sleep 0.5
  done
fi

echo
echo "JAMPA Control Panel: $panel_url"
echo "$manager_url remains the lifecycle owner. Model services may continue loading in the background."

if [[ "$open_browser" == true ]]; then
  if command -v explorer.exe >/dev/null 2>&1; then
    explorer.exe "$panel_url" >/dev/null 2>&1 &
  elif command -v xdg-open >/dev/null 2>&1; then
    xdg-open "$panel_url" >/dev/null 2>&1 &
  elif command -v open >/dev/null 2>&1; then
    open "$panel_url" >/dev/null 2>&1 &
  else
    echo "Open this URL manually: $panel_url"
  fi
fi

monitor
