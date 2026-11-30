#!/bin/sh
# Take the README screenshots (light and dark) on an iPhone and an iPad
# simulator at the same time, against a fake Smith that
# `scripts/prepare-screenshots.sh` and `seed-extras.mjs` set up. Export
# TEST_RUNNER_SHOT_AGENTS and TEST_RUNNER_CODE_AGENT first (see the README).
# The images are made smaller (1400 px on the long side) and compressed.
#
#   scripts/screenshots.sh http://127.0.0.1:3263 <iphone-udid> <ipad-udid>
set -eu
cd "$(dirname "$0")/.."
server="$1"; shift
out="$PWD/docs/screenshots"
mkdir -p "$out"
start=$(date +%s)
mkdir -p build
touch build/.screenshots-start

xcodebuild -project Smith.xcodeproj -scheme SmithUITests -derivedDataPath build \
  -destination "generic/platform=iOS Simulator" build-for-testing -quiet
for device in "$@"; do
  xcrun simctl boot "$device" 2>/dev/null || true
done
for device in "$@"; do
  xcrun simctl bootstatus "$device" -b >/dev/null
  xcrun simctl status_bar "$device" override --time 9:41 --batteryState charged --batteryLevel 100 \
    --cellularBars 4 --wifiBars 3 || true
  TEST_RUNNER_SMITH_SERVER="$server" TEST_RUNNER_SCREENSHOT_DIR="$out" \
    xcodebuild -project Smith.xcodeproj -scheme SmithUITests -derivedDataPath build \
    -destination "platform=iOS Simulator,id=$device" -only-testing:SmithUITests/ScreenshotTests \
    -test-timeouts-enabled YES -default-test-execution-time-allowance 60 -maximum-test-execution-time-allowance 60 \
    test-without-building -quiet >"build/screenshots-$device.log" 2>&1 &
done
wait
grep -h -E "error:|\*\* TEST" build/screenshots-*.log || true

# Smaller files: newer than the start, 1400 px on the long side, 8-bit.
find "$out" -name '*.png' -newer build/.screenshots-start | while read -r file; do
  sips -Z 1400 "$file" >/dev/null
  pngquant --force --skip-if-larger --output "$file" "$file" 2>/dev/null || true
done
echo "screenshots in $(( $(date +%s) - start )) s"
