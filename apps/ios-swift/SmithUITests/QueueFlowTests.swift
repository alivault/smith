import XCTest

/// Steer and queue, end to end against a fake Smith (`scripts/fake-smith.mjs`,
/// which runs the real server with a fake model). Each test starts its own
/// agent with "N slow steps, short": slow tool steps, then a short answer.
@MainActor
final class QueueFlowTests: XCTestCase {
  private var server: String? { ProcessInfo.processInfo.environment["SMITH_SERVER"] }
  private var agentPath = ""

  override func setUp() {
    continueAfterFailure = false
  }

  private func post(_ path: String, _ body: [String: String]) async throws -> [String: Any] {
    var request = URLRequest(url: URL(string: server! + path)!)
    request.httpMethod = "POST"
    request.setValue("application/json", forHTTPHeaderField: "Content-Type")
    request.httpBody = try JSONEncoder().encode(body)
    let (data, _) = try await URLSession.shared.data(for: request)
    return (try JSONSerialization.jsonObject(with: data) as? [String: Any]) ?? [:]
  }

  /// A new agent in the first project that works on `prompt`; the app opens it.
  private func startAgent(_ prompt: String) async throws -> XCUIApplication {
    guard let server else { throw XCTSkip("Set TEST_RUNNER_SMITH_SERVER to a fake Smith.") }
    let context = "uitest-\(UUID().uuidString.prefix(6))"
    // TEST_RUNNER_SMITH_PROJECT, or the first project of the server (from
    // the `agents` event of a stream).
    var cwd = ProcessInfo.processInfo.environment["SMITH_PROJECT"] ?? ""
    if cwd.isEmpty {
      let (bytes, _) = try await URLSession.shared.bytes(from: URL(string: server + "/events?context=\(context)-probe")!)
      for try await line in bytes.lines where line.contains("\"type\":\"agents\"") {
        let event = try JSONSerialization.jsonObject(with: Data(line.dropFirst("data: ".count).utf8))
        cwd = ((event as? [String: Any])?["projects"] as? [String])?.first ?? ""
        break
      }
    }
    XCTAssertFalse(cwd.isEmpty, "the fake Smith has a project")
    let draft = try await post("/api/agent/new?context=\(context)", ["cwd": cwd])
    let key = (draft["agentKey"] as? String ?? "").addingPercentEncoding(withAllowedCharacters: .alphanumerics) ?? ""
    let started = try await post(
      "/api/prompt?context=\(context)&agentKey=\(key)", ["message": prompt, "draftCwd": draft["cwd"] as? String ?? ""])
    let path = try XCTUnwrap(started["agentPath"] as? String)
    agentPath = path
    let app = XCUIApplication()
    app.launchArguments = ["-noNotificationPrompt", "YES", "-server", server, "-openAgent", path]
    app.launch()
    XCTAssertTrue(app.buttons["Stop"].waitForExistence(timeout: 15), "the agent works")
    return app
  }

  private func queue(_ app: XCUIApplication, _ text: String) {
    let field = app.textViews["Queue a message…"]
    XCTAssertTrue(field.waitForExistence(timeout: 5))
    field.tap()
    field.typeText(text)
    app.buttons["Queue Message"].tap()
  }

  private func row(_ app: XCUIApplication, _ label: String) -> XCUIElement {
    app.descendants(matching: .any).matching(NSPredicate(format: "label == %@", label)).firstMatch
  }

  private func bar(_ app: XCUIApplication) -> XCUIElement {
    app.descendants(matching: .any).matching(identifier: "queue-bar").firstMatch
  }

  /// Open the queue drawer from the line above the composer.
  private func openQueue(_ app: XCUIApplication) {
    let bar = bar(app)
    XCTAssertTrue(bar.waitForExistence(timeout: 10), "the queue line shows")
    bar.tap()
    XCTAssertTrue(app.navigationBars["Queue"].waitForExistence(timeout: 5), "the drawer opens")
  }

  private func closeQueue(_ app: XCUIApplication) {
    let done = app.navigationBars["Queue"].buttons["Done"]
    if done.exists { done.tap() }
    let gone = expectation(for: NSPredicate(format: "exists == false"), evaluatedWith: app.navigationBars["Queue"])
    wait(for: [gone], timeout: 5)
  }

  private func conversation(_ app: XCUIApplication) -> XCUIElement {
    app.scrollViews["conversation"]
  }

  /// The conversation shows each text once, in this order: scroll to the
  /// top, then down, and note where each text first shows.
  private func assertConversation(
    _ app: XCUIApplication, shows texts: [String], file: StaticString = #filePath, line: UInt = #line
  ) {
    let view = conversation(app)
    for _ in 0..<6 { view.swipeDown(velocity: .fast) }
    var positions: [String: (page: Int, y: CGFloat)] = [:]
    for page in 0..<12 {
      for text in texts where positions[text] == nil {
        let matches = view.staticTexts.matching(NSPredicate(format: "label == %@", text))
        if matches.count > 0 && matches.firstMatch.isHittable {
          XCTAssertEqual(matches.count, 1, "\"\(text)\" shows once", file: file, line: line)
          positions[text] = (page, matches.firstMatch.frame.minY)
        }
      }
      if positions.count == texts.count { break }
      view.swipeUp(velocity: .slow)
    }
    for text in texts {
      XCTAssertNotNil(positions[text], "\"\(text)\" is in the conversation", file: file, line: line)
    }
    let order = texts.compactMap { positions[$0] }
    let sorted = order.sorted { $0.page != $1.page ? $0.page < $1.page : $0.y < $1.y }
    XCTAssertTrue(
      zip(order, sorted).allSatisfy { $0.page == $1.page && $0.y == $1.y }, "the messages show in the order \(texts)",
      file: file, line: line)
  }

  private func waitUntilIdle(_ app: XCUIApplication, timeout: TimeInterval = 120) async {
    let gone = expectation(for: NSPredicate(format: "exists == false"), evaluatedWith: bar(app))
    await fulfillment(of: [gone], timeout: timeout)
    XCTAssertTrue(app.buttons["Send"].waitForExistence(timeout: timeout), "the agent finishes")
  }

  /// Send while it works queues a follow-up; Steer Now moves one to the
  /// steer lane. The steer goes in during the turn, the follow-up after it,
  /// and the conversation shows each message once, in that order.
  func testQueueThenSteerNow() async throws {
    let app = try await startAgent("Do 4 slow steps, short")
    queue(app, "Follow up one, short")
    XCTAssertTrue(bar(app).waitForExistence(timeout: 10))
    queue(app, "Steer two: 2 slow steps, short")
    XCTAssertTrue(
      app.descendants(matching: .any)["Queue, 2 messages"].waitForExistence(timeout: 10), "the line counts both")
    openQueue(app)
    XCTAssertTrue(row(app, "Follow-up: Follow up one, short").exists)
    let steer = row(app, "Follow-up: Steer two: 2 slow steps, short")
    XCTAssertTrue(steer.waitForExistence(timeout: 10))
    steer.swipeRight()
    let steerNow = app.buttons["Steer Now"]
    if steerNow.waitForExistence(timeout: 2) { steerNow.tap() }
    // The steer goes in at the next tool boundary, so its row can be gone
    // soon: it is the next message, or it is in the conversation already
    // while the follow-up still waits.
    let steered = expectation(
      for: NSPredicate { _, _ in
        self.row(app, "Steer: Steer two: 2 slow steps, short").exists
          || !self.row(app, "Follow-up: Steer two: 2 slow steps, short").exists
      }, evaluatedWith: nil)
    await fulfillment(of: [steered], timeout: 20)
    closeQueue(app)

    await waitUntilIdle(app)
    assertConversation(app, shows: ["Do 4 slow steps, short", "Steer two: 2 slow steps, short", "Follow up one, short"])
  }

  /// Edit, remove, and drag in the queue; Stop pauses it; Resume sends it.
  func testEditRemoveReorderPauseResume() async throws {
    let app = try await startAgent("Do 30 slow steps, short")
    for text in ["Alpha, short", "Bravo, short", "Charlie"] { queue(app, text) }
    XCTAssertTrue(app.descendants(matching: .any)["Queue, 3 messages"].waitForExistence(timeout: 10))
    // A tap on the conversation hides the keyboard.
    app.staticTexts["Do 30 slow steps, short"].firstMatch.tap()
    openQueue(app)
    XCTAssertTrue(row(app, "Follow-up: Charlie").waitForExistence(timeout: 5))
    XCTAssertTrue(app.descendants(matching: .any)["queue-lane-steer"].exists, "a Steer section")
    XCTAssertTrue(app.descendants(matching: .any)["queue-lane-followUp"].exists, "a Follow-up section")

    // Edit: a tap opens the text.
    row(app, "Follow-up: Bravo, short").tap()
    let editor = app.textViews["Queued Message"]
    XCTAssertTrue(editor.waitForExistence(timeout: 5))
    editor.tap()
    editor.typeText(" edited")
    app.buttons["Save"].tap()
    XCTAssertTrue(row(app, "Follow-up: Bravo, short edited").waitForExistence(timeout: 10), "the edit is saved")

    // Remove: swipe left.
    row(app, "Follow-up: Charlie").swipeLeft()
    let remove = app.buttons["Remove"]
    if remove.waitForExistence(timeout: 2) { remove.tap() }
    let charlie = row(app, "Follow-up: Charlie")
    let removed = expectation(for: NSPredicate(format: "exists == false"), evaluatedWith: charlie)
    await fulfillment(of: [removed], timeout: 10)

    // Reorder: touch and hold Bravo, then drag it above Alpha.
    let bravo = row(app, "Follow-up: Bravo, short edited")
    let alpha = row(app, "Follow-up: Alpha, short")
    bravo.press(forDuration: 1, thenDragTo: alpha, withVelocity: .slow, thenHoldForDuration: 0.5)
    let reordered = expectation(
      for: NSPredicate { _, _ in bravo.exists && alpha.exists && bravo.frame.minY < alpha.frame.minY }, evaluatedWith: nil)
    await fulfillment(of: [reordered], timeout: 10)

    closeQueue(app)

    // Stop: the queue is paused, with Resume on its line, and Clear in the drawer.
    app.buttons["Stop"].tap()
    XCTAssertTrue(app.buttons["Resume Queue"].waitForExistence(timeout: 15), "Stop pauses the queue")
    openQueue(app)
    XCTAssertTrue(app.buttons["Clear Queue"].exists)
    XCTAssertTrue(app.buttons["Resume Queue"].exists, "the drawer can resume")

    // While paused, drag Alpha into the empty Steer section, then swipe it back.
    alpha.press(
      forDuration: 1, thenDragTo: app.descendants(matching: .any)["queue-empty-steer"], withVelocity: .slow,
      thenHoldForDuration: 0.5)
    let alphaSteer = row(app, "Steer: Alpha, short")
    XCTAssertTrue(alphaSteer.waitForExistence(timeout: 10), "a drag into Steer makes a steer")
    alphaSteer.swipeRight()
    let toFollowUp = app.buttons["Move to Follow-up"]
    if toFollowUp.waitForExistence(timeout: 2) { toFollowUp.tap() }
    XCTAssertTrue(row(app, "Follow-up: Alpha, short").waitForExistence(timeout: 10))
    XCTAssertLessThan(
      row(app, "Follow-up: Alpha, short").frame.minY, bravo.frame.minY, "a new follow-up goes to the front")

    app.buttons["Resume Queue"].firstMatch.tap()
    await waitUntilIdle(app)
    assertConversation(app, shows: ["Do 30 slow steps, short", "Alpha, short", "Bravo, short edited"])
    XCTAssertEqual(conversation(app).staticTexts.matching(NSPredicate(format: "label == %@", "Charlie")).count, 0)
  }

  /// Another client (the web) queues and removes a message: the queue here
  /// follows the server's state.
  func testQueueFollowsAnotherClient() async throws {
    let app = try await startAgent("Do 3 slow steps, short")
    let query = "?context=uitest-web&agent=\(agentPath)"
    let queued = try await post("/api/prompt" + query, ["message": "From the web", "streamingBehavior": "followUp"])
    let pendingId = try XCTUnwrap(queued["pendingId"] as? String)
    XCTAssertTrue(bar(app).waitForExistence(timeout: 10), "a message queued on the web shows")
    XCTAssertEqual(bar(app).value as? String, "Next: From the web")
    _ = try await post("/api/pending-message/remove" + query, ["pendingId": pendingId])
    let gone = expectation(for: NSPredicate(format: "exists == false"), evaluatedWith: bar(app))
    await fulfillment(of: [gone], timeout: 10)
    app.buttons["Stop"].tap()
  }
}
