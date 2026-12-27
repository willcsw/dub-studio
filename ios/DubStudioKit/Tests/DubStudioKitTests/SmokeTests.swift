import XCTest
@testable import DubStudioKit

final class SmokeTests: XCTestCase {
    func testName() {
        XCTAssertEqual(DubStudioKit.name, "DubStudioKit")
    }
}
