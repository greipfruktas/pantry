#!/usr/bin/env bash
set -euo pipefail

E2E_SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
E2E_PROJECT_DIR="$(cd "$E2E_SCRIPT_DIR/.." && pwd)"
cd "$E2E_PROJECT_DIR"

E2E_ENV_FILE="${E2E_ENV_FILE:-tests/e2e/native-photo.env.example}"
if [[ ! -f "$E2E_ENV_FILE" ]]; then
  echo "Native photo E2E environment file not found: $E2E_ENV_FILE" >&2
  exit 1
fi
set -a
# shellcheck disable=SC1090
source "$E2E_ENV_FILE"
set +a

required_environment=(
  APP_ID
  E2E_ANDROID_DEVICE
  E2E_APP_SUPABASE_URL_ANDROID
  E2E_EMAIL
  E2E_PASSWORD
  E2E_FIXTURE_PROVIDER_KEY
  E2E_PROVIDER_EDGE_URL
  E2E_PLATFORM
  E2E_PROVIDER_PORT
  E2E_METRO_PORT
)
for variable_name in "${required_environment[@]}"; do
  if [[ -z "${!variable_name:-}" ]]; then
    echo "Missing required native photo E2E variable: $variable_name" >&2
    exit 1
  fi
done
if [[ "$E2E_PLATFORM" != "android" ]]; then
  echo "The camera E2E harness requires E2E_PLATFORM=android; iOS Simulator has no camera." >&2
  exit 1
fi

required_commands=(adb curl docker maestro node npm npx)
check_status=0
for command_name in "${required_commands[@]}"; do
  if ! command -v "$command_name" >/dev/null 2>&1; then
    echo "Missing native photo E2E prerequisite: $command_name" >&2
    check_status=1
  fi
done
bash -n "$0"
if [[ "$check_status" -ne 0 ]]; then
  exit "$check_status"
fi

npx deno run \
  --allow-env=APP_ID,E2E_ANDROID_DEVICE,E2E_APP_SUPABASE_URL_ANDROID,E2E_EMAIL,E2E_PLATFORM,E2E_PROVIDER_EDGE_URL,E2E_PROVIDER_PORT \
  --allow-run=adb tests/e2e/native-photo/preflight.ts
if [[ "${1:-}" == "--check" ]]; then
  exit 0
fi

if ! docker info >/dev/null 2>&1; then
  echo "Docker is required and must be running for the local Supabase stack." >&2
  exit 1
fi

E2E_RUNTIME_DIR="$(mktemp -d)"
E2E_FIXTURE_PID=''
E2E_FUNCTIONS_PID=''
E2E_METRO_PID=''
E2E_STACK_STARTED=false

cleanup_native_photo_e2e() {
  for process_id in "$E2E_METRO_PID" "$E2E_FUNCTIONS_PID" "$E2E_FIXTURE_PID"; do
    if [[ -n "$process_id" ]]; then
      kill "$process_id" >/dev/null 2>&1 || true
      wait "$process_id" >/dev/null 2>&1 || true
    fi
  done
  if [[ "$E2E_STACK_STARTED" == true ]]; then
    npx supabase stop --no-backup >/dev/null 2>&1 || true
  fi
  rm -rf "$E2E_RUNTIME_DIR"
}
trap cleanup_native_photo_e2e EXIT
trap 'exit 130' INT
trap 'exit 143' TERM

wait_for_url() {
  local readiness_url="$1"
  local label="$2"
  local attempt
  for attempt in $(seq 1 60); do
    if curl --connect-timeout 2 --max-time 2 --silent --output /dev/null "$readiness_url"; then
      return 0
    fi
    sleep 1
  done
  echo "Timed out waiting for $label at $readiness_url" >&2
  return 1
}

echo "Resetting the local Supabase database and native photo fixture account."
npx supabase start
E2E_STACK_STARTED=true
npx supabase db reset --local
npx supabase status -o env > "$E2E_RUNTIME_DIR/supabase.env"
set -a
# Supabase CLI emits quoted NAME=value entries for the local stack.
# shellcheck disable=SC1091
source "$E2E_RUNTIME_DIR/supabase.env"
set +a

for local_variable in API_URL ANON_KEY SERVICE_ROLE_KEY; do
  if [[ -z "${!local_variable:-}" ]]; then
    echo "Supabase status did not provide $local_variable" >&2
    exit 1
  fi
done

E2E_FIXTURE_PROVIDER_KEY="$E2E_FIXTURE_PROVIDER_KEY" \
E2E_FIXTURE_PROVIDER_PORT="$E2E_PROVIDER_PORT" \
  npx deno run --allow-env=E2E_FIXTURE_PROVIDER_KEY,E2E_FIXTURE_PROVIDER_PORT \
  --allow-net tests/e2e/native-photo/fixture-provider.ts \
  > "$E2E_RUNTIME_DIR/fixture-provider.log" 2>&1 &
E2E_FIXTURE_PID=$!
wait_for_url "http://127.0.0.1:$E2E_PROVIDER_PORT/health" "fixture provider"

{
  printf 'VISION_AI_API_KEY=%s\n' "$E2E_FIXTURE_PROVIDER_KEY"
  printf 'VISION_AI_API_URL=%s/vision\n' "${E2E_PROVIDER_EDGE_URL%/}"
  printf 'VISION_AI_MODEL=fixture-vision\n'
  printf 'RECIPE_AI_API_KEY=%s\n' "$E2E_FIXTURE_PROVIDER_KEY"
  printf 'RECIPE_AI_API_URL=%s/recipes\n' "${E2E_PROVIDER_EDGE_URL%/}"
  printf 'RECIPE_AI_MODEL=fixture-recipes\n'
} > "$E2E_RUNTIME_DIR/functions.env"

npx supabase functions serve --env-file "$E2E_RUNTIME_DIR/functions.env" \
  > "$E2E_RUNTIME_DIR/functions.log" 2>&1 &
E2E_FUNCTIONS_PID=$!
wait_for_url "${API_URL%/}/functions/v1/recognize-ingredients" "local Edge Functions"

E2E_SUPABASE_URL="$API_URL" \
E2E_SERVICE_ROLE_KEY="$SERVICE_ROLE_KEY" \
E2E_EMAIL="$E2E_EMAIL" \
E2E_PASSWORD="$E2E_PASSWORD" \
  npx deno run --allow-env=E2E_SUPABASE_URL,E2E_SERVICE_ROLE_KEY,E2E_EMAIL,E2E_PASSWORD \
  --allow-net tests/e2e/native-photo/provision-account.ts

E2E_APP_SUPABASE_URL="$E2E_APP_SUPABASE_URL_ANDROID"

CI=1 \
E2E_NATIVE_PHOTO_BUILD=1 \
EXPO_PUBLIC_SUPABASE_URL="$E2E_APP_SUPABASE_URL" \
EXPO_PUBLIC_SUPABASE_ANON_KEY="$ANON_KEY" \
  npx expo start --dev-client --port "$E2E_METRO_PORT" \
  > "$E2E_RUNTIME_DIR/metro.log" 2>&1 &
E2E_METRO_PID=$!
wait_for_url "http://127.0.0.1:$E2E_METRO_PORT" "Expo development server"

E2E_NATIVE_PHOTO_BUILD=1 \
EXPO_PUBLIC_SUPABASE_URL="$E2E_APP_SUPABASE_URL" \
EXPO_PUBLIC_SUPABASE_ANON_KEY="$ANON_KEY" \
  npx expo "run:${E2E_PLATFORM}" --device "$E2E_ANDROID_DEVICE" --app-id "$APP_ID" \
  --no-bundler --port "$E2E_METRO_PORT"

APP_ID="$APP_ID" E2E_EMAIL="$E2E_EMAIL" E2E_PASSWORD="$E2E_PASSWORD" \
  maestro --device "$E2E_ANDROID_DEVICE" test tests/e2e/manual-mobile.yaml tests/e2e/mobile-photo.yaml
