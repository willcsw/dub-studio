#!/usr/bin/env bash
# Run the iOS UI tests against the LOCAL test server (never production):
#   1. start `npm run dev:test` (port 3200, local Supabase stack, fake providers);
#   2. reseed the test data and mint a session token for the test member;
#   3. xcodegen + xcodebuild test, handing the token and API base to the tests
#      (TEST_RUNNER_* variables reach the test runner, which passes them to the app
#      as `-uiTestToken` / `-apiBase` launch arguments);
#   4. stop the server, whatever happened.
# Needs: the local Supabase stack running (`npm run db:test`) and .env.test.local.
# Usage: scripts/ui-test.sh [extra xcodebuild args, e.g. -only-testing:DubStudioUITests/FlowTests/testEditLine]
set -euo pipefail
cd "$(dirname "$0")/.."

PORT=3200
API_BASE="http://localhost:${PORT}"
DESTINATION="${UI_TEST_DESTINATION:-platform=iOS Simulator,name=iPhone 18 Pro}"
LOG="$(mktemp -t dub-ui-test-server).log"

if lsof -iTCP:"$PORT" -sTCP:LISTEN >/dev/null 2>&1; then
  echo "ui-test: port $PORT is already in use; stop that server first" >&2
  exit 1
fi

echo "ui-test: starting the test server (log: $LOG)"
# Its own process group, so stopping it also stops next dev's children.
set -m
npm run dev:test >"$LOG" 2>&1 &
SERVER_PID=$!
set +m

stop_server() {
  if kill -0 "$SERVER_PID" 2>/dev/null; then
    echo "ui-test: stopping the test server"
    kill -TERM -- "-$SERVER_PID" 2>/dev/null || kill -TERM "$SERVER_PID" 2>/dev/null || true
    for _ in $(seq 1 20); do kill -0 "$SERVER_PID" 2>/dev/null || break; sleep 0.5; done
    kill -KILL -- "-$SERVER_PID" 2>/dev/null || true
  fi
}
trap stop_server EXIT INT TERM

echo "ui-test: waiting for $API_BASE"
for i in $(seq 1 120); do
  if curl -fsS -o /dev/null "$API_BASE/api/config" 2>/dev/null; then break; fi
  if ! kill -0 "$SERVER_PID" 2>/dev/null; then
    echo "ui-test: the test server exited; last log lines:" >&2
    tail -40 "$LOG" >&2
    exit 1
  fi
  if [ "$i" -eq 120 ]; then
    echo "ui-test: the test server didn't answer within 120 s" >&2
    tail -40 "$LOG" >&2
    exit 1
  fi
  sleep 1
done

echo "ui-test: reseeding"
npx -y -p node@22 node --import tsx scripts/seed-test.ts

echo "ui-test: minting a token for test-member@dubstudio.test"
TOKEN="$(npx -y -p node@22 node --import tsx scripts/mint-token.ts test-member@dubstudio.test | tail -1)"
if [ -z "$TOKEN" ]; then
  echo "ui-test: couldn't mint a token" >&2
  exit 1
fi

echo "ui-test: running the UI tests on $DESTINATION"
cd ios
xcodegen
TEST_RUNNER_UI_TEST_TOKEN="$TOKEN" TEST_RUNNER_UI_TEST_API_BASE="$API_BASE" \
  xcodebuild test -project DubStudio.xcodeproj -scheme DubStudio -destination "$DESTINATION" \
  CODE_SIGN_IDENTITY="-" CODE_SIGNING_ALLOWED=YES CODE_SIGNING_REQUIRED=NO "$@"
