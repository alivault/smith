import XCTest

/// Takes the README screenshots against a prepared fake Smith (see the README,
/// "Screenshots"). Set the appearance with `xcrun simctl ui <device> appearance`
/// first; TEST_RUNNER_SHOT_SUFFIX names the files (for example `-dark`).
@MainActor
final class ScreenshotTests: XCTestCase {
  nonisolated private var env: [String: String] { ProcessInfo.processInfo.environment }

  override func setUpWithError() throws {
    continueAfterFailure = true
    guard env["SMITH_SERVER"] != nil, env["SCREENSHOT_DIR"] != nil else {
      throw XCTSkip("Set TEST_RUNNER_SMITH_SERVER and TEST_RUNNER_SCREENSHOT_DIR.")
    }
  }

  /// The agents to show: `TEST_RUNNER_SHOT_AGENTS=<conversation>,<working>,<choice>,<form>`
  /// (printed by `scripts/prepare-screenshots.sh`).
  private var agents: [String] {
    (env["SHOT_AGENTS"] ?? "smith:s18,smith:s34,smith:s358,smith:s344").split(separator: ",").map(String.init)
  }

  private var isPad: Bool { UIDevice.current.userInterfaceIdiom == .pad }

  private func launch(_ extra: [String], server: Bool = true) -> XCUIApplication {
    let app = XCUIApplication()
    app.launchArguments = ["-noNotificationPrompt", "YES"] + (server ? ["-server", env["SMITH_SERVER"]!] : []) + extra
    app.launch()
    return app
  }

  private func shot(_ name: String) {
    let device = isPad ? "ipad" : "iphone"
    let file = "\(device)-\(name)\(env["SHOT_SUFFIX"] ?? "").png"
    let data = XCUIScreen.main.screenshot().pngRepresentation
    try? data.write(to: URL(fileURLWithPath: env["SCREENSHOT_DIR"]!).appendingPathComponent(file))
  }

  private func settle(_ seconds: Double = 1.5) {
    RunLoop.current.run(until: Date().addingTimeInterval(seconds))
  }

  func test1Connect() {
    let app = launch([], server: false)
    let field = app.textFields.firstMatch
    XCTAssertTrue(field.waitForExistence(timeout: 5))
    field.tap()
    field.typeText("macbook-pro.tail9da215.ts.net")
    settle(0.5)
    shot("connect")
  }

  func test2Agents() {
    let app = launch(isPad ? ["-openAgent", agents[0]] : [])
    XCTAssertTrue(app.staticTexts["smith-demo"].firstMatch.waitForExistence(timeout: 10))
    settle(3)
    shot("agents")
  }

  func test3Conversation() {
    let app = launch(["-openAgent", agents[0]])
    let thinking = app.buttons.matching(NSPredicate(format: "label BEGINSWITH %@", "Thinking")).firstMatch
    XCTAssertTrue(thinking.waitForExistence(timeout: 10))
    settle(1)
    thinking.tap()
    app.buttons.matching(NSPredicate(format: "label BEGINSWITH %@", "bash")).firstMatch.tap()
    settle(1)
    shot("conversation")
  }

  func test4Questions() {
    var app = launch(["-openAgent", agents[2]])
    XCTAssertTrue(app.staticTexts["The agent waits for your answer"].waitForExistence(timeout: 10))
    settle(1)
    shot("question")
    app.terminate()
    app = launch(["-openAgent", agents[3]])
    XCTAssertTrue(app.staticTexts["The agent waits for your answer"].waitForExistence(timeout: 10))
    settle(1)
    shot("question-form")
  }

  /// Ask the fake Smith directly, so the screenshot has no keyboard.
  private func post(_ path: String, _ body: [String: String]) async throws {
    var request = URLRequest(url: URL(string: env["SMITH_SERVER"]! + path)!)
    request.httpMethod = "POST"
    request.setValue("application/json", forHTTPHeaderField: "Content-Type")
    request.httpBody = try JSONEncoder().encode(body)
    _ = try await URLSession.shared.data(for: request)
  }

  func test5Working() async throws {
    let query = "?context=shots&agent=\(agents[1])"
    try await post("/api/prompt" + query, ["message": "Write it again slowly, no tools"])
    try await Task.sleep(for: .seconds(1))
    try await post(
      "/api/prompt" + query, ["message": "Then add a short table, no tools", "streamingBehavior": "followUp"])
    let app = launch(["-openAgent", agents[1]])
    _ = app.buttons["Stop"].waitForExistence(timeout: 10)
    try await Task.sleep(for: .seconds(4))
    shot("working")
    try await post("/api/abort" + query, [:])
    try await Task.sleep(for: .seconds(1))
    let remove = app.buttons["Remove from Queue"].firstMatch
    if remove.waitForExistence(timeout: 5) { remove.tap() }
  }

  func test6Sheets() {
    for sheet in ["new", "archived", "settings"] {
      let app = launch(["-openSheet", sheet])
      settle(3)
      shot(sheet == "new" ? "new-agent" : sheet)
      app.terminate()
    }
  }
}
