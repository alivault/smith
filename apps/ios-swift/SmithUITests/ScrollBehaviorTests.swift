import XCTest

/// The conversation scrolls as on the web: a message you send goes to the
/// top of the view, and the view does not follow the reply. Needs
/// TEST_RUNNER_SMITH_SERVER and an agent in TEST_RUNNER_MENU_AGENT.
@MainActor
final class ScrollBehaviorTests: XCTestCase {
  private var env: [String: String] { ProcessInfo.processInfo.environment }

  override func setUp() {
    continueAfterFailure = false
  }

  private func launch() throws -> XCUIApplication {
    guard let server = env["SMITH_SERVER"], let agent = env["MENU_AGENT"] else {
      throw XCTSkip("Set TEST_RUNNER_SMITH_SERVER and TEST_RUNNER_MENU_AGENT.")
    }
    let app = XCUIApplication()
    app.launchArguments = ["-noNotificationPrompt", "YES", "-server", server, "-openAgent", agent]
    app.launch()
    XCTAssertTrue(app.buttons["Send"].waitForExistence(timeout: 15), "the agent is idle")
    addTeardownBlock { [self] in abort() }
    return app
  }

  private func post(_ path: String, _ body: String) {
    let server = env["SMITH_SERVER"]!, agent = env["MENU_AGENT"]!
    var request = URLRequest(url: URL(string: "\(server)\(path)?context=uitest-scroll&agent=\(agent)")!)
    request.httpMethod = "POST"
    request.setValue("application/json", forHTTPHeaderField: "Content-Type")
    request.httpBody = Data(body.utf8)
    let done = expectation(description: path)
    URLSession.shared.dataTask(with: request) { _, _, _ in done.fulfill() }.resume()
    wait(for: [done], timeout: 10)
  }

  private func abort() {
    let server = env["SMITH_SERVER"]!, agent = env["MENU_AGENT"]!
    var request = URLRequest(url: URL(string: "\(server)/api/abort?context=uitest-scroll&agent=\(agent)")!)
    request.httpMethod = "POST"
    request.setValue("application/json", forHTTPHeaderField: "Content-Type")
    request.httpBody = Data("{}".utf8)
    let done = expectation(description: "abort")
    URLSession.shared.dataTask(with: request) { _, _, _ in done.fulfill() }.resume()
    wait(for: [done], timeout: 10)
  }

  /// Type and send a message; returns its bubble.
  private func send(_ app: XCUIApplication, _ text: String) -> XCUIElement {
    let field = app.textViews.firstMatch
    field.tap()
    field.typeText(text)
    app.buttons["Send"].tap()
    let bubble = app.scrollViews["conversation"].staticTexts[text]
    XCTAssertTrue(bubble.waitForExistence(timeout: 10), "the message shows")
    return bubble
  }

  /// The bottom of the bar above the conversation.
  private func barBottom(_ app: XCUIApplication) -> CGFloat {
    app.navigationBars.firstMatch.frame.maxY
  }

  private func unique(_ text: String) -> String {
    "\(text) \(Int(Date().timeIntervalSince1970) % 100000)"
  }

  func testSentMessageGoesToTheTopAndStaysWhileTheReplyStreams() throws {
    let app = try launch()
    let bubble = send(app, unique("Show the code samples, slow, no tools"))
    XCTAssertTrue(app.buttons["Stop"].waitForExistence(timeout: 10), "the reply streams")
    Thread.sleep(forTimeInterval: 1)
    let top = bubble.frame.minY
    XCTAssertGreaterThanOrEqual(top, barBottom(app) - 2, "under the bar")
    XCTAssertLessThan(top, barBottom(app) + 60, "at the top: \(top), bar \(barBottom(app))")

    // The reply grows below; the message stays where it is.
    Thread.sleep(forTimeInterval: 8)
    XCTAssertTrue(app.buttons["Stop"].exists, "it still streams")
    XCTAssertEqual(bubble.frame.minY, top, accuracy: 2, "the view does not follow the reply")

    // A long reply goes past the bottom (a fast one, from another
    // client): the view stays, Scroll to Bottom shows, and goes there.
    abort()
    XCTAssertTrue(app.buttons["Send"].waitForExistence(timeout: 10))
    post("/api/prompt", #"{"message":"Show the code samples, no tools"}"#)
    XCTAssertTrue(app.buttons["Stop"].waitForExistence(timeout: 10))
    let toBottom = app.buttons["Scroll to Bottom"]
    let shows = expectation(for: NSPredicate(format: "exists == true"), evaluatedWith: toBottom)
    wait(for: [shows], timeout: 30)
    toBottom.tap()
    Thread.sleep(forTimeInterval: 1)
    XCTAssertFalse(bubble.exists && bubble.frame.maxY > barBottom(app), "the message scrolled up and away")
  }

  func testYourScrollStaysDuringTheTurn() throws {
    let app = try launch()
    let bubble = send(app, unique("Show the code samples, slow, no tools"))
    XCTAssertTrue(app.buttons["Stop"].waitForExistence(timeout: 10))
    Thread.sleep(forTimeInterval: 1)
    // Drag down a little, and hold, so that it does not fling.
    let from = app.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.4))
    from.press(
      forDuration: 0.05, thenDragTo: from.withOffset(CGVector(dx: 0, dy: 120)), withVelocity: .slow,
      thenHoldForDuration: 0.3)
    Thread.sleep(forTimeInterval: 0.5)
    let moved = bubble.frame.minY
    Thread.sleep(forTimeInterval: 5)
    XCTAssertTrue(app.buttons["Stop"].exists, "it still streams")
    XCTAssertEqual(bubble.frame.minY, moved, accuracy: 2, "no snap back to the message")
  }

  func testAToolRowDoesNotMoveTheView() throws {
    let app = try launch()
    let bubble = send(app, unique("Do 3 steps, short"))
    XCTAssertTrue(app.buttons["Stop"].waitForExistence(timeout: 10))
    Thread.sleep(forTimeInterval: 1)
    let top = bubble.frame.minY
    // Tool rows of this turn come in below the message (one each 2 s).
    let below = app.scrollViews["conversation"].buttons.matching(
      NSPredicate(format: "label CONTAINS 'echo step 2'"))
    var found = false
    for _ in 0..<20 where !found {
      Thread.sleep(forTimeInterval: 0.5)
      found = (0..<below.count).contains { below.element(boundBy: $0).frame.minY > top }
    }
    XCTAssertTrue(found, "a tool row came in below the message")
    XCTAssertEqual(bubble.frame.minY, top, accuracy: 2, "a tool row does not move the view")
  }
}
