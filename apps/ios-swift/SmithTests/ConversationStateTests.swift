import Foundation
import Testing

@testable import Smith

private func decode<T: Decodable>(_ type: T.Type, _ json: String) throws -> T {
  try JSONDecoder().decode(T.self, from: Data(json.utf8))
}

private func user(_ key: String, _ text: String) -> ConversationItem {
  .user(UserItem(itemKey: key, text: text, images: []))
}

private func assistant(_ key: String, _ blocks: [AssistantBlock], streaming: Bool = false) -> ConversationItem {
  .assistant(AssistantItem(itemKey: key, blocks: blocks, streaming: streaming, done: !streaming))
}

@Suite("Conversation state")
struct ConversationStateTests {
  @Test func fullSyncLoadsItemsAndFields() throws {
    var state = ConversationState()
    let sync = try decode(
      StateSync.self,
      #"{"agentId":"s1","agentName":"Agent","streaming":true,"items":[{"kind":"user","text":"Hi","images":[]}],"model":{"id":"m","provider":"p"},"thinkingLevel":"low","availableThinkingLevels":["off","low"],"uiState":{"workingMessage":"Reading"}}"#
    )
    #expect(state.apply(sync) == .applied)
    #expect(state.loaded)
    #expect(state.items.count == 1)
    #expect(state.agentId == "s1")
    #expect(state.title == "Agent")
    #expect(state.streaming)
    #expect(state.model?.id == "m")
    #expect(state.workingMessage == "Reading")
  }

  @Test func draftSyncsAreIgnored() throws {
    var state = ConversationState()
    _ = state.apply(try decode(StateSync.self, #"{"draft":true,"items":[]}"#))
    #expect(!state.loaded)
  }

  @Test func patchSplicesWhenItFits() throws {
    var state = ConversationState()
    state.items = [user("1", "a"), user("2", "b")]
    state.agentId = "s1"
    let sync = try decode(
      StateSync.self,
      #"{"agentId":"s1","streaming":false,"itemsPatch":{"previousLength":2,"start":1,"deleteCount":1,"items":[{"kind":"user","itemKey":"2","text":"B","images":[]},{"kind":"user","itemKey":"3","text":"c","images":[]}]}}"#
    )
    #expect(state.apply(sync) == .applied)
    #expect(state.items.map(\.key) == ["1", "2", "3"])
    guard case .user(let item) = state.items[1] else { Issue.record("not user"); return }
    #expect(item.text == "B")
  }

  @Test func patchThatDoesNotFitAsksForAResync() throws {
    var state = ConversationState()
    state.items = [user("1", "a")]
    let sync = try decode(
      StateSync.self, #"{"itemsPatch":{"previousLength":5,"start":0,"deleteCount":0,"items":[]}}"#)
    #expect(state.apply(sync) == .resync)
    #expect(state.items.count == 1)
  }

  @Test func syncForAnotherAgentIsSkipped() throws {
    var state = ConversationState()
    state.agentId = "s1"
    state.items = [user("1", "a")]
    let sync = try decode(
      StateSync.self,
      #"{"agentId":"s2","streaming":true,"itemsPatch":{"previousLength":9,"start":0,"deleteCount":0,"items":[]}}"#)
    #expect(state.apply(sync) == .applied)
    #expect(!state.streaming)
  }

  @Test func appendBlockStartsAStreamingItemAndGrowsText() throws {
    let first = try decode(
      ConversationDelta.self,
      #"{"operations":[{"op":"appendBlock","contentIndex":0,"blockKey":"b0","blockType":"text","delta":"Hel"}]}"#)
    let second = try decode(
      ConversationDelta.self,
      #"{"operations":[{"op":"appendBlock","contentIndex":0,"blockKey":"b0","blockType":"text","delta":"lo"},{"op":"appendBlock","contentIndex":1,"blockKey":"b1","blockType":"thinking","delta":"hm"}]}"#
    )
    var state = ConversationState()
    state.items = [user("1", "hi")]
    #expect(state.apply(first) == .applied)
    #expect(state.apply(second) == .applied)
    #expect(state.items.count == 2)
    guard case .assistant(let item) = state.items[1] else { Issue.record("no assistant"); return }
    #expect(item.isStreaming)
    #expect(item.blocks == [.text(TextBlock(blockKey: "b0", text: "Hello")), .thinking(ThinkingBlock(blockKey: "b1", text: "hm"))])
  }

  @Test func replaceBlockAndReplaceItem() throws {
    let items = [assistant("a", [.text(TextBlock(blockKey: "t", text: "x"))], streaming: true)]
    let replaceBlock = try decode(
      DeltaOperation.self,
      #"{"op":"replaceBlock","contentIndex":0,"block":{"type":"tool","blockKey":"tool1","callId":"c1","name":"bash","output":"","isError":false,"running":true}}"#)
    let next = try #require(ConversationState.applyDelta(items, [replaceBlock]))
    guard case .assistant(let item) = next[0] else { Issue.record("no assistant"); return }
    #expect(item.blocks.count == 2)
    #expect(item.blocks[0].blockKey == "tool1")

    let replaceItem = try decode(
      DeltaOperation.self,
      #"{"op":"replaceItem","item":{"kind":"assistant","itemKey":"a","blocks":[],"streaming":false}}"#)
    let replaced = try #require(ConversationState.applyDelta(next, [replaceItem]))
    guard case .assistant(let after) = replaced[0] else { Issue.record("no assistant"); return }
    #expect(after.blocks.isEmpty)
    #expect(after.isStreaming)  // the streaming item stays streaming until a state sync
  }

  @Test func updateToolFindsAFinishedItem() throws {
    let tool = ToolBlock(blockKey: "k", callId: "c9", name: "bash", running: true)
    let items = [assistant("a", [.tool(tool)]), user("u", "next")]
    let update = try decode(
      DeltaOperation.self,
      #"{"op":"updateTool","callId":"c9","output":"done","details":{"questionId":"q"},"isError":true,"running":false}"#)
    let next = try #require(ConversationState.applyDelta(items, [update]))
    #expect(next.count == 2)
    guard case .assistant(let item) = next[0], case .tool(let updated) = item.blocks[0] else {
      Issue.record("no tool")
      return
    }
    #expect(updated.output == "done")
    #expect(updated.isError)
    #expect(!updated.running)
    #expect(updated.details?["questionId"]?.string == "q")
  }

  @Test func updateToolWithoutDetailsKeepsThem() throws {
    let tool = ToolBlock(callId: "c1", details: .object(["a": .number(1)]), running: true)
    let items = [assistant("a", [.tool(tool)], streaming: true)]
    let update = try decode(DeltaOperation.self, #"{"op":"updateTool","callId":"c1","running":true}"#)
    let next = try #require(ConversationState.applyDelta(items, [update]))
    guard case .assistant(let item) = next[0], case .tool(let updated) = item.blocks[0] else {
      Issue.record("no tool")
      return
    }
    #expect(updated.details?["a"]?.number == 1)
  }

  @Test func unknownOperationAsksForAResync() throws {
    var state = ConversationState()
    let delta = try decode(ConversationDelta.self, #"{"operations":[{"op":"somethingNew"}]}"#)
    #expect(state.apply(delta) == .resync)
  }

  @Test func agentOrderPutsUnreadThenWorkingFirst() {
    func agent(_ id: String, unread: Bool = false, streaming: Bool = false, at: String) -> AgentSummary {
      AgentSummary(
        path: "smith:\(id)", id: id, modified: at, lastUserMessageAt: at, lastMessageAt: at, streaming: streaming,
        unread: unread)
    }
    let sorted = AgentOrder.sorted([
      agent("old", at: "2026-01-01T00:00:00.000Z"),
      agent("work", streaming: true, at: "2025-01-01T00:00:00.000Z"),
      agent("new", at: "2026-02-01T00:00:00.000Z"),
      agent("done", unread: true, at: "2024-01-01T00:00:00.000Z"),
    ])
    #expect(sorted.map(\.id) == ["done", "work", "new", "old"])
  }
}
