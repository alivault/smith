import XCTest
import UIKit

/// End-to-end flows against a fake Smith (`scripts/fake-smith.mjs`). Run with
///
///   TEST_RUNNER_SMITH_SERVER=http://127.0.0.1:3263 \
///   TEST_RUNNER_SCREENSHOT_DIR=/tmp/shots \
///   xcodebuild test -scheme SmithUITests -destination '…'
///
/// The tests skip when no server is set. Never point them at your real Smith:
/// they start agents.
@MainActor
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
}
