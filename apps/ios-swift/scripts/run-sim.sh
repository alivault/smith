#!/bin/sh
# Build the app, install it in a simulator, and start it.
#
#   scripts/run-sim.sh ["iPhone 16 Pro"] [app arguments...]
#
# The device is a simulator name or UDID (`xcrun simctl list devices`).
# For example: scripts/run-sim.sh "iPhone 16 Pro" -server http://127.0.0.1:3263
set -eu
cd "$(dirname "$0")/.."
device="${1:-iPhone 16 Pro}"
[ $# -gt 0 ] && shift
case "$device" in
  *-*-*-*-*) destination="platform=iOS Simulator,id=$device" ;;
  *) destination="platform=iOS Simulator,name=$device" ;;
esac
xcodebuild -project Smith.xcodeproj -scheme Smith -configuration Debug \
  -destination "$destination" -derivedDataPath build \
  build -quiet
xcrun simctl boot "$device" 2>/dev/null || true
open -a Simulator
xcrun simctl install "$device" build/Build/Products/Debug-iphonesimulator/Smith.app
xcrun simctl terminate "$device" net.aliabbas.smith.native 2>/dev/null || true
xcrun simctl launch "$device" net.aliabbas.smith.native "$@"
