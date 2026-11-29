import Foundation
import Testing

@testable import Smith

private func agent(
  _ id: String, parent: String? = nil, streaming: Bool = false, needsInput: Bool = false, at minute: Int = 0
) -> AgentSummary {
  let time = "2026-01-01T00:\(String(format: "%02d", minute)):00.000Z"
  return AgentSummary(
    path: "smith:\(id)", id: id, title: id, modified: time, lastUserMessageAt: time, lastMessageAt: time,
    streaming: streaming, parent: parent, needsInput: needsInput)
}

@Suite("Agent tree")
struct AgentTreeTests {
  // p ─┬─ a ── a1 (works)
  //    └─ b
  // q
  // o (its parent is gone)
  let agents = [
    agent("p", at: 9), agent("a", parent: "p", at: 8), agent("a1", parent: "a", streaming: true, at: 7),
    agent("b", parent: "p", at: 6), agent("q", at: 5), agent("o", parent: "gone", at: 4),
  ]

  private func rows(_ expanded: [String: Bool] = [:]) -> [AgentTreeRow] {
    AgentTree.rows(
      roots: AgentTree.roots(of: agents), members: agents, all: agents,
      isExpanded: { agent, fallback in expanded[agent.id] ?? fallback })
  }

  @Test func nestsSubagentsUnderTheirParents() {
    let rows = rows()
    #expect(rows.map(\.id) == ["p", "a", "a1", "b", "q", "o"])
    #expect(rows.map(\.depth) == [0, 1, 2, 1, 0, 0])
    #expect(rows[0].descendantCount == 3)
    #expect(rows[1].descendantCount == 1)
  }

  @Test func opensParentsWithAWorkingSubagentByDefault() {
    let lazy = [agent("x"), agent("y", parent: "x")]
    let closed = AgentTree.rows(
      roots: AgentTree.roots(of: lazy), members: lazy, all: lazy, isExpanded: { $1 })
    #expect(closed.map(\.id) == ["x"])
    #expect(!closed[0].expanded)
    #expect(rows()[0].expanded)
  }

  @Test func aCollapsedParentShowsWhatItsSubagentsDo() {
    let rows = rows(["p": false])
    #expect(rows.map(\.id) == ["p", "q", "o"])
    #expect(rows[0].hiddenStatus == .working)
    let waiting = [agent("x"), agent("y", parent: "x", needsInput: true), agent("z", parent: "x", streaming: true)]
    let collapsed = AgentTree.rows(
      roots: AgentTree.roots(of: waiting), members: waiting, all: waiting, isExpanded: { _, _ in false })
    #expect(collapsed[0].hiddenStatus == .waiting)
  }

  @Test func marksASubagentWithoutItsParent() {
    let rows = rows()
    #expect(rows.first { $0.id == "o" }?.orphan == true)
    #expect(rows.first { $0.id == "q" }?.orphan == false)
  }

  @Test func survivesAParentLoop() {
    let loop = [agent("l1", parent: "l2"), agent("l2", parent: "l1")]
    let rows = AgentTree.rows(
      roots: AgentTree.roots(of: loop), members: loop, all: loop, isExpanded: { _, _ in true })
    #expect(Set(rows.map(\.id)) == ["l1", "l2"])
  }
}
