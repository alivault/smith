import UIKit
import XCTest

/// Takes the README screenshots against a prepared fake Smith (see the README,
/// "Screenshots"), each screen in light and dark (`-appearance`), so one run
/// of about a minute makes all of them for a device.
@MainActor
final class ScreenshotTests: XCTestCase {
  nonisolated private var env: [String: String] { ProcessInfo.processInfo.environment }

  override func setUpWithError() throws {
    continueAfterFailure = true
    guard env["SMITH_SERVER"] != nil, env["SCREENSHOT_DIR"] != nil else {
      throw XCTSkip("Set TEST_RUNNER_SMITH_SERVER and TEST_RUNNER_SCREENSHOT_DIR.")
    }
  }

  /// `TEST_RUNNER_SHOT_AGENTS=<conversation>,<working>,<question>` (printed by
  /// `scripts/prepare-screenshots.sh`; a fourth entry is ignored).
  private var agents: [String] {
    (env["SHOT_AGENTS"] ?? "smith:s18,smith:s34,smith:s336").split(separator: ",").map(String.init)
  }

  /// The code agent of `scripts/seed-extras.mjs` (`TEST_RUNNER_CODE_AGENT`).
  private var codeAgent: String? { env["CODE_AGENT"] }

  private var device: String { UIDevice.current.userInterfaceIdiom == .pad ? "ipad" : "iphone" }

  private func launch(_ mode: String, _ extra: [String]) -> XCUIApplication {
    let app = XCUIApplication()
    app.launchArguments =
      ["-noNotificationPrompt", "YES", "-appearance", mode, "-server", env["SMITH_SERVER"]!] + extra
    app.launch()
    return app
  }

  private func shot(_ name: String, _ mode: String) {
    let file = "\(device)-\(name)-\(mode).png"
    let data = XCUIScreen.main.screenshot().pngRepresentation
    try? data.write(to: URL(fileURLWithPath: env["SCREENSHOT_DIR"]!).appendingPathComponent(file))
  }

  private func settle(_ seconds: Double) {
    RunLoop.current.run(until: Date().addingTimeInterval(seconds))
  }

  /// Ask the fake Smith directly.
  private func post(_ path: String, _ body: [String: String]) async throws {
    var request = URLRequest(url: URL(string: env["SMITH_SERVER"]! + path)!)
    request.httpMethod = "POST"
    request.setValue("application/json", forHTTPHeaderField: "Content-Type")
    request.httpBody = try JSONEncoder().encode(body)
    _ = try await URLSession.shared.data(for: request)
  }

  /// The agent list (on iPad, beside the conversation).
  func test1Agents() {
    for mode in ["light", "dark"] {
      let app = launch(mode, device == "ipad" ? ["-openAgent", agents[0]] : [])
      XCTAssertTrue(app.staticTexts["smith-demo"].firstMatch.waitForExistence(timeout: 10))
      settle(1.5)
      shot("agents", mode)
    }
  }

  /// A conversation with the closed composer, then the open composer with
  /// text and the keyboard.
  func test2Conversation() {
    for mode in ["light", "dark"] {
      let app = launch(mode, ["-openAgent", agents[0]])
      let field = app.textViews["composer"]
      XCTAssertTrue(field.waitForExistence(timeout: 10))
      settle(1)
      shot("conversation", mode)
      field.tap()
      field.typeText("Explain how the cache expires entries")
      settle(0.8)
      shot("composer", mode)
    }
  }

  /// The agent works: Stop, and the queue line with a follow-up.
  func test3Working() async throws {
    let query = "?context=shots&agent=\(agents[1])"
    try await post("/api/prompt" + query, ["message": "Do 8 slow steps, short"])
    try await post(
      "/api/prompt" + query, ["message": "Then add a test for the TTL", "streamingBehavior": "followUp"])
    for mode in ["light", "dark"] {
      let app = launch(mode, ["-openAgent", agents[1]])
      _ = app.buttons["Stop"].waitForExistence(timeout: 10)
      settle(2)
      shot("working", mode)
    }
    try await post("/api/abort" + query, [:])
  }

  /// A question card.
  func test4Question() {
    for mode in ["light", "dark"] {
      let app = launch(mode, ["-openAgent", agents[2]])
      XCTAssertTrue(app.staticTexts["The agent waits for your answer"].waitForExistence(timeout: 10))
      settle(1)
      shot("question", mode)
    }
  }

  /// Code blocks, scrolled up a little: the soft edges under the bars and
  /// the Scroll to Bottom button.
  func test5Code() throws {
    guard let codeAgent else { throw XCTSkip("Set TEST_RUNNER_CODE_AGENT (scripts/seed-extras.mjs).") }
    for mode in ["light", "dark"] {
      let app = launch(mode, ["-openAgent", codeAgent])
      XCTAssertTrue(app.textViews["composer"].waitForExistence(timeout: 10))
      settle(1)
      let from = app.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.3))
      from.press(
        forDuration: 0.05, thenDragTo: from.withOffset(CGVector(dx: 0, dy: 250)), withVelocity: .slow,
        thenHoldForDuration: 0.3)
      settle(1)
      shot("code", mode)
    }
  }
}
