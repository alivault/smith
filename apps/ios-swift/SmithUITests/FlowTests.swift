import XCTest

/// End-to-end flows against a fake Smith (`scripts/fake-smith.mjs`). Run with
///
///   TEST_RUNNER_SMITH_SERVER=http://127.0.0.1:3263 \
///   TEST_RUNNER_SCREENSHOT_DIR=/tmp/shots \
///   xcodebuild test -scheme SmithUITests -destination '…'
///
/// The tests skip when no server is set. Never point them at your real Smith:
/// they start agents.
final class FlowTests: XCTestCase {
  private var server: String? { ProcessInfo.processInfo.environment["SMITH_SERVER"] }

  override func setUp() {
    continueAfterFailure = false
  }

  private func launch(_ extra: [String] = []) throws -> XCUIApplication {
    guard let server else { throw XCTSkip("Set TEST_RUNNER_SMITH_SERVER to a fake Smith.") }
    let app = XCUIApplication()
    app.launchArguments = ["-noNotificationPrompt", "YES", "-server", server] + extra
    app.launch()
    return app
  }

  private func shot(_ name: String) {
    guard let dir = ProcessInfo.processInfo.environment["SCREENSHOT_DIR"] else { return }
    let data = XCUIScreen.main.screenshot().pngRepresentation
    try? data.write(to: URL(fileURLWithPath: dir).appendingPathComponent("\(name).png"))
  }

  /// New agent → the agent asks a question → answer it → the answer streams.
  func testNewAgentAsksAndGetsAnAnswer() throws {
    let app = try launch()
    app.buttons["New Agent"].firstMatch.tap()
    let prompt = app.textFields["What should the agent do?"]
    XCTAssertTrue(prompt.waitForExistence(timeout: 5))
    prompt.tap()
    prompt.typeText("Please ask which database to use")
    shot("new-agent")
    app.buttons["Start"].tap()

    let option = app.buttons.matching(NSPredicate(format: "label BEGINSWITH %@", "SQLite")).firstMatch
    XCTAssertTrue(option.waitForExistence(timeout: 20), "the question card shows")
    XCTAssertTrue(app.staticTexts["The agent waits for your answer"].exists)
    shot("question")
    option.tap()

    XCTAssertTrue(app.staticTexts["Your answer"].waitForExistence(timeout: 20))
    let answer = app.staticTexts["Here is what I found in the project."]
    XCTAssertTrue(answer.waitForExistence(timeout: 30), "the agent answers after the question")
  }

  /// Send while idle, queue a follow-up while it works, then stop.
  func testSendQueueAndStop() throws {
    let app = try launch(["-openAgent", ProcessInfo.processInfo.environment["SMITH_AGENT"] ?? "smith:s2"])
    let field = app.textFields["Message"]
    XCTAssertTrue(field.waitForExistence(timeout: 15))
    field.tap()
    field.typeText("Answer slowly, no tools")
    app.buttons["Send"].tap()

    let stop = app.buttons["Stop"]
    XCTAssertTrue(stop.waitForExistence(timeout: 15), "Stop shows while the agent works")
    let queued = app.textFields["Queue a message"]
    XCTAssertTrue(queued.waitForExistence(timeout: 5))
    queued.tap()
    queued.typeText("Then summarize, no tools")
    app.buttons["Queue Message"].tap()
    XCTAssertTrue(app.staticTexts["Then summarize, no tools"].waitForExistence(timeout: 10), "the queue shows")
    app.swipeDown()  // hide the keyboard
    shot("conversation-working")

    XCTAssertTrue(stop.waitForExistence(timeout: 5))
    stop.tap()
    XCTAssertTrue(app.buttons["Send"].waitForExistence(timeout: 15), "Send comes back after Stop")
  }
}
