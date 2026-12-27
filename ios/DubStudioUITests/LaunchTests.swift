import XCTest

final class LaunchTests: XCTestCase {
    /// Signed out, the app opens on sign-in. Points at the local test server (never production)
    /// when run through scripts/ui-test.sh.
    /// Skipped without `UI_TEST_API_BASE`: it would otherwise call production `/api/config` and
    /// its sign-out wipes the simulator's Keychain token.
    @MainActor
    func testLaunchShowsTitle() throws {
        guard let base = ProcessInfo.processInfo.environment["UI_TEST_API_BASE"], !base.isEmpty else {
            throw XCTSkip("Run through scripts/ui-test.sh (needs UI_TEST_API_BASE).")
        }
        let app = XCUIApplication()
        app.launchArguments = ["-uiTestSignedOut", "YES", "-apiBase", base]
        app.launch()
        XCTAssertTrue(app.staticTexts["Dub Studio"].waitForExistence(timeout: 10))
        XCTAssertTrue(app.staticTexts["Sign in with your email"].exists)
    }
}
