import Foundation

nonisolated struct NoticeText: Equatable, Sendable {
  static let maxCharacters = 120

  var title: String
  var body: String

  static func done(_ event: AgentDone) -> NoticeText {
    let body =
      event.reason == "manual_compaction"
      ? "Context compacted" : event.outcome == "error" ? "Stopped with an error" : preview(event.text ?? "")
    return NoticeText(title: title(event.title), body: body.isEmpty ? "Done" : body)
  }

  static func question(_ agent: AgentSummary) -> NoticeText {
    let body = preview(agent.question ?? "")
    return NoticeText(title: title(agent.title), body: body.isEmpty ? "Needs you" : body)
  }

  private static func title(_ agent: String?) -> String {
    let title = agent?.trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
    return title.isEmpty ? "New agent" : title
  }

  static func preview(_ markdown: String) -> String {
    let words = plainWords(markdown)
    guard words.utf16.count > maxCharacters else { return words }
    let start = String(decoding: words.utf16.prefix(maxCharacters), as: UTF16.self)
    let end = start.lastIndex(of: " ").flatMap { $0 > start.startIndex ? $0 : nil } ?? start.endIndex
    return start[..<end] + "…"
  }

  static func plainWords(_ markdown: String) -> String {
    let rules = [
      (#"```[\s\S]*?(```|\z)"#, " "),
      (#"!?\[([^\]]+)\](\([^)]*\)?)?"#, "$1"),
      (#"(?m)^\s*(#+|[-*>]|\d+\.)\s+"#, ""),
      (#"\*+|~~|`+"#, ""),
      (#"(^|[^A-Za-z0-9_])_+(?=\S)|_+(?=[^A-Za-z0-9_]|\z)"#, "$1"),
      (#"\s+"#, " "),
    ]
    return rules.reduce(markdown) { text, rule in
      text.replacingOccurrences(of: rule.0, with: rule.1, options: .regularExpression)
    }.trimmingCharacters(in: .whitespacesAndNewlines)
  }
}
