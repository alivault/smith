import Foundation

@MainActor
enum SegmentWarmUp {
  private static var isDone = false

  static func takeKinds() -> [ChatSegment.Kind] {
    guard !isDone else { return [] }
    isDone = true
    return texts + [steps(live: true), steps(live: false), .working(message: nil, startedAt: nil), .entry(tool(running: false)), footer]
  }

  private static var texts: [ChatSegment.Kind] {
    [
      "## Title\n\nA **text** with `code` and [a link](https://example.com).", "- One\n- Two\n\n1. One\n2. Two",
      "```ts\nexport function one(): string {\n  return \"1\"\n}\n```", "| A | B |\n| --- | --- |\n| 1 | 2 |",
      "> Quote\n\n---",
    ].map { .text(blocks: MarkdownBlock.blocks($0), isError: false) }
  }

  private static var footer: ChatSegment.Kind { .footer(copyText: "1", model: "Model", endedAt: 1) }

  private static func steps(live: Bool) -> ChatSegment.Kind {
    .steps(
      StepsGroup(
        id: "warm-up", openKeys: [], steps: [tool(running: live), tool(running: live)], live: live, open: false, start: 0,
        end: live ? nil : 1000))
  }

  private static func tool(running: Bool) -> TurnEntry {
    TurnEntry(
      id: "warm-up-tool", itemKey: nil,
      block: .tool(
        ToolBlock(
          callId: "warm-up", name: "bash", args: .object(["command": .string("ls")]), output: "", isError: false,
          running: running)), streaming: running)
  }
}
