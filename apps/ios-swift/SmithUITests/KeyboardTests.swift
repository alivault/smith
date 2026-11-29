import XCTest

/// The composer's keyboard: no QuickType bar, a Hide Keyboard button only
/// while it is up, and the native ways to dismiss it (a tap on the
/// conversation, a drag down). Needs TEST_RUNNER_SMITH_SERVER and an agent
/// in TEST_RUNNER_MENU_AGENT. The simulator must show the on-screen
/// keyboard: `xcrun simctl spawn <device> defaults write
/// com.apple.keyboard.preferences AutomaticMinimizationEnabled -bool NO`
/// (else it hides the keys once it has seen the Mac's keyboard).
@MainActor
final class KeyboardTests: XCTestCase {
  private var env: [String: String] { ProcessInfo.processInfo.environment }

  override func setUp() {
    continueAfterFailure = false
  }

  private func waitGone(_ element: XCUIElement, timeout: TimeInterval = 5) -> Bool {
    let gone = XCTNSPredicateExpectation(predicate: NSPredicate(format: "exists == false"), object: element)
    return XCTWaiter.wait(for: [gone], timeout: timeout) == .completed
  }

  func testKeyboardHasNoPredictionsAndDismisses() throws {
    guard let server = env["SMITH_SERVER"], let agent = env["MENU_AGENT"] else {
      throw XCTSkip("Set TEST_RUNNER_SMITH_SERVER and TEST_RUNNER_MENU_AGENT.")
    }
    let app = XCUIApplication()
    app.launchArguments = ["-noNotificationPrompt", "YES", "-server", server, "-openAgent", agent]
    app.launch()
    let field = app.textViews["composer"]
    XCTAssertTrue(field.waitForExistence(timeout: 15))
    let hide = app.buttons["Hide Keyboard"]
    XCTAssertFalse(hide.exists, "no Hide Keyboard button without the keyboard")
    let keyboard = app.keyboards.firstMatch

    // The button hides the keyboard.
    field.tap()
    XCTAssertTrue(wait(app, shows: true), "the keyboard shows")
    field.typeText("Hello")
    // No QuickType predictions above the keys.
    for word in ["\"Hello\"", "Hello", "Hello's", "The", "I"] {
      XCTAssertFalse(
        keyboard.descendants(matching: .any).matching(NSPredicate(format: "label == %@ AND elementType != %d", word, XCUIElement.ElementType.key.rawValue)).firstMatch.exists,
        "a prediction shows: \(word)")
    }
    XCTAssertTrue(hide.waitForExistence(timeout: 3), "Hide Keyboard shows with the keyboard")
    hide.tap()
    XCTAssertTrue(wait(app, shows: false), "the button hides the keyboard")
    XCTAssertTrue(waitGone(hide), "and goes away")

    // A drag from the conversation into the keyboard and down hides it.
    field.tap()
    XCTAssertTrue(wait(app, shows: true), "the keyboard shows again")
    let from = app.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.35))
    from.press(
      forDuration: 0.05, thenDragTo: app.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 1.0)),
      withVelocity: .default, thenHoldForDuration: 0.3)
    XCTAssertTrue(wait(app, shows: false), "a drag down hides the keyboard")

    // A tap on the conversation hides it.
    field.tap()
    XCTAssertTrue(wait(app, shows: true), "the keyboard shows again")
    app.scrollViews["conversation"].coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.2)).tap()
    XCTAssertTrue(wait(app, shows: false), "a tap on the conversation hides the keyboard")
  }

  /// The keys on screen (the keyboard element can also be there off screen).
  private func wait(_ app: XCUIApplication, shows: Bool, timeout: TimeInterval = 5) -> Bool {
    let end = Date().addingTimeInterval(timeout)
    repeat {
      let keyboard = app.keyboards.firstMatch
      let onScreen = keyboard.exists && keyboard.frame.height > 150 && keyboard.frame.minY < app.frame.height - 100
      if onScreen == shows { return true }
      RunLoop.current.run(until: Date().addingTimeInterval(0.25))
    } while Date() < end
    return false
  }
}
