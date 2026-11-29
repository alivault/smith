import XCTest

/// The model chip's Model and Effort submenus: they open and a pick works,
/// when the agent is idle and while a turn streams (the composer draws
/// again with each word). Needs TEST_RUNNER_SMITH_SERVER and an agent in
/// TEST_RUNNER_MENU_AGENT (any agent of the fake Smith).
@MainActor
final class ModelMenuTests: XCTestCase {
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
    return app
  }

  private func post(_ path: String, _ body: String) {
    let server = env["SMITH_SERVER"]!, agent = env["MENU_AGENT"]!
    var request = URLRequest(url: URL(string: "\(server)\(path)?context=uitest-menu&agent=\(agent)")!)
    request.httpMethod = "POST"
    request.setValue("application/json", forHTTPHeaderField: "Content-Type")
    request.httpBody = Data(body.utf8)
    let done = expectation(description: path)
    URLSession.shared.dataTask(with: request) { _, _, _ in done.fulfill() }.resume()
    wait(for: [done], timeout: 10)
  }

  private func chip(_ app: XCUIApplication) -> XCUIElement {
    app.buttons.matching(NSPredicate(format: "label BEGINSWITH 'Model and effort'")).firstMatch
  }

  /// Open the chip's menu, then the submenu `name`, then pick `item`.
  private func pick(_ app: XCUIApplication, _ name: String, _ item: String) {
    let chip = chip(app)
    // The chip is in the open composer (while you type).
    if !chip.waitForExistence(timeout: 2) { app.textViews["composer"].tap() }
    XCTAssertTrue(chip.waitForExistence(timeout: 10))
    chip.tap()
    let submenu = app.buttons.matching(NSPredicate(format: "label BEGINSWITH %@", name)).firstMatch
    XCTAssertTrue(submenu.waitForExistence(timeout: 5), "the menu shows \(name)")
    // The submenu must open on the first tap (no retry): a menu that is
    // built again while it is open loses this tap.
    Thread.sleep(forTimeInterval: 0.8)
    submenu.tap()
    let row = app.buttons.matching(NSPredicate(format: "label == %@", item)).firstMatch
    XCTAssertTrue(row.waitForExistence(timeout: 3), "the \(name) submenu opens and lists \(item)")
    row.tap()
  }

  private func expectChip(_ app: XCUIApplication, _ text: String) {
    let changed = expectation(
      for: NSPredicate(format: "label == %@", "Model and effort: \(text)"), evaluatedWith: chip(app))
    wait(for: [changed], timeout: 10)
  }

  private func run(_ app: XCUIApplication) {
    pick(app, "Effort", "High")
    expectChip(app, "Opus 5.5, High")
    pick(app, "Model", "Sonnet 5")
    expectChip(app, "Sonnet 5, High")
    pick(app, "Effort", "Low")
    expectChip(app, "Sonnet 5, Low")
    pick(app, "Model", "Opus 5.5")
    pick(app, "Effort", "Medium")
    expectChip(app, "Opus 5.5, Medium")
  }

  func testSubmenusWhenIdle() throws {
    let app = try launch()
    XCTAssertTrue(app.buttons["Send"].waitForExistence(timeout: 15), "the agent is idle")
    run(app)
  }

  func testSubmenusWhileATurnStreams() throws {
    let app = try launch()
    XCTAssertTrue(app.buttons["Send"].waitForExistence(timeout: 15))
    post("/api/prompt", #"{"message":"Show the code samples, slow, no tools"}"#)
    XCTAssertTrue(app.buttons["Stop"].waitForExistence(timeout: 10), "a turn streams")
    run(app)
    XCTAssertTrue(app.buttons["Stop"].exists, "it still streamed during the picks")
    post("/api/abort", "{}")
  }
}
