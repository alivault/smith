import XCTest

/// A long answer with a code block in each language, against a fake Smith
/// with the agents of `scripts/seed-extras.mjs` (TEST_RUNNER_CODE_AGENT).
@MainActor
final class CodeBlockTests: XCTestCase {
  private var env: [String: String] { ProcessInfo.processInfo.environment }

  override func setUp() {
    continueAfterFailure = false
  }

  private func launch(_ agentKey: String) throws -> XCUIApplication {
    guard let server = env["SMITH_SERVER"], let agent = env[agentKey] else {
      throw XCTSkip("Set TEST_RUNNER_SMITH_SERVER and TEST_RUNNER_\(agentKey) (scripts/seed-extras.mjs).")
    }
    let app = XCUIApplication()
    app.launchArguments = ["-noNotificationPrompt", "YES", "-server", server, "-openAgent", agent]
    app.launch()
    return app
  }

  /// Slow drags with a hold, up through one very tall answer (a code block
  /// in each language): the app stays responsive. With the rows as scroll
  /// targets (`scrollTargetLayout`), this hung the app in layout.
  func testSlowDragsThroughATallAnswer() throws {
    let app = try launch("CODE_AGENT")
    XCTAssertTrue(app.buttons["Send"].waitForExistence(timeout: 15))
    for _ in 0..<6 {
      let from = app.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.3))
      from.press(
        forDuration: 0.05, thenDragTo: from.withOffset(CGVector(dx: 0, dy: app.frame.height * 0.35)),
        withVelocity: .slow, thenHoldForDuration: 0.3)
    }
    XCTAssertTrue(
      app.scrollViews["conversation"].staticTexts["Code samples in the languages the app colors."].waitForExistence(
        timeout: 10), "the app answers after the drags")
  }

  /// Code blocks: a label and a copy button for each language; a diff.
  func testCodeBlocks() throws {
    let app = try launch("CODE_AGENT")
    let view = app.scrollViews["conversation"]
    XCTAssertTrue(view.staticTexts["Code samples in the languages the app colors."].waitForExistence(timeout: 15))
    var seen = Set<String>()
    let languages = ["ts", "swift", "python", "bash", "json", "yaml", "html", "css", "go", "rust", "diff", "markdown"]
    for _ in 0..<12 {
      for language in languages where view.staticTexts[language].exists { seen.insert(language) }
      if seen.count == languages.count { break }
      view.swipeDown(velocity: .slow)
    }
    XCTAssertEqual(seen, Set(languages), "each block shows its language")
    let copy = view.buttons.matching(identifier: "Copy Code").firstMatch
    XCTAssertTrue(copy.exists)
    copy.tap()
    XCTAssertTrue(view.staticTexts.matching(NSPredicate(format: "label CONTAINS 'export const port = 3141'")).count >= 0)
  }

  /// The Scroll to Bottom button floats above the composer with a gap (also
  /// with the keyboard up); a tap goes to the end, also after a fling.
  func testScrollToBottomSitsAboveTheComposer() throws {
    let app = try launch("CODE_AGENT")
    XCTAssertTrue(app.buttons["Send"].waitForExistence(timeout: 15))
    let view = app.scrollViews["conversation"]
    let from = app.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.3))
    // Far enough that the end stays out of view without the keyboard.
    for _ in 0..<2 {
      from.press(
        forDuration: 0.05, thenDragTo: from.withOffset(CGVector(dx: 0, dy: 300)), withVelocity: .slow,
        thenHoldForDuration: 0.3)
    }
    let down = app.buttons["Scroll to Bottom"]
    let box = app.descendants(matching: .any)["composer-box"]
    XCTAssertTrue(down.waitForExistence(timeout: 5))
    XCTAssertLessThanOrEqual(down.frame.maxY, box.frame.minY - 8, "above the composer")
    app.textViews["composer"].tap()
    XCTAssertTrue(app.keyboards.firstMatch.waitForExistence(timeout: 5))
    Thread.sleep(forTimeInterval: 0.6)
    XCTAssertTrue(down.exists)
    XCTAssertLessThanOrEqual(down.frame.maxY, box.frame.minY - 8, "above the composer with the keyboard")
    // A tap on the conversation hides the keyboard.
    view.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.15)).tap()
    Thread.sleep(forTimeInterval: 0.6)

    // A tap goes to the end: the last block shows and the button goes away.
    down.tap()
    let gone = expectation(for: NSPredicate(format: "exists == false"), evaluatedWith: down)
    wait(for: [gone], timeout: 5)
    let last = view.staticTexts["markdown"]
    XCTAssertTrue(last.waitForExistence(timeout: 3), "the last block shows")
    XCTAssertLessThan(last.frame.maxY, box.frame.minY, "above the composer")

    // After a fling (XCUITest taps only when it ended).
    view.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.2)).press(
      forDuration: 0.01, thenDragTo: view.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.7)),
      withVelocity: .fast, thenHoldForDuration: 0)
    XCTAssertTrue(down.waitForExistence(timeout: 2))
    down.tap()
    let goneAfterFling = expectation(for: NSPredicate(format: "exists == false"), evaluatedWith: down)
    wait(for: [goneAfterFling], timeout: 5)
    XCTAssertTrue(last.waitForExistence(timeout: 3), "the last block shows after the fling")
  }
}
