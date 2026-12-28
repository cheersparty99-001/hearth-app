#!/usr/bin/env bash
set -euo pipefail

# The caller has booted the simulator, installed the candidate and set SIM_UDID.
printf 'Workflow revision %s\n' "$GITHUB_SHA" > results/versions.txt
cat .maestro/candidate.txt >> results/versions.txt
printf "%s  %s\n" "$(cat .maestro/candidate.sha256)" "$RUNNER_TEMP/hearth.tar.gz" | shasum -a 256 -c -
xcrun simctl list devices booted >> results/versions.txt
maestro --device "$SIM_UDID" test --format junit --output results/report.xml \
  --test-output-dir "$RUNNER_TEMP/smoke-log" .maestro/01-welcome.yaml .maestro/02-terms.yaml

if [[ ! -f .maestro/fixture-url.txt ]]; then
  exit 0
fi
url=$(cat .maestro/fixture-url.txt)
[[ "$url" =~ ^https://expo.dev/artifacts/eas/[a-zA-Z0-9._-]+$ ]]
curl -fsSL --retry 3 "$url" -o "$RUNNER_TEMP/fixture.tar.gz"
printf "%s  %s\n" "$(cat .maestro/fixture.sha256)" "$RUNNER_TEMP/fixture.tar.gz" | shasum -a 256 -c -
mkdir -p "$RUNNER_TEMP/fixture"
tar -xzf "$RUNNER_TEMP/fixture.tar.gz" -C "$RUNNER_TEMP/fixture"
app=$(find "$RUNNER_TEMP/fixture" -name '*.app' -type d | head -1)
test -n "$app"
test "$(/usr/libexec/PlistBuddy -c 'Print :CFBundleIdentifier' "$app/Info.plist")" = com.hearth.fixture
cat .maestro/fixture.txt >> results/versions.txt
xcrun simctl install "$SIM_UDID" "$app"
python3 .maestro/fixture.py &
service=$!
trap 'kill "$service" 2>/dev/null || true' EXIT
curl --retry 5 --retry-connrefused -fsS http://127.0.0.1:48133/verify > /dev/null
status=0
maestro --device "$SIM_UDID" test --format junit --output results/core.xml \
  --test-output-dir "$RUNNER_TEMP/core-log" \
  -e QA_EMAIL=hearth-qa-00000000000000000000000000000001@example.com \
  -e QA_PASSWORD=fixtureplaceholderonly .maestro/03-core.yaml || status=$?
python3 .maestro/fixture.py --verify > results/fixture.json
exit "$status"
