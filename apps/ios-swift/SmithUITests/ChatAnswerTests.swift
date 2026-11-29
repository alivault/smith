import XCTest

/// A message from the composer answers an open question, as on the web:
/// the server takes it as the answer (once, with its images), the card
/// shows "You answered in chat", and nothing is queued. Needs
/// TEST_RUNNER_SMITH_SERVER and an agent in TEST_RUNNER_MENU_AGENT.
@MainActor
final class ChatAnswerTests: XCTestCase {
  private var env: [String: String] { ProcessInfo.processInfo.environment }

  override func setUp() {
    continueAfterFailure = false
  }

  private func post(_ path: String, _ body: String) {
    let server = env["SMITH_SERVER"]!, agent = env["MENU_AGENT"]!
    var request = URLRequest(url: URL(string: "\(server)\(path)?context=uitest-answer&agent=\(agent)")!)
    request.httpMethod = "POST"
    request.setValue("application/json", forHTTPHeaderField: "Content-Type")
    request.httpBody = Data(body.utf8)
    let done = expectation(description: path)
    URLSession.shared.dataTask(with: request) { _, _, _ in done.fulfill() }.resume()
    wait(for: [done], timeout: 10)
  }

  func testComposerMessageAnswersTheOpenQuestion() throws {
    guard let server = env["SMITH_SERVER"], let agent = env["MENU_AGENT"] else {
      throw XCTSkip("Set TEST_RUNNER_SMITH_SERVER and TEST_RUNNER_MENU_AGENT.")
    }
    let app = XCUIApplication()
    app.launchArguments = ["-noNotificationPrompt", "YES", "-server", server, "-openAgent", agent]
    app.launch()
    XCTAssertTrue(app.textViews["composer"].waitForExistence(timeout: 15))

    // A unique answer, so that the count below sees only this run.
    let answer = "Use SQLite \(Int(Date().timeIntervalSince1970) % 100000)"
    post("/api/prompt", #"{"message":"Pick a database for the app: ask, short"}"#)
    let waiting = app.staticTexts["The agent waits for your answer"]
    // The view does not follow new rows: go to the end for the card.
    for _ in 0..<15 where !waiting.waitForExistence(timeout: 1) {
      let toBottom = app.buttons["Scroll to Bottom"]
      if toBottom.exists { toBottom.tap() }
    }
    XCTAssertTrue(waiting.exists, "the question shows")

    let field = app.textViews.firstMatch
    XCTAssertTrue(
      app.textViews["Type your answer…"].waitForExistence(timeout: 5) || field.exists, "the composer is there")
    field.tap()
    field.typeText(answer)
    let send = app.buttons["Send Answer"]
    XCTAssertTrue(send.waitForExistence(timeout: 5), "Send answers the question")
    XCTAssertFalse(app.buttons["Queue Message"].exists, "it does not queue")
    send.tap()

    XCTAssertTrue(app.staticTexts["You answered in chat"].waitForExistence(timeout: 15), "the card is answered")
    XCTAssertTrue(waitGone(waiting, timeout: 10), "the question no longer waits")
    XCTAssertFalse(app.descendants(matching: .any)["queue-bar"].exists, "nothing is queued")
    // The turn goes on and ends; the answer shows once (in the card).
    XCTAssertTrue(app.buttons["Send"].waitForExistence(timeout: 30), "the turn ends")
    let copies = app.staticTexts.matching(NSPredicate(format: "label == %@", answer)).count
    XCTAssertEqual(copies, 1, "the answer shows once")
  }

  private func waitGone(_ element: XCUIElement, timeout: TimeInterval) -> Bool {
    let gone = XCTNSPredicateExpectation(predicate: NSPredicate(format: "exists == false"), object: element)
    return XCTWaiter.wait(for: [gone], timeout: timeout) == .completed
  }
}
