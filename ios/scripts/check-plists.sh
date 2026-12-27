#!/usr/bin/env bash
# Info-Debug.plist must equal Info.plist apart from NSAppTransportSecurity (Debug allows
# local networking for the test server). Run after editing either file or project.yml's
# info properties (xcodegen rewrites Info.plist).
set -euo pipefail
cd "$(dirname "$0")/.."

tmp="$(mktemp -d)"
trap 'rm -rf "$tmp"' EXIT

for name in Info Info-Debug; do
  cp "DubStudio/$name.plist" "$tmp/$name.plist"
  plutil -remove NSAppTransportSecurity "$tmp/$name.plist" >/dev/null 2>&1 || true
  plutil -convert xml1 "$tmp/$name.plist"
done

if diff -u "$tmp/Info.plist" "$tmp/Info-Debug.plist"; then
  echo "check-plists: Info.plist and Info-Debug.plist match (ignoring NSAppTransportSecurity)"
else
  echo "check-plists: Info-Debug.plist has drifted from Info.plist; copy the change across" >&2
  exit 1
fi
