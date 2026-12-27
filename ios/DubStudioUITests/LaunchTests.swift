import XCTest

final class LaunchTests: XCTestCase {
    /// Signed out, the app opens on sign-in. Points at the local test server (never production)
    /// when run through scripts/ui-test.sh.
    @MainActor
    func testLaunchShowsTitle() {
        let app = XCUIApplication()
        var args = ["-uiTestSignedOut", "YES"]
        if let base = ProcessInfo.processInfo.environment["UI_TEST_API_BASE"], !base.isEmpty {
            args += ["-apiBase", base]
        }
        app.launchArguments = args
        app.launch()
        XCTAssertTrue(app.staticTexts["Dub Studio"].waitForExistence(timeout: 10))
        XCTAssertTrue(app.staticTexts["Sign in with your email"].exists)
    }
}
