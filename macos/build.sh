#!/bin/zsh
set -euo pipefail
cd -- "${0:A:h}"
if (( $# < 1 || $# > 2 )); then
    print -u2 'Usage: ./build.sh DASHBOARD_URL [OUTPUT_DIRECTORY]'
    exit 2
fi
DASHBOARD_URL="$1"
xcrun swift - "$DASHBOARD_URL" <<'SWIFT'
import Foundation
let value = CommandLine.arguments[1]
guard let parts = URLComponents(string: value),
      let scheme = parts.scheme?.lowercased(), ["http", "https"].contains(scheme),
      let host = parts.host, !host.isEmpty,
      parts.user == nil, parts.password == nil, parts.query == nil, parts.fragment == nil,
      parts.port.map({ (1...65535).contains($0) }) ?? true,
      parts.url != nil else {
    fputs("Invalid dashboard URL. Require http/https, a host and optional valid port; no credentials, query or fragment.\n", stderr)
    exit(2)
}
SWIFT
OUTPUT_DIRECTORY="${2:-$PWD/build}"
mkdir -p "$OUTPUT_DIRECTORY"
OUTPUT_DIRECTORY="${OUTPUT_DIRECTORY:A}"
APP="$OUTPUT_DIRECTORY/HA Menubar Remote.app"
mkdir -p "$APP/Contents/MacOS" "$APP/Contents/Resources"
xcrun swiftc -O -whole-module-optimization -target "$(uname -m)-apple-macosx12.0" -framework AppKit -framework WebKit Sources.swift -o "$APP/Contents/MacOS/HAMenubarRemote"
cp Info.plist "$APP/Contents/Info.plist"
/usr/libexec/PlistBuddy -c 'Add :HADashboardURL string' "$APP/Contents/Info.plist"
/usr/bin/plutil -replace HADashboardURL -string "$DASHBOARD_URL" "$APP/Contents/Info.plist"
plutil -lint "$APP/Contents/Info.plist"
xattr -cr "$APP"
if ! codesign --force --sign - "$APP"; then
    xattr -cr "$APP"
    codesign --force --sign - "$APP"
fi
codesign --verify --deep --strict --verbose=2 "$APP"
printf '%s\n' "$APP"
