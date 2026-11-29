import Foundation
import Testing

@testable import Smith

private func user(_ index: Int) -> ConversationItem {
  .user(UserItem(itemKey: "entry:\(index)", text: "message \(index)"))
}

private func texts(_ items: [ConversationItem]) -> [String] {
  items.compactMap { if case .user(let item) = $0 { item.text } else { nil } }
}

@Suite("History")
struct HistoryTests {
  /// A state with the window [offset, offset + count).
  private func state(offset: Int, count: Int) -> ConversationState {
    var state = ConversationState()
    var sync = StateSync()
    sync.agentId = "s1"
    sync.items = (offset..<(offset + count)).map(user)
    sync.historyOffset = offset
    sync.historyTotalCount = offset + count
    _ = state.apply(sync)
    return state
  }

  @Test func prependsAnOlderPage() {
    var state = state(offset: 100, count: 3)
    #expect(state.firstLoadedIndex == 100)
    #expect(!state.atStart)
    let added1 = state.prepend(offset: 50, items: (50..<100).map(user))
    #expect(added1)
    #expect(state.firstLoadedIndex == 50)
    #expect(texts(state.shown).first == "message 50")
    #expect(texts(state.shown).count == 53)
    let added2 = state.prepend(offset: 0, items: (0..<50).map(user))
    #expect(added2)
    #expect(state.atStart)
    #expect(texts(state.shown) == (0..<103).map { "message \($0)" })
  }

  @Test func leavesOutWhatItHasAndRefusesAGap() {
    var state = state(offset: 100, count: 3)
    // A page that overlaps the window: only the part before it goes in.
    let added3 = state.prepend(offset: 90, items: (90..<102).map(user))
    #expect(added3)
    #expect(state.firstLoadedIndex == 90)
    #expect(texts(state.shown).count == 13)
    // A page that ends before the first loaded item leaves a gap: no.
    let added4 = state.prepend(offset: 10, items: (10..<20).map(user))
    #expect(!added4)
    #expect(state.firstLoadedIndex == 90)
  }

  @Test func keepsTheItemsThatTheWindowLeaves() {
    var state = state(offset: 100, count: 3)
    _ = state.prepend(offset: 50, items: (50..<100).map(user))
    // The window moves on by two items (a long conversation grows).
    var sync = StateSync()
    sync.itemsPatch = ItemsPatch(previousLength: 3, start: 0, deleteCount: 3, items: [user(102), user(103), user(104)])
    sync.historyOffset = 102
    _ = state.apply(sync)
    #expect(texts(state.items) == ["message 102", "message 103", "message 104"])
    #expect(state.firstLoadedIndex == 50)
    #expect(texts(state.shown) == (50..<105).map { "message \($0)" })
  }

  @Test func dropsOlderItemsThatTheWindowHoldsAgain() {
    var state = state(offset: 100, count: 3)
    _ = state.prepend(offset: 50, items: (50..<100).map(user))
    // A new connection: the window starts earlier.
    var sync = StateSync()
    sync.agentId = "s1"
    sync.items = (95..<103).map(user)
    sync.historyOffset = 95
    _ = state.apply(sync)
    #expect(state.firstLoadedIndex == 50)
    #expect(texts(state.shown) == (50..<103).map { "message \($0)" })
  }

  @Test func anotherAgentStartsAgain() {
    var state = state(offset: 100, count: 3)
    _ = state.prepend(offset: 50, items: (50..<100).map(user))
    var sync = StateSync()
    sync.agentId = "s2"
    sync.items = [user(0)]
    sync.historyOffset = 0
    _ = state.apply(sync)
    #expect(state.older.isEmpty)
    #expect(state.atStart)
  }

  @Test func decodesAHistoryPage() throws {
    let json = #"""
      {"ok":true,"offset":10,"end":12,"limit":2,"totalCount":40,"hasMoreBefore":true,"items":[
        {"kind":"user","itemKey":"entry:10","text":"a"},{"kind":"user","itemKey":"entry:11","text":"b"}]}
      """#
    let page = try JSONDecoder().decode(AgentAPI.HistoryPage.self, from: Data(json.utf8))
    #expect(page.offset == 10)
    #expect(page.items.count == 2)
    #expect(page.hasMoreBefore == true)
  }
}

@Suite("Agent panel")
struct AgentPanelTests {
  static let json = #"""
    {"todo":{"items":[
      {"id":"1","text":"Read","status":"done"},
      {"id":"2","text":"Build","status":"active","note":"npm run build"},
      {"id":"3","text":"Test","status":"pending"},
      {"id":"4","text":"Publish","status":"blocked"},
      {"id":"5","text":"Odd","status":"later"}],"updatedAt":1},
     "jobs":[
      {"id":"j1","name":"Build","command":"npm run build","status":"running","startedAt":1795937623643},
      {"id":"j2","name":"Lint","command":"echo ok","status":"exited","exitCode":0,"startedAt":1795937625888,"endedAt":1795937625905},
      {"id":"j3","name":"Tests","command":"npm test","status":"exited","exitCode":1},
      {"broken":true}],
     "timers":[
      {"id":"46","kind":"timer","label":"Check the deploy","message":"Check the deploy","status":"pending","nextAt":4102444800000,"runs":0},
      {"id":"51","kind":"watch","label":"dist/done.txt until exists","status":"pending","nextAt":1,"every":"30s","runs":1}],
     "subagents":[
      {"id":"s56","title":"Review the docs","busy":true,"needsInput":false,"unread":false,"waiting":{"kind":"job"}},
      {"id":"s57","title":"Old","busy":false,"needsInput":false,"unread":true}],
     "profile":"full","instructions":{"cwd":"/x","files":[]}}
    """#

  @Test func decodesEachPart() throws {
    let state = try JSONDecoder().decode(AgentPanelState.self, from: Data(Self.json.utf8))
    #expect(state.todo.map(\.status) == [.done, .active, .pending, .blocked, .pending])
    #expect(state.todo[1].note == "npm run build")
    #expect(state.jobs.map(\.id) == ["j1", "j2", "j3"], "a broken job is left out")
    #expect(state.jobs[0].isRunning)
    #expect(state.jobs[1].stateText == "Done")
    #expect(state.jobs[2].stateText == "Failed with exit code 1")
    #expect(state.timers.map(\.kind) == [.timer, .watch])
    #expect(state.subagents.map(\.path) == ["smith:s56", "smith:s57"])
    #expect(state.subagents[0].waiting == nil, "a waiting object is not text")
  }

  @Test func summarizesWhatRuns() throws {
    let state = try JSONDecoder().decode(AgentPanelState.self, from: Data(Self.json.utf8))
    #expect(state.isBusy)
    #expect(state.activity == "1 job running, 1 subagent working")
    let quiet = AgentPanelState(timers: state.timers)
    #expect(!quiet.isBusy)
    #expect(quiet.activity == "2 timers and watches")
    #expect(AgentPanelState().activity == nil)
    #expect(AgentPanelState().isEmpty)
  }

  @Test func timerText() throws {
    let state = try JSONDecoder().decode(AgentPanelState.self, from: Data(Self.json.utf8))
    let now = Date(timeIntervalSince1970: 1_795_937_700)
    #expect(state.timers[0].timeText(now: now).hasPrefix("Fires in"))
    #expect(state.timers[1].timeText(now: now) == "Checks now")
  }

  @Test func aMissingPartIsEmpty() throws {
    let state = try JSONDecoder().decode(AgentPanelState.self, from: Data(#"{"jobs":"nope"}"#.utf8))
    #expect(state.isEmpty)
  }

  @Test func decodesTheEvent() {
    let event = ServerEvent.decode(Data(#"{"type":"agent_extensions","agentId":"s2","kind":"jobs"}"#.utf8))
    guard case .agentExtensions(let agentId) = event else {
      Issue.record("not an agent_extensions event")
      return
    }
    #expect(agentId == "s2")
  }
}
