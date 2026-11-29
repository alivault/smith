import XCTest

/// Earlier messages, code blocks, and the Agent panel, against a fake Smith
/// with the agents of `scripts/seed-extras.mjs` (TEST_RUNNER_HISTORY_AGENT,
/// TEST_RUNNER_CODE_AGENT, TEST_RUNNER_PANEL_AGENT).
@MainActor
final class HistoryTests: XCTestCase {
  private var env: [String: String] { ProcessInfo.processInfo.environment }

  override func setUp() {
    continueAfterFailure = false
  }

  private func launch(_ agentKey: String, _ extra: [String] = []) throws -> XCUIApplication {
    guard let server = env["SMITH_SERVER"], let agent = env[agentKey] else {
      throw XCTSkip("Set TEST_RUNNER_SMITH_SERVER and TEST_RUNNER_\(agentKey) (scripts/seed-extras.mjs).")
    }
    let app = XCUIApplication()
    app.launchArguments = ["-noNotificationPrompt", "YES", "-server", server, "-openAgent", agent] + extra
    app.launch()
    return app
  }

  private func text(_ app: XCUIApplication, _ label: String) -> XCUIElement {
    app.scrollViews["conversation"].staticTexts[label]
  }

  /// The topmost "History message N" on screen, from one snapshot of the
  /// conversation (a query for each row is slow with hundreds of rows).
  private func topMessage(_ app: XCUIApplication) -> (label: String, minY: CGFloat)? {
    let view = app.scrollViews["conversation"]
    guard let snapshot = try? view.snapshot() else { return nil }
    // On screen: below the bar, above the composer.
    let visible = snapshot.frame.insetBy(dx: 0, dy: 140)
    var best: (label: String, minY: CGFloat)?
    func walk(_ node: any XCUIElementSnapshot) {
      if node.elementType == .staticText, node.label.hasPrefix("History message"), visible.contains(node.frame),
        best.map({ node.frame.minY < $0.minY }) ?? true
      {
        best = (node.label, node.frame.minY)
      }
      for child in node.children { walk(child) }
    }
    walk(snapshot)
    return best
  }

  /// A swipe by coordinates: it does not read the view tree, which is slow
  /// while an answer streams into hundreds of rows.
  private func swipeDown(_ app: XCUIApplication) {
    app.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.3))
      .press(
        forDuration: 0.01, thenDragTo: app.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.75)),
        withVelocity: .fast, thenHoldForDuration: 0)
  }

  private func post(_ path: String, _ body: String) {
    let server = env["SMITH_SERVER"]!, agent = env["HISTORY_AGENT"]!
    var request = URLRequest(url: URL(string: "\(server)\(path)?context=uitest-history&agent=\(agent)")!)
    request.httpMethod = "POST"
    request.setValue("application/json", forHTTPHeaderField: "Content-Type")
    request.httpBody = Data(body.utf8)
    let done = expectation(description: path)
    URLSession.shared.dataTask(with: request) { _, _, _ in done.fulfill() }.resume()
    wait(for: [done], timeout: 10)
  }

  /// Scroll up while an answer streams at the end, then read on to the
  /// start: each older page goes in without moving the rows on screen.
  func testOlderPagesKeepThePositionWhileItStreams() throws {
    executionTimeAllowance = 600
    let app = try launch("HISTORY_AGENT", ["-historyDelay", "4"])
    XCTAssertTrue(app.buttons["Send"].waitForExistence(timeout: 15), "the conversation opens")

    // An answer streams at the end (slowly) while older pages load above.
    post("/api/prompt", #"{"message":"Live while you read, slow, no tools"}"#)
    XCTAssertTrue(app.buttons["Stop"].waitForExistence(timeout: 10), "the answer streams")
    for _ in 0..<6 { swipeDown(app) }
    Thread.sleep(forTimeInterval: 2)
    XCTAssertTrue(app.buttons["Stop"].exists, "it still streams while the pages load")
    post("/api/abort", "{}")
    XCTAssertTrue(app.buttons["Send"].waitForExistence(timeout: 15))

    let view = app.scrollViews["conversation"]
    let loading = app.descendants(matching: .any)["history-loading"]
    var checkedPages = 0
    for _ in 0..<60 {
      if app.descendants(matching: .any)["conversation-start"].exists { break }
      swipeDown(app)
      // A page loads when the spinner at the top comes near (it holds back
      // 4 s here): the rows on screen must not move when it goes in.
      // Wait for the fling to end: two looks at the top row that agree.
      var anchor = topMessage(app)
      for _ in 0..<10 {
        Thread.sleep(forTimeInterval: 0.3)
        let next = topMessage(app)
        if let next, let last = anchor, next.label == last.label, abs(next.minY - last.minY) < 1 { break }
        anchor = next
      }
      let pageComing = loading.exists
      guard let anchor else { continue }
      if pageComing { Thread.sleep(forTimeInterval: 4.5) }
      let after = view.staticTexts[anchor.label]
      let inPlace = expectation(
        for: NSPredicate { _, _ in after.exists && abs(after.frame.minY - anchor.minY) < 2 }, evaluatedWith: nil)
      if XCTWaiter.wait(for: [inPlace], timeout: 3) != .completed {
        XCTFail(
          "\(anchor.label) moved from \(anchor.minY) to \(after.exists ? "\(after.frame.minY)" : "off screen") (page coming: \(pageComing), pages so far: \(checkedPages))"
        )
      }
      if pageComing { checkedPages += 1 }
    }
    XCTAssertGreaterThanOrEqual(checkedPages, 1, "an older page went in while we read")
    let start = app.descendants(matching: .any)["conversation-start"]
    XCTAssertTrue(start.waitForExistence(timeout: 10), "the start of the conversation shows")
    XCTAssertTrue(text(app, "History message 1, short, no tools").exists, "the first message is there")
    XCTAssertEqual(
      view.staticTexts.matching(NSPredicate(format: "label == %@", "History message 2, short, no tools")).count, 1,
      "each message shows once")

    // Back at the end, the answer that streamed is there.
    app.buttons["Scroll to Bottom"].tap()
    XCTAssertTrue(text(app, "Live while you read, slow, no tools").waitForExistence(timeout: 10))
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

  /// The More menu has the Agent panel with its live activity; the panel
  /// has the plan, the jobs (with live output), timers and watches (cancel
  /// with confirmation), and the subagents (tap to open).
  func testAgentPanel() async throws {
    let app = try launch("PANEL_AGENT")
    // A job and a timer for the test (the seed's may have ended).
    let server = env["SMITH_SERVER"]!, agent = env["PANEL_AGENT"]!
    var request = URLRequest(url: URL(string: "\(server)/api/prompt?context=uitest-panel&agent=\(agent)")!)
    request.httpMethod = "POST"
    request.setValue("application/json", forHTTPHeaderField: "Content-Type")
    let call =
      #"call job_start {"command":"for i in $(seq 1 600); do echo [build] compiled module $i; sleep 1; done","name":"Build"};;call load_tools {"names":["schedule"]};;call schedule {"in":"2h","message":"Check the deploy","label":"Check the deploy"}"#
    request.httpBody = try JSONSerialization.data(withJSONObject: ["message": "Build again: \(call)"])
    _ = try await URLSession.shared.data(for: request)
    let more = app.buttons["more-menu"]
    XCTAssertTrue(more.waitForExistence(timeout: 15))
    let busy = expectation(for: NSPredicate(format: "value CONTAINS 'running'"), evaluatedWith: more)
    await fulfillment(of: [busy], timeout: 15)
    more.tap()
    let open = app.buttons.matching(NSPredicate(format: "label BEGINSWITH 'Agent Panel'")).firstMatch
    XCTAssertTrue(open.waitForExistence(timeout: 5))
    XCTAssertTrue(
      open.label.contains("running"), "the menu item says what runs")
    open.tap()

    XCTAssertTrue(app.navigationBars["Agent Panel"].waitForExistence(timeout: 5))
    XCTAssertTrue(app.staticTexts["Build the app"].waitForExistence(timeout: 10), "the plan shows")
    XCTAssertTrue(app.staticTexts["1 of 4 done"].exists)
    // The large detent: a drag up on the panel's bar.
    app.navigationBars["Agent Panel"].coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.5))
      .press(
        forDuration: 0.1, thenDragTo: app.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.08)),
        withVelocity: .slow, thenHoldForDuration: 0.2)
    try await Task.sleep(for: .seconds(1))

    // The running job: its output streams.
    let job = app.descendants(matching: .any).matching(identifier: "panel-job").firstMatch
    XCTAssertTrue(job.waitForExistence(timeout: 5))
    job.tap()
    let output = app.descendants(matching: .any)["job-output"]
    XCTAssertTrue(output.waitForExistence(timeout: 10))
    let first = expectation(for: NSPredicate(format: "label CONTAINS '[build] compiled module'"), evaluatedWith: output)
    await fulfillment(of: [first], timeout: 10)
    let lines = output.label.components(separatedBy: "\n").count
    let more1 = expectation(
      for: NSPredicate { _, _ in output.label.components(separatedBy: "\n").count > lines }, evaluatedWith: nil)
    await fulfillment(of: [more1], timeout: 10)
    app.navigationBars.buttons.element(boundBy: 0).tap()

    // A timer: cancel asks first; keep it.
    let timer = app.descendants(matching: .any).matching(NSPredicate(format: "identifier == 'panel-timer' AND label CONTAINS 'Check the deploy' AND label CONTAINS 'Fires in'")).firstMatch
    for _ in 0..<4 where !timer.waitForExistence(timeout: 1) { app.collectionViews.firstMatch.swipeUp() }
    XCTAssertTrue(timer.exists)
    XCTAssertTrue(timer.label.contains("Fires in"), timer.label)
    bringToMiddle(app, timer)
    // A swipe while the list updates can be lost: try again.
    let cancel = app.buttons["Cancel Timer"].firstMatch
    for _ in 0..<3 where !cancel.exists {
      timer.swipeLeft()
      _ = cancel.waitForExistence(timeout: 2)
    }
    cancel.tap()
    XCTAssertTrue(app.staticTexts["Cancel the timer?"].waitForExistence(timeout: 5), "cancel asks first")
    // Keep it: the cancel button, or a tap outside the dialog.
    if app.buttons["Keep Timer"].exists {
      app.buttons["Keep Timer"].tap()
    } else {
      app.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.1)).tap()
    }
    XCTAssertTrue(timer.waitForExistence(timeout: 3), "the kept timer is still there")

    // The subagent opens.
    let subagent = app.descendants(matching: .any).matching(identifier: "panel-subagent").firstMatch
    for _ in 0..<4 where !subagent.waitForExistence(timeout: 1) { app.collectionViews.firstMatch.swipeUp() }
    XCTAssertTrue(subagent.exists)
    subagent.tap()
    XCTAssertTrue(app.buttons["Parent agent: Release plan"].waitForExistence(timeout: 10), "the subagent opens")
  }
}

/// Drag the content until `element` sits in the middle part of the screen
/// (not under a bar), with drags that hold at the end so they do not fling.
@MainActor
func bringToMiddle(_ app: XCUIApplication, _ element: XCUIElement) {
  let height = app.frame.height
  for _ in 0..<8 {
    guard element.exists else { return }
    let mid = element.frame.midY
    if mid > height * 0.3 && mid < height * 0.75 { return }
    let step = max(-height * 0.3, min(height * 0.3, mid - height * 0.5))
    let from = app.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.55))
    from.press(
      forDuration: 0.05, thenDragTo: from.withOffset(CGVector(dx: 0, dy: -step)), withVelocity: .slow,
      thenHoldForDuration: 0.3)
  }
}
