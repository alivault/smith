#!/bin/sh
# Archive a Release build of the working tree and upload it to App Store
# Connect (TestFlight). It signs in with the App Store Connect API key in
# ~/.appstoreconnect/smith.env (ASC_KEY_ID, ASC_ISSUER_ID, ASC_KEY_PATH) when
# that file exists; else with the Apple account that is signed in to Xcode,
# whose token expires.
# The build number is the time (yyyyMMddHHmm), set for this build only, so
# the project does not change.
#
#   scripts/testflight.sh
#
# SMITH_IOS_TEAM: the team (default ZJDZ622NMU).
set -eu
cd "$(dirname "$0")/.."
team="${SMITH_IOS_TEAM:-ZJDZ622NMU}"
build=$(date +%Y%m%d%H%M)
out=build/testflight
archive="$out/Smith-$build.xcarchive"
mkdir -p "$out"

auth=""
env_file="${SMITH_ASC_ENV:-$HOME/.appstoreconnect/smith.env}"
if [ -f "$env_file" ]; then
  . "$env_file"
  auth="-authenticationKeyPath $ASC_KEY_PATH -authenticationKeyID $ASC_KEY_ID -authenticationKeyIssuerID $ASC_ISSUER_ID"
fi

cat >"$out/ExportOptions.plist" <<PLIST
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>method</key><string>app-store-connect</string>
  <key>destination</key><string>upload</string>
  <key>teamID</key><string>$team</string>
  <key>signingStyle</key><string>automatic</string>
  <key>manageAppVersionAndBuildNumber</key><false/>
  <key>uploadSymbols</key><true/>
</dict>
</plist>
PLIST

echo "Archiving build ${build}…"
xcodebuild -project Smith.xcodeproj -scheme Smith -configuration Release \
  -destination "generic/platform=iOS" -archivePath "$archive" -derivedDataPath build \
  DEVELOPMENT_TEAM="$team" CODE_SIGN_STYLE=Automatic CURRENT_PROJECT_VERSION="$build" \
  -allowProvisioningUpdates $auth archive >"$out/archive.log" 2>&1 \
  || { grep -E "error:" "$out/archive.log" | sort -u; echo "Archive failed (see $out/archive.log)"; exit 1; }

echo "Uploading…"
xcodebuild -exportArchive -archivePath "$archive" -exportOptionsPlist "$out/ExportOptions.plist" \
  -exportPath "$out/export-$build" -allowProvisioningUpdates $auth >"$out/upload.log" 2>&1 \
  || { grep -E "error|Error" "$out/upload.log" | sort -u | head -20; echo "Upload failed (see $out/upload.log)"; exit 1; }
grep -E "Upload succeeded|EXPORT SUCCEEDED|Uploaded" "$out/upload.log" | sort -u
echo "Build $build is uploaded. It shows in TestFlight after Apple processes it (a few minutes)."
