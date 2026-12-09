#!/bin/sh
# Build the working tree (no commit needed), install it on a connected
# iPhone, and start it. Incremental: the build folder stays, so a small
# change builds in seconds.
#
#   scripts/run-iphone.sh            # Debug (fastest build)
#   scripts/run-iphone.sh release    # Release (fast app, slower build)
#
# SMITH_IOS_DEVICE: the iPhone's UDID (default: the first paired iPhone that
# is connected, from `xcrun devicectl list devices`).
# SMITH_IOS_TEAM: the signing team (default ZJDZ622NMU).
# SMITH_IOS_SETTINGS: more build settings, for example
#   SMITH_IOS_SETTINGS="SWIFT_ACTIVE_COMPILATION_CONDITIONS=DEBUG" for a
#   Release build with the debug checks (the placement log, -openCycle).
set -eu
cd "$(dirname "$0")/.."
config=Debug
[ "${1:-}" = release ] && config=Release
team="${SMITH_IOS_TEAM:-ZJDZ622NMU}"

device="${SMITH_IOS_DEVICE:-}"
if [ -z "$device" ]; then
  json=$(mktemp)
  xcrun devicectl list devices --json-output "$json" >/dev/null 2>&1
  device=$(node -e '
    const all = JSON.parse(require("fs").readFileSync(process.argv[1], "utf8")).result.devices
      // Xcode 27 lists the simulators too ("simulated"): only real iPhones.
      .filter((d) => d.hardwareProperties.deviceType === "iPhone" && d.hardwareProperties.reality !== "simulated" && d.connectionProperties.pairingState === "paired")
    const order = (d) => ({ connected: 0, disconnected: 1 })[d.connectionProperties.tunnelState] ?? 2
    const best = all.sort((a, b) => order(a) - order(b))[0]
    if (best) console.log(best.hardwareProperties.udid)
  ' "$json")
  trash "$json" 2>/dev/null || true
fi
[ -n "$device" ] || { echo "No paired iPhone. Connect it (USB or the same network), or set SMITH_IOS_DEVICE."; exit 1; }

# Signing: Xcode needs an App ID profile for Push Notifications (the
# wildcard profile has none). Without an Xcode account, the App Store
# Connect API key in ~/.appstoreconnect/smith.env (ASC_KEY_ID,
# ASC_ISSUER_ID, ASC_KEY_PATH) lets xcodebuild make it.
auth=""
env_file="$HOME/.appstoreconnect/smith.env"
if [ -f "$env_file" ]; then
  # shellcheck disable=SC1090
  . "$env_file"
  key_path=$(eval echo "${ASC_KEY_PATH:-}")
  [ -n "${ASC_KEY_ID:-}" ] && [ -f "$key_path" ] && \
    auth="-authenticationKeyPath $key_path -authenticationKeyID $ASC_KEY_ID -authenticationKeyIssuerID ${ASC_ISSUER_ID:-}"
fi

start=$(date +%s)
log=build/run-iphone.log
mkdir -p build
xcodebuild -project Smith.xcodeproj -scheme Smith -configuration "$config" \
  -destination "id=$device" -derivedDataPath build \
  DEVELOPMENT_TEAM="$team" CODE_SIGN_STYLE=Automatic -allowProvisioningUpdates $auth ${SMITH_IOS_SETTINGS:-} \
  build >"$log" 2>&1 || true
grep -E " error:|warning: " "$log" | grep -v appintents | sort -u || true
grep -q "BUILD SUCCEEDED" "$log" || { echo "Build failed (see $log)"; exit 1; }
app="build/Build/Products/$config-iphoneos/Smith.app"
echo "built in $(( $(date +%s) - start )) s"
xcrun devicectl device install app --device "$device" "$app" 2>&1 | grep -E "App installed|error" || true
xcrun devicectl device process launch --device "$device" --terminate-existing net.aliabbas.smith.native 2>&1 \
  | grep -E "Launched|error" || true
echo "done in $(( $(date +%s) - start )) s"
