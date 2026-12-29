import XCTest

/// End-to-end flows against the LOCAL test server, signed in as the seeded test member.
/// Run through `scripts/ui-test.sh`, which reseeds, mints the token and passes
/// `UI_TEST_TOKEN` / `UI_TEST_API_BASE` (from TEST_RUNNER_* variables).
///
/// The seeded "Sample job" (ru → zh) has 4 lines; line 3's translation is "这个字很少见：𠀋 字".
final class FlowTests: XCTestCase {
    private static let sampleJob = "Sample job"

    override func setUpWithError() throws {
        continueAfterFailure = false
        let env = ProcessInfo.processInfo.environment
        guard env["UI_TEST_TOKEN"]?.isEmpty == false, env["UI_TEST_API_BASE"]?.isEmpty == false else {
            throw XCTSkip("Run through scripts/ui-test.sh (needs UI_TEST_TOKEN and UI_TEST_API_BASE).")
        }
    }

    // MARK: Tests

    @MainActor
    func testSignedInListShowsSampleJob() {
        let app = launch()
        let row = element(app, containing: Self.sampleJob)
        XCTAssertTrue(row.waitForExistence(timeout: 20), "the jobs list shows the seeded job")
        XCTAssertTrue(app.navigationBars["Jobs"].exists)
    }

    @MainActor
    func testCreateLinkJobReachesDone() {
        let app = launch()
        XCTAssertTrue(element(app, containing: Self.sampleJob).waitForExistence(timeout: 20))

        app.buttons["newJobButton"].tap()
        let link = app.buttons["Link"]
        XCTAssertTrue(link.waitForExistence(timeout: 10))
        link.tap()

        let field = app.textFields["linkField"]
        XCTAssertTrue(field.waitForExistence(timeout: 5))
        field.tap()
        field.typeText("https://www.youtube.com/watch?v=dQw4w9WgXcQ")
        app.buttons["findButton"].tap()

        let create = app.buttons["createJobButton"]
        XCTAssertTrue(waitUntil(timeout: 30) { create.isEnabled }, "Find resolves the link and Create enables")
        create.tap()

        // The new job opens; the fake pipeline finishes in seconds to a minute.
        XCTAssertTrue(app.staticTexts["Test video"].firstMatch.waitForExistence(timeout: 30), "the new job's page opens")
        XCTAssertTrue(app.staticTexts["Done"].waitForExistence(timeout: 240), "the job reaches Done")
        XCTAssertTrue(app.staticTexts["Transcript"].exists)
    }

    @MainActor
    func testCommentOnLineAndResolve() {
        let app = launch()
        openSampleJob(app)

        // Line actions live in the line's "…" menu (a long-press selects text instead).
        let menu = app.buttons["lineMenu-2"]
        scrollIntoView(menu, in: app)
        menu.tap()
        let commentOnLine = app.buttons["Comment on line"]
        XCTAssertTrue(commentOnLine.waitForExistence(timeout: 5))
        commentOnLine.tap()

        let body = "UI test comment \(Int(Date().timeIntervalSince1970))"
        let field = app.descendants(matching: .any)["commentField"].firstMatch
        XCTAssertTrue(field.waitForExistence(timeout: 10), "the composer opens")
        XCTAssertTrue(element(app, containing: "今天我们来聊聊语言。").exists, "the composer quotes the line")
        field.tap()
        field.typeText(body)
        app.buttons["commentSubmit"].tap()

        XCTAssertTrue(element(app, containing: body).waitForExistence(timeout: 15), "the thread shows the posted comment")
        let resolve = app.buttons["resolveThread"]
        XCTAssertTrue(resolve.waitForExistence(timeout: 10))
        resolve.tap()

        // Resolving closes the thread (as on the web); it moves to the Resolved tab.
        let comments = app.buttons["commentsButton"]
        XCTAssertTrue(waitUntil(timeout: 15) { comments.label.hasPrefix("Comments (0)") }, "no open comments are left")
        comments.tap()
        let resolvedTab = app.buttons["Resolved"]
        XCTAssertTrue(resolvedTab.waitForExistence(timeout: 10))
        resolvedTab.tap()
        XCTAssertTrue(element(app, containing: body).waitForExistence(timeout: 10), "the thread is listed as resolved")
    }

    @MainActor
    func testSelectWordThenComment() {
        let app = launch()
        openSampleJob(app)
        selectLastCharacterOfLine3(app)

        let comment = app.menuItems["Comment"]
        XCTAssertTrue(comment.waitForExistence(timeout: 5), "the edit menu offers Comment")
        comment.tap()

        XCTAssertTrue(app.descendants(matching: .any)["commentField"].firstMatch.waitForExistence(timeout: 10),
                      "the composer opens")
        XCTAssertTrue(app.staticTexts["字"].waitForExistence(timeout: 5), "the composer quotes 字")
    }

    @MainActor
    func testSelectWordThenAskAI() {
        let app = launch()
        openSampleJob(app)
        selectLastCharacterOfLine3(app)

        let ask = app.menuItems["Ask AI"]
        XCTAssertTrue(ask.waitForExistence(timeout: 5), "the edit menu offers Ask AI")
        ask.tap()

        let field = app.descendants(matching: .any)["commentField"].firstMatch
        XCTAssertTrue(field.waitForExistence(timeout: 10), "the question box opens")
        XCTAssertEqual(field.value as? String, "Explain this and check the translation", "the question is prefilled")
        app.buttons["commentSubmit"].tap()

        // The local server's fake model answers "**Test answer.**\n\n- It reads well." as PodBridge AI.
        XCTAssertTrue(element(app, containing: "It reads well.").waitForExistence(timeout: 30), "the AI answer arrives")
        XCTAssertTrue(element(app, containing: "PodBridge AI").exists, "the answer is from PodBridge AI")
        XCTAssertTrue(app.buttons["askAIFollowUp"].waitForExistence(timeout: 10), "the thread offers an Ask AI follow-up")
    }

    /// Double-tap line 3's last character, "字", which opens the edit menu on it.
    @MainActor
    private func selectLastCharacterOfLine3(_ app: XCUIApplication) {
        // Lines load lazily: bring line 3 on screen. Selectable text needs the comments to have
        // loaded (then lines are UITextViews).
        scrollIntoView(app.buttons["lineMenu-3"], in: app)
        let line = app.textViews.matching(NSPredicate(format: "value CONTAINS %@", "很少见")).firstMatch
        XCTAssertTrue(line.waitForExistence(timeout: 20), "line 3's translation is selectable text")
        scrollIntoView(line, in: app)

        // Double-tap the last character, "字" (the line is "这个字很少见：𠀋 字"): the text's own
        // element spans exactly the glyphs, so its right edge minus half a character is on 字.
        let glyphs = line.textViews.matching(NSPredicate(format: "label CONTAINS %@", "很少见")).firstMatch
        let textFrame = glyphs.exists ? glyphs.frame : line.frame
        let charWidth = textFrame.height * 0.75   // a full-width character at this line height
        line.coordinate(withNormalizedOffset: .zero)
            .withOffset(CGVector(dx: textFrame.maxX - line.frame.minX - charWidth / 2, dy: textFrame.height / 2))
            .doubleTap()
    }

    @MainActor
    func testEditLine() {
        let app = launch()
        openSampleJob(app)

        let menu = app.buttons["lineMenu-1"]
        scrollIntoView(menu, in: app)
        menu.tap()
        let edit = app.buttons["Edit line"]
        XCTAssertTrue(edit.waitForExistence(timeout: 5))
        edit.tap()

        let editor = app.textViews["lineEditor"]
        XCTAssertTrue(editor.waitForExistence(timeout: 10))
        XCTAssertTrue(app.staticTexts["Привет, добро пожаловать."].exists, "the sheet shows the original")
        editor.tap()
        let current = (editor.value as? String) ?? ""
        editor.typeText(String(repeating: XCUIKeyboardKey.delete.rawValue, count: current.count + 4))
        let text = "UI test edit \(Int(Date().timeIntervalSince1970))"
        editor.typeText(text)
        app.buttons["saveLineButton"].tap()

        XCTAssertTrue(waitUntil(timeout: 15) { !editor.exists }, "the sheet closes after saving")
        XCTAssertTrue(element(app, containing: text).waitForExistence(timeout: 15), "the line shows the new translation")
        XCTAssertTrue(app.staticTexts["Edited"].firstMatch.waitForExistence(timeout: 15), "the line is marked Edited")
    }

    @MainActor
    func testLargestTextSize() throws {
        let app = launch(extra: ["-UIPreferredContentSizeCategoryName", "UICTContentSizeCategoryAccessibilityXXXL"])
        openSampleJob(app)

        // The header, steps and every line (they load lazily as the page scrolls).
        let width = app.windows.firstMatch.frame.width
        var offenders: [String] = []
        for pass in 0..<10 {
            let snapshot = try app.snapshot()
            collectTooWide(snapshot, width: width, into: &offenders)
            if pass % 3 == 0 {   // kept for a by-eye check of wrapping
                let shot = XCTAttachment(screenshot: app.screenshot())
                shot.name = "AX5 page \(pass / 3 + 1)"
                shot.lifetime = .keepAlways
                add(shot)
            }
            if pass < 9 { app.swipeUp() }
        }
        XCTAssertTrue(app.buttons["lineMenu-4"].exists, "scrolled down to the last line")
        XCTAssertTrue(offenders.isEmpty, "elements wider than the screen (\(width) pt):\n" + Set(offenders).sorted().joined(separator: "\n"))
    }

    // MARK: Helpers

    @MainActor
    private func launch(extra: [String] = []) -> XCUIApplication {
        let env = ProcessInfo.processInfo.environment
        let app = XCUIApplication()
        app.launchArguments = ["-uiTestToken", env["UI_TEST_TOKEN"] ?? "", "-apiBase", env["UI_TEST_API_BASE"] ?? ""] + extra
        app.launch()
        return app
    }

    @MainActor
    private func openSampleJob(_ app: XCUIApplication) {
        let row = app.cells.containing(NSPredicate(format: "label CONTAINS %@", Self.sampleJob)).firstMatch
        let anyRow = element(app, containing: Self.sampleJob)
        XCTAssertTrue(anyRow.waitForExistence(timeout: 20), "the jobs list shows the seeded job")
        (row.exists ? row : anyRow).tap()
        XCTAssertTrue(app.staticTexts["Transcript"].waitForExistence(timeout: 20), "the job page opens")
    }

    /// Any element whose label or value contains `text`.
    @MainActor
    private func element(_ app: XCUIApplication, containing text: String) -> XCUIElement {
        app.descendants(matching: .any)
            .matching(NSPredicate(format: "label CONTAINS %@ OR value CONTAINS %@", text, text))
            .firstMatch
    }

    /// Swipe the job page until `element` sits in the upper part of the screen (clear of the player bar).
    @MainActor
    private func scrollIntoView(_ element: XCUIElement, in app: XCUIApplication) {
        let window = app.windows.firstMatch.frame
        for _ in 0..<15 {
            if element.exists, element.isHittable {
                let f = element.frame
                if f.minY > window.minY + 120, f.maxY < window.minY + window.height * 0.6 { return }
                if f.minY <= window.minY + 120 {
                    app.swipeDown(velocity: .slow)
                    continue
                }
            }
            let start = app.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.6))
            start.press(forDuration: 0.05, thenDragTo: app.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.35)))
        }
        XCTAssertTrue(element.exists && element.isHittable, "scrolled \(element) into view")
    }

    @MainActor
    private func waitUntil(timeout: TimeInterval, _ condition: @escaping () -> Bool) -> Bool {
        let deadline = Date().addingTimeInterval(timeout)
        while Date() < deadline {
            if condition() { return true }
            RunLoop.current.run(until: Date().addingTimeInterval(0.25))
        }
        return condition()
    }

    @MainActor
    private func collectTooWide(_ s: XCUIElementSnapshot, width: CGFloat, into out: inout [String]) {
        let f = s.frame
        if s.elementType != .application, s.elementType != .window, !f.isEmpty, f.width > width + 0.5 {
            out.append("\(s.elementType.rawValue) “\(s.label)” \(s.identifier) width \(f.width)")
        }
        for child in s.children { collectTooWide(child, width: width, into: &out) }
    }
}
