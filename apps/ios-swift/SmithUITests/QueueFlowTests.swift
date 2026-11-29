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
    let field = app.textViews["Queue a message"]
    XCTAssertTrue(field.waitForExistence(timeout: 5))
    field.tap()
    field.typeText(text)
    app.buttons["Queue Message"].tap()
  }

  private func row(_ app: XCUIApplication, _ label: String) -> XCUIElement {
    app.descendants(matching: .any).matching(NSPredicate(format: "label == %@", label)).firstMatch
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
    let anyRow = app.descendants(matching: .any).matching(identifier: "queue-row").firstMatch
    let gone = expectation(for: NSPredicate(format: "exists == false"), evaluatedWith: anyRow)
    await fulfillment(of: [gone], timeout: timeout)
    XCTAssertTrue(app.buttons["Send"].waitForExistence(timeout: timeout), "the agent finishes")
  }

  /// Send while it works queues a follow-up; Steer Now moves one to the
  /// steer lane. The steer goes in during the turn, the follow-up after it,
  /// and the conversation shows each message once, in that order.
  func testQueueThenSteerNow() async throws {
    let app = try await startAgent("Do 4 slow steps, short")
    queue(app, "Follow up one, short")
    XCTAssertTrue(row(app, "Follow-up: Follow up one, short").waitForExistence(timeout: 10))
    queue(app, "Steer two: 2 slow steps, short")
    let steer = row(app, "Follow-up: Steer two: 2 slow steps, short")
    XCTAssertTrue(steer.waitForExistence(timeout: 10))
    steer.swipeRight()
    let steerNow = app.buttons["Steer Now"]
    if steerNow.waitForExistence(timeout: 2) { steerNow.tap() }
    // The steer goes in at the next tool boundary, so its row can be gone
    // soon: it is a steer row, or it is in the conversation already while
    // the follow-up still waits.
    let bubble = conversation(app).staticTexts["Steer two: 2 slow steps, short"]
    let steered = expectation(
      for: NSPredicate { _, _ in
        self.row(app, "Steer: Steer two: 2 slow steps, short").exists
          || (bubble.exists && self.row(app, "Follow-up: Follow up one, short").exists)
      }, evaluatedWith: nil)
    await fulfillment(of: [steered], timeout: 20)

    await waitUntilIdle(app)
    assertConversation(app, shows: ["Do 4 slow steps, short", "Steer two: 2 slow steps, short", "Follow up one, short"])
  }

  /// Edit, remove, and drag in the queue; Stop pauses it; Resume sends it.
  func testEditRemoveReorderPauseResume() async throws {
    let app = try await startAgent("Do 8 slow steps, short")
    for text in ["Alpha, short", "Bravo, short", "Charlie"] { queue(app, text) }
    XCTAssertTrue(row(app, "Follow-up: Charlie").waitForExistence(timeout: 10))
    // A tap on the conversation hides the keyboard.
    app.staticTexts["Do 8 slow steps, short"].firstMatch.tap()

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

    // Reorder: Reorder Queue, then drag Bravo's handle above Alpha.
    let bravo = row(app, "Follow-up: Bravo, short edited")
    let alpha = row(app, "Follow-up: Alpha, short")
    app.buttons["Reorder Queue"].tap()
    let handle = app.buttons.matching(NSPredicate(format: "label BEGINSWITH 'Reorder' AND label CONTAINS 'Bravo'")).firstMatch
    XCTAssertTrue(handle.waitForExistence(timeout: 5), "rows show reorder handles")
    handle.press(forDuration: 0.3, thenDragTo: alpha)
    let reordered = expectation(
      for: NSPredicate { _, _ in bravo.exists && alpha.exists && bravo.frame.minY < alpha.frame.minY }, evaluatedWith: nil)
    await fulfillment(of: [reordered], timeout: 10)
    app.buttons["Done Reordering"].tap()

    // Stop: the queue is paused, with Resume and Clear.
    app.buttons["Stop"].tap()
    XCTAssertTrue(app.buttons["Resume Queue"].waitForExistence(timeout: 15), "Stop pauses the queue")
    XCTAssertTrue(app.buttons["Clear Queue"].exists)
    XCTAssertTrue(row(app, "Follow-up: Bravo, short edited").exists)

    app.buttons["Resume Queue"].tap()
    await waitUntilIdle(app)
    assertConversation(app, shows: ["Do 8 slow steps, short", "Bravo, short edited", "Alpha, short"])
    XCTAssertEqual(conversation(app).staticTexts.matching(NSPredicate(format: "label == %@", "Charlie")).count, 0)
  }

  /// Another client (the web) queues and removes a message: the queue here
  /// follows the server's state.
  func testQueueFollowsAnotherClient() async throws {
    let app = try await startAgent("Do 3 slow steps, short")
    let query = "?context=uitest-web&agent=\(agentPath)"
    let queued = try await post("/api/prompt" + query, ["message": "From the web", "streamingBehavior": "followUp"])
    let pendingId = try XCTUnwrap(queued["pendingId"] as? String)
    XCTAssertTrue(row(app, "Follow-up: From the web").waitForExistence(timeout: 10), "a message queued on the web shows")
    _ = try await post("/api/pending-message/remove" + query, ["pendingId": pendingId])
    let gone = expectation(for: NSPredicate(format: "exists == false"), evaluatedWith: row(app, "Follow-up: From the web"))
    await fulfillment(of: [gone], timeout: 10)
    app.buttons["Stop"].tap()
  }
}
