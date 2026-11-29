import UIKit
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
    app.buttons.matching(NSPredicate(format: "label BEGINSWITH %@", "bash")).firstMatch.tap()
    settle(0.5)
    if thinking.isHittable { thinking.tap() }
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
  @discardableResult
  private func post(_ path: String, _ body: [String: String]) async throws -> Data {
    var request = URLRequest(url: URL(string: env["SMITH_SERVER"]! + path)!)
    request.httpMethod = "POST"
    request.setValue("application/json", forHTTPHeaderField: "Content-Type")
    request.httpBody = try JSONEncoder().encode(body)
    return try await URLSession.shared.data(for: request).0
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

  private func picture(_ color: UIColor) -> UIImage {
    let size = CGSize(width: 800, height: 600)
    return UIGraphicsImageRenderer(size: size).image { context in
      color.setFill()
      context.fill(CGRect(origin: .zero, size: size))
      UIColor.white.withAlphaComponent(0.5).setFill()
      context.cgContext.fillEllipse(in: CGRect(x: 250, y: 150, width: 300, height: 300))
    }
  }

  /// The composer with text, with several lines, and with pasted images.
  func test7Composer() {
    let app = launch(["-openAgent", agents[0]])
    let field = app.textViews["Message"]
    XCTAssertTrue(field.waitForExistence(timeout: 10))
    settle(1)
    shot("composer-empty")
    field.tap()
    field.typeText("Explain how the cache expires entries")
    settle(0.5)
    shot("composer-text")
    field.typeText("\nThen add a test for the TTL.\nUpdate the README.\nKeep the change small.")
    settle(0.5)
    shot("composer-multiline")
    UIPasteboard.general.images = [picture(.systemTeal), picture(.systemIndigo)]
    field.press(forDuration: 1.2)
    let paste = app.menuItems["Paste"]
    XCTAssertTrue(paste.waitForExistence(timeout: 5))
    paste.tap()
    XCTAssertTrue(app.buttons["Remove Photo 2"].waitForExistence(timeout: 10))
    settle(0.5)
    shot("composer-images")
  }

  /// The queue line while the agent works (follow-ups and a job notice),
  /// the drawer, and the drawer paused after Stop, with one row moved to Steer.
  func test8Queue() async throws {
    let query = "?context=shots-queue&agent=\(agents[1])"
    try await post("/api/prompt" + query, ["message": "Do 6 slow steps, short"])
    try await Task.sleep(for: .seconds(1))
    for message in [
      "Then add a test for the TTL and run it", "Update the README with the new option",
      "[Job finished] npm test exited with code 0 after 3s.",
    ] {
      try await post("/api/prompt" + query, ["message": message, "streamingBehavior": "followUp"])
    }
    let app = launch(["-openAgent", agents[1]])
    XCTAssertTrue(app.buttons["Stop"].waitForExistence(timeout: 10))
    settle(2)
    shot("queue")
    app.descendants(matching: .any)["queue-bar"].tap()
    XCTAssertTrue(app.navigationBars["Queue"].waitForExistence(timeout: 5))
    settle(1)
    shot("queue-drawer")
    app.navigationBars["Queue"].buttons["Done"].tap()
    settle(1)
    app.buttons["Stop"].tap()
    XCTAssertTrue(app.buttons["Resume Queue"].waitForExistence(timeout: 10))
    app.descendants(matching: .any)["queue-bar"].tap()
    XCTAssertTrue(app.navigationBars["Queue"].waitForExistence(timeout: 5))
    let row = app.descendants(matching: .any)
      .matching(NSPredicate(format: "label == %@", "Follow-up: Update the README with the new option")).firstMatch
    row.swipeRight()
    let steer = app.buttons["Steer Now"]
    if steer.waitForExistence(timeout: 2) { steer.tap() }
    settle(2)
    shot("queue-paused")
    app.buttons["Clear Queue"].tap()
    settle(1.5)
  }

  /// The subagent tree (`scripts/seed-subagents.mjs`): the list open and
  /// collapsed, a subagent with its parent link, and the parent's Subagents menu.
  func test9Subagents() {
    func row(_ app: XCUIApplication, _ title: String) -> XCUIElement {
      app.descendants(matching: .any).matching(
        NSPredicate(format: "label == %@ AND (identifier == 'agent-row' OR identifier == 'subagent-row')", title)
      ).firstMatch
    }
    let app = launch([])
    guard row(app, "Plan the release").waitForExistence(timeout: 10) else {
      XCTFail("Run scripts/seed-subagents.mjs on this server first.")
      return
    }
    if app.buttons["Show 4 subagents"].exists { app.buttons["Show 4 subagents"].tap() }
    if app.buttons["Show 1 subagent"].exists { app.buttons["Show 1 subagent"].tap() }
    // Bring the tree up when newer agents push it down.
    let parent = row(app, "Plan the release")
    // Drag in the margin beside the rows, slowly, so that it does not fling.
    let top = app.frame.height * 0.22
    if !isPad, parent.frame.minY > top + 60 {
      let from = app.coordinate(withNormalizedOffset: CGVector(dx: 0.02, dy: 0))
        .withOffset(CGVector(dx: 0, dy: parent.frame.minY))
      from.press(
        forDuration: 0.05, thenDragTo: from.withOffset(CGVector(dx: 0, dy: top - parent.frame.minY)),
        withVelocity: .slow, thenHoldForDuration: 0.3)
      settle(1)
    }
    XCTAssertTrue(row(app, "Lint the code").waitForExistence(timeout: 5))
    if isPad { row(app, "Review the docs").tap() }
    settle(2)
    shot("subagents")
    app.buttons["Hide 4 subagents"].tap()
    settle(1.5)
    shot("subagents-collapsed")
    app.buttons["Show 4 subagents"].tap()
    settle(1)

    let child = row(app, "Review the docs")
    XCTAssertTrue(child.waitForExistence(timeout: 10))
    child.tap()
    XCTAssertTrue(app.buttons["Parent agent: Plan the release"].waitForExistence(timeout: 10))
    settle(2)
    shot("subagent-conversation")
    app.buttons["Parent agent: Plan the release"].tap()
    let menu = app.buttons["Subagents, 3"]
    XCTAssertTrue(menu.waitForExistence(timeout: 10))
    menu.tap()
    XCTAssertTrue(app.buttons["Review the docs"].waitForExistence(timeout: 5))
    settle(1)
    shot("subagents-menu")
  }
}
