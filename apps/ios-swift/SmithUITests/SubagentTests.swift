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

  private func waitGone(_ element: XCUIElement, timeout: TimeInterval = 5) -> Bool {
    let predicate = NSPredicate(format: "exists == false")
    return XCTWaiter.wait(for: [XCTNSPredicateExpectation(predicate: predicate, object: element)], timeout: timeout)
      == .completed
  }

  func testTreeExpandCollapseAndPersist() throws {
    var app = try launch()
    let parent = row(app, "Plan the release")
    XCTAssertTrue(parent.waitForExistence(timeout: 15))
    // Open by default: a subagent works and one waits.
    let lint = row(app, "Lint the code")
    XCTAssertTrue(lint.waitForExistence(timeout: 5), "the subagent of a subagent shows")
    XCTAssertEqual(lint.identifier, "subagent-row")
    XCTAssertTrue(row(app, "Review the docs").exists)

    app.buttons["Hide 4 subagents"].tap()
    XCTAssertTrue(waitGone(row(app, "Review the docs")), "collapse hides the subagents")
    XCTAssertTrue(app.buttons["Show 4 subagents"].exists)

    // The state stays after a new start.
    app.terminate()
    app = try launch()
    XCTAssertTrue(row(app, "Plan the release").waitForExistence(timeout: 15))
    XCTAssertTrue(app.buttons["Show 4 subagents"].waitForExistence(timeout: 5), "collapsed after a restart")
    XCTAssertFalse(row(app, "Review the docs").exists)

    app.buttons["Show 4 subagents"].tap()
    XCTAssertTrue(row(app, "Review the docs").waitForExistence(timeout: 5), "expand shows them again")
    // A nested parent collapses on its own.
    app.buttons["Hide 1 subagent"].tap()
    XCTAssertTrue(waitGone(row(app, "Lint the code")))
    XCTAssertTrue(row(app, "Review the docs").exists)
    app.buttons["Show 1 subagent"].tap()
    XCTAssertTrue(row(app, "Lint the code").waitForExistence(timeout: 5))

    // A subagent whose parent is archived is a top-level row.
    let orphan = row(app, "Try the old API")
    XCTAssertTrue(orphan.exists)
    XCTAssertEqual(orphan.identifier, "agent-row")
    XCTAssertTrue((orphan.value as? String ?? "").contains("Subagent of an archived agent"))
  }

  func testOpenSubagentBreadcrumbAndSubagentsMenu() throws {
    let app = try launch()
    let child = row(app, "Review the docs")
    XCTAssertTrue(child.waitForExistence(timeout: 15))
    child.tap()
    let breadcrumb = app.buttons["Parent agent: Plan the release"]
    XCTAssertTrue(breadcrumb.waitForExistence(timeout: 10), "a subagent shows its parent")
    breadcrumb.tap()

    let menu = app.buttons["Subagents, 3"]
    XCTAssertTrue(menu.waitForExistence(timeout: 10), "the parent lists its subagents")
    XCTAssertTrue(app.navigationBars["Plan the release"].exists || app.staticTexts["Plan the release"].exists)
    menu.tap()
    let target = app.buttons["Run the tests"]
    XCTAssertTrue(target.waitForExistence(timeout: 5))
    target.tap()
    XCTAssertTrue(
      app.buttons["Parent agent: Plan the release"].waitForExistence(timeout: 10), "the subagent opens")
    XCTAssertTrue(app.buttons["Subagents, 1"].waitForExistence(timeout: 5), "it has its own subagent")
  }

  func testSearchShowsSubagentsWithTheirParent() throws {
    let app = try launch()
    XCTAssertTrue(row(app, "Plan the release").waitForExistence(timeout: 15))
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
    XCTAssertTrue(parent.waitForExistence(timeout: 15))
    parent.swipeLeft()
    if !app.buttons["Pin"].waitForExistence(timeout: 3) {
      app.buttons["Unpin"].tap()  // pinned by an earlier run
      parent.swipeLeft()
    }
    app.buttons["Pin"].tap()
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
    review.swipeRight()
    XCTAssertTrue(app.buttons["Mark as Unread"].waitForExistence(timeout: 3) || app.buttons["Mark as Read"].exists)
    review.swipeLeft()  // close the actions
    parent.swipeLeft()
    app.buttons["Unpin"].tap()
    XCTAssertTrue(waitGone(pinnedHeader, timeout: 10))
  }
}
