#!/usr/bin/env bash
set -euo pipefail

# The caller has booted the simulator, installed the candidate and set SIM_UDID.
printf 'Workflow revision %s\n' "$GITHUB_SHA" > results/versions.txt
cat .maestro/candidate.txt >> results/versions.txt
xcrun simctl list devices booted >> results/versions.txt
# Capture a native launch before testing to distinguish UI failures from crashes.
xcrun simctl launch --terminate-running-process "$SIM_UDID" com.hearth.app > results/launch.txt
sleep 12
xcrun simctl io "$SIM_UDID" screenshot results/launch.png
xcrun simctl spawn "$SIM_UDID" log show --style compact --last 2m \
  --predicate 'process == "HearthQA" AND (messageType == error OR messageType == fault)' \
  | tail -50 > "$RUNNER_TEMP/launch-errors.txt" || true
python3 - "$RUNNER_TEMP/launch-errors.txt" <<'PYLOG'
import pathlib, re, sys
records = pathlib.Path(sys.argv[1]).read_text()
for item in ("dyld", "Library not loaded", "unrecognized selector", "Fatal", "EXC_BAD_ACCESS", "SIGABRT", "Exception", "Hermes", "RCTFatal", "ReactNativeJS"):
    print(item, len(re.findall(re.escape(item), records, re.IGNORECASE)))
PYLOG
xcrun simctl terminate "$SIM_UDID" com.hearth.app || true
smoke=0
maestro --device "$SIM_UDID" test --format junit --output results/report.xml \
  --test-output-dir "$RUNNER_TEMP/smoke-log" .maestro/01-welcome.yaml .maestro/02-terms.yaml .maestro/04-reset-link.yaml || smoke=$?

test -s .maestro/fixture-url.txt
test -s .maestro/fixture.txt
test -s .maestro/fixture.sha256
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
verify=0
python3 .maestro/fixture.py --verify > results/fixture.json || verify=$?
printf "Onboarding: %s, lifecycle: %s, fixture verification: %s\n" "$smoke" "$status" "$verify"
[[ "$smoke" == 0 && "$status" == 0 && "$verify" == 0 ]]
