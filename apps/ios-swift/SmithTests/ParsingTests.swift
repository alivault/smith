import Foundation
import Testing

@testable import Smith

@Suite("SSE parsing")
struct SSEParsingTests {
  @Test func parsesEventsWithIdsCommentsAndMultilineData() {
    let text = ": keepalive\n\nid: 7\ndata: {\"a\":1}\n\ndata: line one\ndata: line two\n\n"
    let events = SSEParser.parse(text)
    #expect(events == [SSEEvent(id: "7", data: "{\"a\":1}"), SSEEvent(id: nil, data: "line one\nline two")])
  }

  @Test func handlesCRLFAndNoSpaceAfterColon() {
    let events = SSEParser.parse("data:{\"x\":true}\r\n\r\n")
    #expect(events == [SSEEvent(id: nil, data: "{\"x\":true}")])
  }

  @Test func keepsAnIncompleteEventForLater() {
    var parser = SSEParser()
    #expect(parser.feed(line: "id: 3") == nil)
    #expect(parser.feed(line: "data: part") == nil)
    #expect(parser.feed(line: "") == SSEEvent(id: "3", data: "part"))
    #expect(parser.lastEventId == "3")
  }

  @Test func decodesServerEvents() throws {
    let agents = ServerEvent.decode(
      Data(#"{"type":"agents","projects":["/p"],"projectStates":[{"path":"/p","totalCount":2,"revision":"r1"}]}"#.utf8))
    guard case .agents(let event) = agents else { Issue.record("not agents"); return }
    #expect(event.projectStates?.first?.revision == "r1")

    let unknown = ServerEvent.decode(Data(#"{"type":"git_changed","cwd":"/p"}"#.utf8))
    guard case .other(let type) = unknown else { Issue.record("not other"); return }
    #expect(type == "git_changed")

    #expect(ServerEvent.decode(Data("not json".utf8)) == nil)
  }

  @Test func decodesAStateSyncWithItems() throws {
    let json = #"""
      {"type":"state_sync","agentId":"s18","agentName":"Test","streaming":false,
       "items":[
        {"kind":"user","itemKey":"entry:1","text":"Hi","images":[]},
        {"kind":"assistant","itemKey":"entry:2","blocks":[
          {"type":"thinking","blockKey":"k0","text":"Hmm"},
          {"type":"tool","blockKey":"k1","callId":"c1","name":"bash","args":{"command":"ls"},"output":"a\nb","isError":false,"running":false},
          {"type":"text","blockKey":"k2","text":"Done"},
          {"type":"future","blockKey":"k3"}
        ],"streaming":false,"done":true},
        {"kind":"notice","itemKey":"entry:3"}
       ],
       "pendingUserMessages":[{"pendingId":"p1","text":"next","streamingBehavior":"followUp"}],
       "availableThinkingLevels":["off","high"],"uiState":{"statuses":{}}}
      """#
    guard case .stateSync(let sync) = ServerEvent.decode(Data(json.utf8)) else {
      Issue.record("not a state sync")
      return
    }
    #expect(sync.items?.count == 3)
    guard case .assistant(let item) = sync.items?[1] else { Issue.record("no assistant"); return }
    #expect(item.blocks.count == 4)
    guard case .tool(let tool) = item.blocks[1] else { Issue.record("no tool"); return }
    #expect(tool.args?["command"]?.string == "ls")
    #expect(Format.toolSummary(tool) == "ls")
    #expect(item.blocks[3].blockKey == "k3")
    #expect(sync.pendingUserMessages?.first?.pendingId == "p1")
  }

  @Test func normalizesServerAddresses() {
    #expect(SmithClient.normalize("127.0.0.1:3141/")?.absoluteString == "http://127.0.0.1:3141")
    #expect(SmithClient.normalize("mac.tail.ts.net")?.absoluteString == "https://mac.tail.ts.net")
    #expect(SmithClient.normalize("  ") == nil)
    let client = SmithClient(base: URL(string: "http://h:1")!)
    #expect(
      client.url("/api/x", [("project", "/a b+c"), ("agent", "smith:s1")]).absoluteString
        == "http://h:1/api/x?project=/a%20b%2Bc&agent=smith:s1")
  }
}

@Suite("Markdown")
struct MarkdownTests {
  @Test func splitsBlocks() {
    let blocks = MarkdownBlock.parse(
      "# Title\n\nSome **bold** text.\n\n- one\n  - two\n1. first\n\n```ts\nlet x = 1\n```\n\n| A | B |\n| --- | --- |\n| 1 | 2 |\n\n> quote\n\n---")
    #expect(
      blocks == [
        .heading(level: 1, text: "Title"),
        .paragraph("Some **bold** text."),
        .listItem(ordered: false, marker: "•", depth: 0, text: "one"),
        .listItem(ordered: false, marker: "•", depth: 1, text: "two"),
        .listItem(ordered: true, marker: "1.", depth: 0, text: "first"),
        .code(language: "ts", code: "let x = 1"),
        .table(header: ["A", "B"], rows: [["1", "2"]]),
        .quote("quote"),
        .rule,
      ])
  }

  @Test func keepsAStreamingCodeBlockOpen() {
    #expect(MarkdownBlock.parse("```swift\nlet a") == [.code(language: "swift", code: "let a")])
  }
}

@Suite("Questions")
struct QuestionTests {
  @Test func readsAWaitingChoice() {
    let block = ToolBlock(
      callId: "c1", name: "ask_user",
      args: .object([
        "question": .string("Which?"), "kind": .string("choice"),
        "options": .array([.object(["label": .string("A"), "description": .string("first")]), .string("B")]),
        "allow_other": .bool(true),
      ]),
      details: .object(["questionId": .string("q1"), "status": .string("waiting")]), running: true)
    let question = Question(block)
    #expect(question.id == "q1")
    #expect(question.kind == .choice)
    #expect(question.options == [.init(label: "A", description: "first"), .init(label: "B")])
    #expect(question.allowOther)
    #expect(question.status == .waiting)
  }

  @Test func readsAnAnsweredForm() {
    let block = ToolBlock(
      callId: "c2", name: "ask_user",
      args: .string(#"{"question":"Setup","fields":[{"name":"port","type":"number","required":true}]}"#),
      output: "The user answered: port=1", running: false)
    let question = Question(block)
    #expect(question.kind == .form)
    #expect(question.fields.first?.required == true)
    #expect(question.status == .answered(text: "port=1", viaChat: false))
  }
}
