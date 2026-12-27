import XCTest

final class LaunchTests: XCTestCase {
    @MainActor
    func testLaunchShowsTitle() {
        let app = XCUIApplication()
        app.launch()
        XCTAssertTrue(app.staticTexts["Dub Studio"].waitForExistence(timeout: 5))
    }
}
