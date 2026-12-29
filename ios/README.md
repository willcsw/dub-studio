# PodBridge iOS

SwiftUI app (iOS 17+, Swift 6, strict concurrency) over the Next.js backend.

- `DubStudio/` app target, `DubStudioKit/` local Swift package (+ `DubStudioKitTests`), `DubStudioUITests/`.
- The share extension is not part of the scaffold (added later if allowed).

## Commands

```sh
cd ios && xcodegen                      # generates DubStudio.xcodeproj (gitignored)
# Kit tests (package scheme, run from the package dir):
cd ios/DubStudioKit && xcodebuild test -scheme DubStudioKit -destination 'platform=iOS Simulator,name=iPhone 18 Pro'
# App build (unsigned simulator build):
xcodebuild -project ios/DubStudio.xcodeproj -scheme DubStudio -destination 'platform=iOS Simulator,name=iPhone 18 Pro' CODE_SIGNING_ALLOWED=NO build
```

## UI tests

```sh
scripts/ui-test.sh        # from the repo root: starts dev:test on :3200, reseeds, mints a token, runs every UI test, stops the server
scripts/ui-test.sh -only-testing:DubStudioUITests/FlowTests/testEditLine   # extra args go to xcodebuild
```

Needs the local Supabase stack (`npm run db:test`) and `.env.test.local`. The tests sign in with the Debug-only
launch arguments `-uiTestToken <token>` and `-apiBase http://localhost:3200` (never production).

## Signing

Copy `Local.xcconfig.example` to `Local.xcconfig` (gitignored) and set `DEVELOPMENT_TEAM`. It is included optionally via `Config/Base.xcconfig` (`#include?`).

## Notes

`DubStudio/Info-Debug.plist` is `Info.plist` plus `NSAppTransportSecurity.NSAllowsLocalNetworking` (Debug configuration only). Regenerate it from `Info.plist` if `project.yml` Info properties change; `ios/scripts/check-plists.sh` fails when the two drift (ignoring `NSAppTransportSecurity`).

The app icon is drawn by `swift ios/scripts/make-app-icon.swift ios/DubStudio/Assets.xcassets/AppIcon.appiconset/AppIcon.png`.
