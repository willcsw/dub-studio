# Dub Studio iOS

SwiftUI app (iOS 17+, Swift 6, strict concurrency) over the Next.js backend.

- `DubStudio/` app target, `DubStudioKit/` local Swift package (+ `DubStudioKitTests`), `DubStudioUITests/`.
- The share extension is not part of the scaffold (added later if allowed).

## Commands

```sh
cd ios && xcodegen                      # generates DubStudio.xcodeproj (gitignored)
# Kit tests (package scheme, run from the package dir):
cd ios/DubStudioKit && xcodebuild test -scheme DubStudioKit -destination 'platform=iOS Simulator,name=iPhone 16'
# App build (unsigned simulator build):
xcodebuild -project ios/DubStudio.xcodeproj -scheme DubStudio -destination 'platform=iOS Simulator,name=iPhone 16' CODE_SIGNING_ALLOWED=NO build
```

## Signing

Copy `Local.xcconfig.example` to `Local.xcconfig` (gitignored) and set `DEVELOPMENT_TEAM`. It is included optionally via `Config/Base.xcconfig` (`#include?`).

## Notes

`DubStudio/Info-Debug.plist` is `Info.plist` plus `NSAppTransportSecurity.NSAllowsLocalNetworking` (Debug configuration only). Regenerate it from `Info.plist` if `project.yml` Info properties change.
