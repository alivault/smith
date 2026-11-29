import Foundation
import Testing

@testable import Smith

private func message(_ id: String, _ text: String, _ lane: String = "followUp") -> PendingUserMessage {
  PendingUserMessage(pendingId: id, text: text, streamingBehavior: lane)
}

@Suite("Queue")
struct QueueTests {
  let messages = [
    message("pending:1", "one"), message("pending:2", "steer a", "steer"), message("pending:3", "two"),
    message("pending:4", "steer b", "steer"),
  ]

  @Test func ordersSteersFirst() {
    let rows = Queue.rows(messages)
    #expect(rows.map(\.text) == ["steer a", "steer b", "one", "two"])
    #expect(rows.map(\.lane) == [.steer, .steer, .followUp, .followUp])
    #expect(!Queue.isPaused(rows))
  }

  @Test func heldRowsKeepTheirIdentity() {
    let rows = Queue.rows([message("held:7", "x")])
    #expect(Queue.isPaused(rows))
    #expect(rows[0].id == "7")
    #expect(Queue.identity("pending:7") == rows[0].id)
  }

  @Test func steerNowMovesAFollowUpToTheEndOfTheSteers() {
    let rows = Queue.setLane(Queue.rows(messages), id: "3", lane: .steer)
    #expect(rows.map(\.text) == ["steer a", "steer b", "two", "one"])
    #expect(rows[2].lane == .steer)
    let back = Queue.setLane(rows, id: "2", lane: .followUp)
    #expect(back.map(\.text) == ["steer b", "two", "steer a", "one"])
    #expect(back[2].lane == .followUp)
  }

  @Test func drawerItemsHaveALaneHeading() {
    let items = Queue.items(Queue.rows(messages))
    #expect(items.map(\.id) == ["lane-steer", "2", "4", "lane-followUp", "1", "3"])
    #expect(items[0] == .header(.steer, count: 2))
    let empty = Queue.items(Queue.rows([message("pending:1", "one")]))
    #expect(empty.map(\.id) == ["lane-steer", "empty-steer", "lane-followUp", "1"])
    // A drop on the empty Steer lane (above or below its placeholder).
    let one = Queue.rows([message("pending:1", "one"), message("pending:2", "two")])
    #expect(Queue.moveItems(one, from: [3], to: 1).map(\.lane) == [.steer, .followUp])
    #expect(Queue.moveItems(one, from: [4], to: 2).map(\.text) == ["two", "one"])
    #expect(Queue.moveItems(one, from: [4], to: 2)[0].lane == .steer)
    // A drag of the placeholder changes nothing.
    #expect(Queue.moveItems(one, from: [1], to: 4) == one)
  }

  @Test func dragWithinALaneAndAcrossLanes() {
    // Items: [Steer] steer a, steer b, [Follow-up] one, two
    let rows = Queue.rows(messages)
    // "two" above "one": stays a follow-up.
    let swapped = Queue.moveItems(rows, from: [5], to: 4)
    #expect(swapped.map(\.text) == ["steer a", "steer b", "two", "one"])
    #expect(swapped.map(\.lane) == [.steer, .steer, .followUp, .followUp])
    // "one" under the Steer heading: it becomes the first steer.
    let steer = Queue.moveItems(rows, from: [4], to: 1)
    #expect(steer.map(\.text) == ["one", "steer a", "steer b", "two"])
    #expect(steer.map(\.lane) == [.steer, .steer, .steer, .followUp])
    // Above the Steer heading also means steer.
    #expect(Queue.moveItems(rows, from: [4], to: 0)[0].lane == .steer)
    // "steer a" to the end: a follow-up.
    let bottom = Queue.moveItems(rows, from: [1], to: 6)
    #expect(bottom.map(\.text) == ["steer b", "one", "two", "steer a"])
    #expect(bottom[3].lane == .followUp)
    // "steer b" just under the Follow-up heading: the first follow-up.
    let first = Queue.moveItems(rows, from: [2], to: 4)
    #expect(first.map(\.text) == ["steer a", "steer b", "one", "two"])
    #expect(first.map(\.lane) == [.steer, .followUp, .followUp, .followUp])
  }

  @Test func reorderBodySendsTextOnlyForEditedRows() {
    let rows = Queue.edit(Queue.rows(messages), id: "1", text: "ONE")
    let body = Queue.reorderBody(rows, edited: ["1"])
    #expect(body.count == 4)
    #expect(body[2]["pendingId"]?.string == "pending:1")
    #expect(body[2]["text"]?.string == "ONE")
    #expect(body[2]["streamingBehavior"]?.string == "followUp")
    #expect(body[0]["text"] == nil)
    #expect(body[0]["streamingBehavior"]?.string == "steer")
  }

  @Test func recognizesNotices() {
    #expect(AgentNotice.parse("[Subagent s12: done] Fix the tests\nAll green.")?.kind == .agent)
    #expect(AgentNotice.parse("[Message from agent s3] hello")?.kind == .agent)
    #expect(AgentNotice.parse("[Job finished] npm test exited with code 0 after 3s.")?.kind == .job)
    #expect(AgentNotice.parse("[Timer] Check the build\n(timer t1)")?.kind == .timer)
    #expect(AgentNotice.parse("[Watch timed out] PR checks: the condition did not come true.")?.kind == .watch)
    #expect(AgentNotice.parse("[x] a normal prompt") == nil)
    #expect(AgentNotice.parse("Fix the bug") == nil)
    let rows = Queue.rows([message("pending:9", "[Job failed] build exited with code 1 after 2s.")])
    #expect(rows[0].notice?.kind == .job)
  }
}
