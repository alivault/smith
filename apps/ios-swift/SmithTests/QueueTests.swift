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

  @Test func dragWithinALaneAndAcrossLanes() {
    let rows = Queue.rows(messages)  // steer a, steer b, one, two
    // "two" above "one": stays a follow-up.
    let swapped = Queue.move(rows, from: [3], to: 2)
    #expect(swapped.map(\.text) == ["steer a", "steer b", "two", "one"])
    #expect(swapped.map(\.lane) == [.steer, .steer, .followUp, .followUp])
    // "one" to the top: above a steer, so it becomes a steer.
    let top = Queue.move(rows, from: [2], to: 0)
    #expect(top.map(\.text) == ["one", "steer a", "steer b", "two"])
    #expect(top[0].lane == .steer)
    // "steer a" to the end: below a follow-up, so it becomes a follow-up.
    let bottom = Queue.move(rows, from: [0], to: 4)
    #expect(bottom.map(\.text) == ["steer b", "one", "two", "steer a"])
    #expect(bottom[3].lane == .followUp)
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
