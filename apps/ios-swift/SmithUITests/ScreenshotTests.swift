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

  /// Set while the device is in landscape.
  private var landscape = false

  private func shot(_ name: String) {
    let device = isPad ? "ipad" : "iphone"
    let file = "\(device)-\(name)\(env["SHOT_SUFFIX"] ?? "").png"
    var image = XCUIScreen.main.screenshot().image
    // In landscape the image has an orientation that `pngData()` drops:
    // draw it once, so the file is in landscape too.
    if landscape {
      let source = image
      image = UIGraphicsImageRenderer(size: source.size).image { _ in
        source.draw(in: CGRect(origin: .zero, size: source.size))
      }
    }
    guard let data = image.pngData() else { return }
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
    let field = app.textViews["composer"]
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
    XCTAssertTrue(app.staticTexts["smith-demo"].firstMatch.waitForExistence(timeout: 10))
    // Newer agents (seed-extras.mjs) can push the tree below the screen.
    for _ in 0..<6 where !row(app, "Plan the release").waitForExistence(timeout: 1) {
      app.collectionViews.firstMatch.swipeUp(velocity: .slow)
    }
    guard row(app, "Plan the release").exists else {
      XCTFail("Run scripts/seed-subagents.mjs on this server first.")
      return
    }
    if app.buttons["Show 4 subagents of Plan the release"].exists { app.buttons["Show 4 subagents of Plan the release"].tap() }
    let showLint = app.buttons["Show 1 subagent of Run the tests"]
    if showLint.waitForExistence(timeout: 2) { showLint.tap() }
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
    if isPad {
      for _ in 0..<3 where !row(app, "Review the docs").waitForExistence(timeout: 1) {
        app.collectionViews.firstMatch.swipeUp(velocity: .slow)
      }
      row(app, "Review the docs").tap()
    }
    settle(2)
    shot("subagents")
    app.buttons["Hide 4 subagents of Plan the release"].tap()
    settle(1.5)
    shot("subagents-collapsed")
    app.buttons["Show 4 subagents of Plan the release"].tap()
    settle(1)

    let child = row(app, "Review the docs")
    XCTAssertTrue(child.waitForExistence(timeout: 10))
    child.tap()
    XCTAssertTrue(app.buttons["Parent agent: Plan the release"].waitForExistence(timeout: 10))
    settle(2)
    shot("subagent-conversation")
    app.buttons["Parent agent: Plan the release"].tap()
    let more = app.buttons["more-menu"]
    XCTAssertTrue(more.waitForExistence(timeout: 10))
    settle(1)
    more.tap()
    let submenu = app.buttons.matching(NSPredicate(format: "label BEGINSWITH 'Subagents'")).firstMatch
    XCTAssertTrue(submenu.waitForExistence(timeout: 5))
    // A tap while the menu still opens or changes is lost: try again.
    let item = app.buttons.matching(NSPredicate(format: "label == 'Review the docs'")).firstMatch
    for _ in 0..<3 where !item.exists {
      settle(1)
      if submenu.exists { submenu.tap() }
      _ = item.waitForExistence(timeout: 3)
    }
    XCTAssertTrue(item.exists)
    settle(1)
    shot("subagents-menu")
  }

  /// The agents of `scripts/seed-extras.mjs`:
  /// `TEST_RUNNER_SHOT_EXTRAS=<long history>,<code samples>,<release plan>`.
  private var extras: [String]? {
    env["SHOT_EXTRAS"].map { $0.split(separator: ",").map(String.init) }
  }

  /// Drag the content until `element` is near `y` (a part of the screen height).
  /// The drag holds at the end, so that the content does not fling.
  private func bring(_ app: XCUIApplication, _ element: XCUIElement, to y: CGFloat) {
    let height = app.frame.height
    for _ in 0..<15 {
      guard element.exists else {
        app.swipeUp(velocity: .slow)
        continue
      }
      let delta = element.frame.minY - height * y
      if abs(delta) < 40 { return }
      let step = max(-height * 0.4, min(height * 0.4, delta))
      let from = app.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.6))
      from.press(
        forDuration: 0.05, thenDragTo: from.withOffset(CGVector(dx: 0, dy: -step)), withVelocity: .slow,
        thenHoldForDuration: 0.3)
    }
  }

  private func menuTap(_ app: XCUIApplication, _ prefix: String) {
    let item = app.buttons.matching(NSPredicate(format: "label BEGINSWITH %@", prefix)).firstMatch
    XCTAssertTrue(item.waitForExistence(timeout: 5), prefix)
    settle(1)
    item.tap()
  }

  /// Code blocks with highlighting, and older history as it loads.
  func test10CodeAndHistory() throws {
    guard let extras else { throw XCTSkip("Set TEST_RUNNER_SHOT_EXTRAS (scripts/seed-extras.mjs).") }
    var app = launch(["-openAgent", extras[1]])
    let block = app.descendants(matching: .any).matching(identifier: "code-block").firstMatch
    XCTAssertTrue(block.waitForExistence(timeout: 10))
    settle(1)
    // The ts and swift blocks, then the diff block.
    bring(app, app.staticTexts["ts"].firstMatch, to: 0.2)
    settle(1.5)
    shot("code")
    bring(app, app.staticTexts["diff"].firstMatch, to: 0.3)
    settle(1.5)
    shot("code-diff")
    app.terminate()

    app = launch(["-openAgent", extras[0], "-historyDelay", "30"])
    XCTAssertTrue(app.textViews["composer"].waitForExistence(timeout: 10))
    settle(1)
    let loading = app.descendants(matching: .any)["history-loading"]
    // Up to the spinner, then below the bar with short drags.
    for _ in 0..<40 where !(loading.exists && loading.frame.minY > app.frame.height * 0.15) {
      app.swipeDown(velocity: loading.exists ? .slow : .fast)
    }
    settle(0.5)
    shot("history-loading")
  }

  /// The More menu, the agent panel (a sheet on iPhone, an inspector on iPad),
  /// a job's live output, and the model chip's submenus.
  func test11AgentPanel() async throws {
    guard let extras else { throw XCTSkip("Set TEST_RUNNER_SHOT_EXTRAS (scripts/seed-extras.mjs).") }
    // Start a build when the seeded one ended.
    if try await runningJobs(extras[2]).isEmpty {
      let call =
        #"call job_start {"command":"for i in $(seq 1 3600); do echo [build] compiled module $i; sleep 1; done","name":"Build"}"#
      try await post("/api/prompt?context=shots-panel&agent=\(extras[2])", ["message": "Build again: \(call)"])
    }
    // iPad in landscape: the panel is an inspector beside the conversation.
    if isPad {
      XCUIDevice.shared.orientation = .landscapeLeft
      landscape = true
    }
    defer {
      XCUIDevice.shared.orientation = .portrait
      landscape = false
    }
    let app = launch(["-openAgent", extras[2]])
    let more = app.buttons["more-menu"]
    XCTAssertTrue(more.waitForExistence(timeout: 10))
    _ = await XCTWaiter.fulfillment(
      of: [expectation(for: NSPredicate(format: "value CONTAINS 'running'"), evaluatedWith: more)], timeout: 15)
    settle(2)
    more.tap()
    settle(1.5)
    shot("more-menu")
    menuTap(app, "Agent Panel")
    XCTAssertTrue(app.staticTexts["Build the app"].waitForExistence(timeout: 10))
    settle(2)
    shot("agent-panel")
    let job = app.descendants(matching: .any).matching(identifier: "panel-job").firstMatch
    XCTAssertTrue(job.waitForExistence(timeout: 5))
    job.tap()
    XCTAssertTrue(app.descendants(matching: .any)["job-output"].waitForExistence(timeout: 10))
    settle(4)
    shot("job-output")
    // Back (iPhone) or Done (the sheet on iPad).
    app.navigationBars["Build"].buttons.element(boundBy: 0).tap()
    settle(1)
    app.buttons["panel-done"].firstMatch.tap()
    settle(1.5)

    // The chip is in the open composer (while you type).
    app.textViews["composer"].tap()
    let chip = app.buttons.matching(NSPredicate(format: "label BEGINSWITH 'Model and effort'")).firstMatch
    XCTAssertTrue(chip.waitForExistence(timeout: 5))
    chip.tap()
    menuTap(app, "Model")
    settle(1.5)
    shot("model-menu")
    app.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.15)).tap()
    settle(1)
    chip.tap()
    menuTap(app, "Effort")
    settle(1.5)
    shot("effort-menu")
    app.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.15)).tap()
  }

  /// The closed composer over scrolled content (the soft edges under the
  /// header and the composer, and the round Scroll to Bottom button), then
  /// a draft in the closed composer.
  func test12ComposerClosed() throws {
    guard let extras else { throw XCTSkip("Set TEST_RUNNER_SHOT_EXTRAS (scripts/seed-extras.mjs).") }
    let app = launch(["-openAgent", extras[1]])
    let field = app.textViews["composer"]
    XCTAssertTrue(field.waitForExistence(timeout: 10))
    settle(1)
    bring(app, app.staticTexts["swift"].firstMatch, to: 0.35)
    XCTAssertTrue(app.buttons["Scroll to Bottom"].waitForExistence(timeout: 5))
    settle(1.5)
    shot("composer-scrolled")
    field.tap()
    field.typeText("Explain how the cache expires entries\nThen add a test.")
    app.buttons["Hide Keyboard"].tap()
    settle(1.5)
    shot("composer-draft")
    field.tap()
    settle(0.3)
    field.typeText(String(repeating: XCUIKeyboardKey.delete.rawValue, count: 60))
  }

  private func runningJobs(_ agent: String) async throws -> [String] {
    let url = URL(string: "\(env["SMITH_SERVER"]!)/api/agent/extensions?context=shots-panel&agent=\(agent)")!
    let body = try JSONSerialization.jsonObject(with: try await URLSession.shared.data(from: url).0)
    let jobs = ((body as? [String: Any])?["state"] as? [String: Any])?["jobs"] as? [[String: Any]] ?? []
    return jobs.filter { $0["status"] as? String == "running" }.compactMap { $0["id"] as? String }
  }
}
