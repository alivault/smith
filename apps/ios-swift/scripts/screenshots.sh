#!/bin/sh
set -eu
cd "$(dirname "$0")/.."
server="$1"; shift
out="$PWD/docs/screenshots"
mkdir -p "$out"
start=$(date +%s)
app=net.aliabbas.smith.native
conversation=$(echo "$SHOT_AGENTS" | cut -d, -f1)
working=$(echo "$SHOT_AGENTS" | cut -d, -f2)
question=$(echo "$SHOT_AGENTS" | cut -d, -f3)

xcodebuild -project Smith.xcodeproj -scheme Smith -derivedDataPath build \
  -destination "generic/platform=iOS Simulator" build -quiet
bundle=build/Build/Products/Debug-iphonesimulator/Smith.app

curl -sf -X POST -H 'content-type: application/json' "$server/api/prompt?context=shots&agent=$working" \
  -d '{"message":"Do 12 slow steps, short"}' >/dev/null
curl -sf -X POST -H 'content-type: application/json' "$server/api/prompt?context=shots&agent=$working" \
  -d '{"message":"Then add a test for the TTL","streamingBehavior":"followUp"}' >/dev/null

shoot() { # device kind name mode [app arguments...]
  device=$1; kind=$2; name=$3; mode=$4; shift 4
  xcrun simctl terminate "$device" $app 2>/dev/null || true
  xcrun simctl launch "$device" $app -noNotificationPrompt YES -server "$server" -appearance "$mode" "$@" >/dev/null
  sleep 3
  xcrun simctl io "$device" screenshot "$out/$kind-$name-$mode.png" >/dev/null 2>&1
}

run() { # device kind
  device=$1; kind=$2
  xcrun simctl boot "$device" 2>/dev/null || true
  xcrun simctl bootstatus "$device" -b >/dev/null
  xcrun simctl status_bar "$device" override --time 9:41 --batteryState charged --batteryLevel 100 \
    --cellularBars 4 --wifiBars 3 || true
  xcrun simctl install "$device" "$bundle"
  for mode in light dark; do
    if [ "$kind" = ipad ]; then
      shoot "$device" "$kind" agents "$mode" -openAgent "$conversation"
    else
      shoot "$device" "$kind" agents "$mode"
    fi
    shoot "$device" "$kind" conversation "$mode" -openAgent "$conversation"
    shoot "$device" "$kind" working "$mode" -openAgent "$working"
    shoot "$device" "$kind" question "$mode" -openAgent "$question"
  done
}

run "$1" iphone &
[ $# -gt 1 ] && run "$2" ipad &
wait
curl -sf -X POST "$server/api/abort?context=shots&agent=$working" -d '{}' >/dev/null || true

find "$out" -name '*.png' -newer "$bundle/Info.plist" | while read -r file; do
  sips -Z 1400 "$file" >/dev/null
  pngquant --force --skip-if-larger --output "$file" "$file" 2>/dev/null || true
done
echo "screenshots in $(( $(date +%s) - start )) s"
