import XCTest
import UIKit

/// End-to-end flows against a fake Smith (`scripts/fake-smith.mjs`). Run with
///
///   TEST_RUNNER_SMITH_SERVER=http://127.0.0.1:3263 \
///   TEST_RUNNER_SCREENSHOT_DIR=/tmp/shots \
///   xcodebuild test -scheme SmithUITests -destination '…'
///
/// The tests skip when no server is set. Never point them at your real Smith:
/// they start agents.
@MainActor
final class FlowTests: XCTestCase {
  private var server: String? { ProcessInfo.processInfo.environment["SMITH_SERVER"] }

  override func setUp() {
    continueAfterFailure = false
  }

  private func launch(_ extra: [String] = []) throws -> XCUIApplication {
    guard let server else { throw XCTSkip("Set TEST_RUNNER_SMITH_SERVER to a fake Smith.") }
    let app = XCUIApplication()
    app.launchArguments = ["-noNotificationPrompt", "YES", "-server", server] + extra
    app.launch()
    return app
  }

  private func shot(_ name: String) {
    guard let dir = ProcessInfo.processInfo.environment["SCREENSHOT_DIR"] else { return }
    let data = XCUIScreen.main.screenshot().pngRepresentation
    try? data.write(to: URL(fileURLWithPath: dir).appendingPathComponent("\(name).png"))
  }

  /// New agent → the agent asks a question → answer it → the answer streams.
  func testNewAgentAsksAndGetsAnAnswer() throws {
    let app = try launch()
    app.buttons["New Agent"].firstMatch.tap()
    let prompt = app.textFields["What should the agent do?"]
    XCTAssertTrue(prompt.waitForExistence(timeout: 5))
    prompt.tap()
    prompt.typeText("Please ask which database to use")
    shot("new-agent")
    app.buttons["Start"].tap()

    let option = app.buttons.matching(NSPredicate(format: "label BEGINSWITH %@", "SQLite")).firstMatch
    XCTAssertTrue(option.waitForExistence(timeout: 20), "the question card shows")
    XCTAssertTrue(app.staticTexts["The agent waits for your answer"].exists)
    shot("question")
    option.tap()

    XCTAssertTrue(app.staticTexts["Your answer"].waitForExistence(timeout: 20))
    let answer = app.staticTexts["Here is what I found in the project."]
    XCTAssertTrue(answer.waitForExistence(timeout: 30), "the agent answers after the question")
  }

  /// Send while idle, queue a follow-up while it works, then stop.
  func testSendQueueAndStop() throws {
    let app = try launch(["-openAgent", ProcessInfo.processInfo.environment["SMITH_AGENT"] ?? "smith:s2"])
    let field = app.textViews["composer"]
    XCTAssertTrue(field.waitForExistence(timeout: 15))
    field.tap()
    field.typeText("Answer slowly, no tools")
    app.buttons["Send"].tap()

    let stop = app.buttons["Stop"]
    XCTAssertTrue(stop.waitForExistence(timeout: 15), "Stop shows while the agent works")
    let queued = app.textViews["Queue a message…"]
    XCTAssertTrue(queued.waitForExistence(timeout: 5))
    queued.tap()
    queued.typeText("Then summarize, no tools")
    app.buttons["Queue Message"].tap()
    let row = app.descendants(matching: .any).matching(identifier: "queue-bar").firstMatch
    XCTAssertTrue(row.waitForExistence(timeout: 10), "the queue shows")
    XCTAssertEqual(row.value as? String, "Next: Then summarize, no tools")
    shot("conversation-working")

    XCTAssertTrue(stop.waitForExistence(timeout: 5))
    stop.tap()
    // After a Stop the queue is paused; Clear (in the drawer) empties it.
    XCTAssertTrue(app.buttons["Resume Queue"].waitForExistence(timeout: 15), "Stop pauses the queue")
    row.tap()
    let clear = app.buttons["Clear Queue"]
    XCTAssertTrue(clear.waitForExistence(timeout: 5))
    clear.tap()
    XCTAssertTrue(app.buttons["Send"].waitForExistence(timeout: 15), "Send comes back after Stop")
    let gone = expectation(for: NSPredicate(format: "exists == false"), evaluatedWith: row)
    wait(for: [gone], timeout: 10)
  }

  /// Allow notifications, then an agent that finishes while you look at the
  /// list shows a banner.
  func testNotificationWhenAnAgentFinishes() async throws {
    guard let server else { throw XCTSkip("Set TEST_RUNNER_SMITH_SERVER to a fake Smith.") }
    let agent = ProcessInfo.processInfo.environment["SMITH_AGENT"] ?? "smith:s2"
    let app = XCUIApplication()
    app.launchArguments = ["-server", server]
    app.launch()
    let springboard = XCUIApplication(bundleIdentifier: "com.apple.springboard")
    let allow = springboard.buttons["Allow"]
    if allow.waitForExistence(timeout: 5) { allow.tap() }

    var request = URLRequest(url: URL(string: "\(server)/api/prompt?context=uitest&agent=\(agent)")!)
    request.httpMethod = "POST"
    request.setValue("application/json", forHTTPHeaderField: "Content-Type")
    request.httpBody = Data(#"{"message":"Quick answer, no tools"}"#.utf8)
    _ = try await URLSession.shared.data(for: request)

    let banner = springboard.descendants(matching: .any)
      .matching(NSPredicate(format: "label CONTAINS[c] %@", "Explain the layout")).firstMatch
    let found = banner.waitForExistence(timeout: 30)
    shot("notification")
    XCTAssertTrue(found, "a notification banner shows")
  }

  private func picture(_ color: UIColor, size: CGSize = CGSize(width: 900, height: 600)) -> UIImage {
    UIGraphicsImageRenderer(size: size).image { context in
      color.setFill()
      context.fill(CGRect(origin: .zero, size: size))
    }
  }

  /// The Paste menu and ⌘V: images become attachments, text stays text.
  func testPasteImagesAndText() throws {
    let app = try launch(["-openAgent", ProcessInfo.processInfo.environment["SMITH_AGENT"] ?? "smith:s2"])
    let field = app.textViews["composer"]
    XCTAssertTrue(field.waitForExistence(timeout: 15))
    field.tap()

    // Two images from the Paste menu.
    UIPasteboard.general.images = [picture(.systemTeal), picture(.systemPink)]
    let paste = app.menuItems["Paste"]
    field.press(forDuration: 1.2)
    XCTAssertTrue(paste.waitForExistence(timeout: 5), "the edit menu offers Paste for an image")
    paste.tap()
    XCTAssertTrue(app.buttons["Remove Photo 2"].waitForExistence(timeout: 10), "two images are attached")
    XCTAssertEqual(field.value as? String ?? "", "", "no text from an image paste")
    shot("paste")

    // Text still pastes as text.
    UIPasteboard.general.string = "Pasted text"
    field.press(forDuration: 1.2)
    XCTAssertTrue(paste.waitForExistence(timeout: 5))
    paste.tap()
    expectation(for: NSPredicate(format: "value CONTAINS %@", "Pasted text"), evaluatedWith: field)
    waitForExpectations(timeout: 5)
    XCTAssertFalse(app.buttons["Remove Photo 3"].exists)

    // One more image (a mixed board: the image goes in as an attachment).
    UIPasteboard.general.image = picture(.systemYellow)
    field.press(forDuration: 1.2)
    XCTAssertTrue(paste.waitForExistence(timeout: 5))
    paste.tap()
    XCTAssertTrue(app.buttons["Remove Photo 3"].waitForExistence(timeout: 10), "a third image is attached")
    XCTAssertEqual((field.value as? String)?.contains("Pasted text"), true, "the text stays")
    // ⌘V on a hardware keyboard calls the same `paste(_:)`; XCUITest's
    // typeKey does not reach the app with the simulator's software keyboard.

    // Remove one image.
    app.buttons["Remove Photo 1"].tap()
    XCTAssertFalse(app.buttons["Remove Photo 3"].waitForExistence(timeout: 2))
  }
}
