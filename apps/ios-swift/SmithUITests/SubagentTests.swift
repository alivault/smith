import XCTest

/// The subagent tree of the agent list, against a fake Smith with the tree
/// of `scripts/seed-subagents.mjs`:
///
///   Plan the release → Run the tests → Lint the code (works)
///                    → Review the docs (waits), Summarize the changes
///   Try the old API (its parent is archived)
@MainActor
final class SubagentTests: XCTestCase {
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

  private func row(_ app: XCUIApplication, _ title: String) -> XCUIElement {
    app.descendants(matching: .any).matching(
      NSPredicate(format: "label == %@ AND (identifier == 'agent-row' OR identifier == 'subagent-row')", title)
    ).firstMatch
  }

  /// Wait for the list, then scroll until `element` shows near the top
  /// (other tests make newer agents, which push the tree down).
  private func reveal(_ app: XCUIApplication, _ element: XCUIElement) -> Bool {
    let anyRow = app.descendants(matching: .any).matching(identifier: "agent-row").firstMatch
    guard anyRow.waitForExistence(timeout: 15) else { return false }
    if !(element.exists && element.isHittable) {
      for _ in 0..<4 { app.collectionViews.firstMatch.swipeDown(velocity: .fast) }
    }
    for _ in 0..<12 where !(element.exists && element.isHittable) {
      app.collectionViews.firstMatch.swipeUp(velocity: .slow)
    }
    guard element.exists else { return false }
    // Drag in the margin beside the rows, so that no row takes it as a swipe.
    let top = app.frame.height * 0.22
    if element.frame.minY > top + 40 {
      let from = app.coordinate(withNormalizedOffset: CGVector(dx: 0.02, dy: 0))
        .withOffset(CGVector(dx: 0, dy: element.frame.minY))
      from.press(
        forDuration: 0.05, thenDragTo: from.withOffset(CGVector(dx: 0, dy: top - element.frame.minY)),
        withVelocity: .slow, thenHoldForDuration: 0.3)
    }
    return true
  }

  private func waitGone(_ element: XCUIElement, timeout: TimeInterval = 5) -> Bool {
    let predicate = NSPredicate(format: "exists == false")
    return XCTWaiter.wait(for: [XCTNSPredicateExpectation(predicate: predicate, object: element)], timeout: timeout)
      == .completed
  }

  func testTreeExpandCollapseAndPersist() throws {
    // Start without a stored open or closed state.
    var app = try launch(["-agentTreeExpanded", "{}"])
    let parent = row(app, "Plan the release")
    XCTAssertTrue(reveal(app, parent))
    // Open by default: a subagent waits.
    XCTAssertTrue(row(app, "Review the docs").waitForExistence(timeout: 5), "a parent with a waiting subagent is open")
    // "Run the tests" is open only while "Lint the code" works.
    let lint = row(app, "Lint the code")
    if !lint.exists { app.buttons["Show 1 subagent of Run the tests"].tap() }
    XCTAssertTrue(lint.waitForExistence(timeout: 5), "the subagent of a subagent shows")
    XCTAssertEqual(lint.identifier, "subagent-row")

    app.buttons["Hide 4 subagents of Plan the release"].tap()
    XCTAssertTrue(waitGone(row(app, "Review the docs")), "collapse hides the subagents")
    XCTAssertTrue(app.buttons["Show 4 subagents of Plan the release"].exists)

    // The state stays after a new start.
    app.terminate()
    app = try launch()
    XCTAssertTrue(reveal(app, row(app, "Plan the release")))
    XCTAssertTrue(app.buttons["Show 4 subagents of Plan the release"].waitForExistence(timeout: 5), "collapsed after a restart")
    XCTAssertFalse(row(app, "Review the docs").exists)

    app.buttons["Show 4 subagents of Plan the release"].tap()
    XCTAssertTrue(row(app, "Review the docs").waitForExistence(timeout: 5), "expand shows them again")
    // A nested parent collapses on its own.
    app.buttons["Hide 1 subagent of Run the tests"].tap()
    XCTAssertTrue(waitGone(row(app, "Lint the code")))
    XCTAssertTrue(row(app, "Review the docs").exists)
    app.buttons["Show 1 subagent of Run the tests"].tap()
    XCTAssertTrue(row(app, "Lint the code").waitForExistence(timeout: 5))

    // A subagent whose parent is archived is a top-level row.
    let orphan = row(app, "Try the old API")
    XCTAssertTrue(reveal(app, orphan))
    XCTAssertEqual(orphan.identifier, "agent-row")
    XCTAssertTrue((orphan.value as? String ?? "").contains("Subagent of an archived agent"))
  }

  private func menuItem(_ app: XCUIApplication, _ title: String) -> XCUIElement {
    app.buttons.matching(NSPredicate(format: "label == %@", title)).firstMatch
  }

  /// Open More, then its Subagents submenu, until `title` shows in it.
  private func openSubagents(_ app: XCUIApplication, showing title: String) {
    let more = app.buttons["more-menu"]
    XCTAssertTrue(more.waitForExistence(timeout: 10))
    more.tap()
    let submenu = app.buttons.matching(NSPredicate(format: "label BEGINSWITH 'Subagents'")).firstMatch
    XCTAssertTrue(submenu.waitForExistence(timeout: 5), "More has a Subagents submenu")
    // A tap while the menu still opens or changes is lost: try again.
    let item = menuItem(app, title)
    for _ in 0..<3 where !item.exists {
      Thread.sleep(forTimeInterval: 0.8)
      if submenu.exists { submenu.tap() }
      _ = item.waitForExistence(timeout: 3)
    }
    XCTAssertTrue(item.exists, "the submenu lists \(title)")
  }

  func testOpenSubagentBreadcrumbAndSubagentsMenu() throws {
    let app = try launch()
    let child = row(app, "Review the docs")
    XCTAssertTrue(reveal(app, child))
    child.tap()
    let breadcrumb = app.buttons["Parent agent: Plan the release"]
    XCTAssertTrue(breadcrumb.waitForExistence(timeout: 10), "a subagent shows its parent")
    breadcrumb.tap()

    // The header has one More button; its Subagents submenu lists them.
    XCTAssertTrue(app.navigationBars["Plan the release"].waitForExistence(timeout: 10))
    openSubagents(app, showing: "Run the tests")
    for title in ["Summarize the changes", "Review the docs"] {
      XCTAssertTrue(menuItem(app, title).waitForExistence(timeout: 5), "the submenu lists \(title)")
    }
    let target = menuItem(app, "Run the tests")
    XCTAssertTrue(target.waitForExistence(timeout: 5))
    target.tap()
    XCTAssertTrue(
      app.buttons["Parent agent: Plan the release"].waitForExistence(timeout: 10), "the subagent opens")
    // "Lint the code" works (400 slow steps): the menu must open while the
    // list and the panel update.
    let more = app.buttons["more-menu"]
    let working = expectation(for: NSPredicate(format: "value CONTAINS 'working'"), evaluatedWith: more)
    wait(for: [working], timeout: 15)
    openSubagents(app, showing: "Lint the code")
  }

  func testSearchShowsSubagentsWithTheirParent() throws {
    let app = try launch()
    XCTAssertTrue(app.descendants(matching: .any).matching(identifier: "agent-row").firstMatch.waitForExistence(timeout: 15))
    let search = app.searchFields.firstMatch
    search.tap()
    search.typeText("Lint")
    let result = row(app, "Lint the code")
    XCTAssertTrue(result.waitForExistence(timeout: 5))
    XCTAssertTrue((result.value as? String ?? "").contains("in Run the tests"), "the parent's name is context")
  }

  /// A pinned parent shows its subagents in the Pinned section, and they
  /// leave the project section; swipe actions work on a subagent row.
  func testPinnedParentKeepsItsTree() throws {
    let app = try launch()
    let parent = row(app, "Plan the release")
    XCTAssertTrue(reveal(app, parent))
    parent.swipeLeft()
    if !app.buttons["Pin"].waitForExistence(timeout: 3) {
      app.buttons["Unpin"].tap()  // pinned by an earlier run
      parent.swipeLeft()
    }
    app.buttons["Pin"].tap()
    for _ in 0..<12 where !app.staticTexts["Pinned"].exists {
      app.collectionViews.firstMatch.swipeDown(velocity: .fast)
    }
    app.collectionViews.firstMatch.swipeDown(velocity: .fast)
    let pinnedHeader = app.staticTexts["Pinned"]
    XCTAssertTrue(pinnedHeader.waitForExistence(timeout: 10))
    let review = row(app, "Review the docs")
    XCTAssertTrue(review.waitForExistence(timeout: 5))
    XCTAssertEqual(
      app.descendants(matching: .any).matching(
        NSPredicate(format: "label == 'Review the docs' AND identifier == 'subagent-row'")
      ).count, 1,
      "the subagent shows once")
    XCTAssertGreaterThan(review.frame.minY, pinnedHeader.frame.minY)

    // A swipe on a subagent row.
    bringToMiddle(app, review)
    review.swipeRight()
    XCTAssertTrue(app.buttons["Mark as Unread"].waitForExistence(timeout: 3) || app.buttons["Mark as Read"].exists)
    review.swipeLeft()  // close the actions
    parent.swipeLeft()
    app.buttons["Unpin"].tap()
    // Pinned goes away, or (when other agents are pinned) the parent's
    // actions offer Pin again.
    if !waitGone(pinnedHeader, timeout: 5) {
      let row = app.descendants(matching: .any).matching(
        NSPredicate(format: "label == 'Plan the release' AND identifier == 'agent-row'")
      ).firstMatch
      for _ in 0..<6 where !row.waitForExistence(timeout: 1) {
        app.collectionViews.firstMatch.swipeUp(velocity: .slow)
      }
      bringToMiddle(app, row)
      row.swipeLeft()
      XCTAssertTrue(app.buttons["Pin"].waitForExistence(timeout: 3), "the parent is not pinned")
    }
  }
}
