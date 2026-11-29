#!/bin/sh
# Take the README screenshots (light and dark) on an iPhone and an iPad
# simulator, against a fake Smith that `scripts/prepare-screenshots.sh`,
# `seed-subagents.mjs`, and `seed-extras.mjs` set up. Export
# TEST_RUNNER_SHOT_AGENTS and TEST_RUNNER_SHOT_EXTRAS first (see the README).
#
#   scripts/screenshots.sh http://127.0.0.1:3263 <iphone-udid> <ipad-udid>
set -eu
cd "$(dirname "$0")/.."
server="$1"; shift
out="$PWD/docs/screenshots"
mkdir -p "$out"
for device in "$@"; do
  xcrun simctl boot "$device" 2>/dev/null || true
  xcrun simctl bootstatus "$device" -b >/dev/null
  xcrun simctl status_bar "$device" override --time 9:41 --batteryState charged --batteryLevel 100 --cellularBars 4 --wifiBars 3 || true
  for appearance in light dark; do
    xcrun simctl ui "$device" appearance "$appearance"
    TEST_RUNNER_SMITH_SERVER="$server" TEST_RUNNER_SCREENSHOT_DIR="$out" TEST_RUNNER_SHOT_SUFFIX="-$appearance" \
      xcodebuild -project Smith.xcodeproj -scheme SmithUITests -derivedDataPath build \
      -destination "platform=iOS Simulator,id=$device" -only-testing:SmithUITests/ScreenshotTests \
      -test-timeouts-enabled YES -default-test-execution-time-allowance 240 -maximum-test-execution-time-allowance 420 \
      test -quiet
  done
  xcrun simctl ui "$device" appearance light
done
