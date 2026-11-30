import Foundation

nonisolated enum Format {
  /// "now", "5m", "3h", "2d", or a short date, like the web sidebar.
  static func relative(_ date: Date?, now: Date = .now) -> String {
    guard let date else { return "" }
    let seconds = max(0, Int(now.timeIntervalSince(date).rounded()))
    if seconds < 60 { return "now" }
    let minutes = Int((Double(seconds) / 60).rounded())
    if minutes < 60 { return "\(minutes)m" }
    let hours = Int((Double(minutes) / 60).rounded())
    if hours < 24 { return "\(hours)h" }
    let days = Int((Double(hours) / 24).rounded())
    if days < 7 { return "\(days)d" }
    return date.formatted(.dateTime.month(.abbreviated).day())
  }

  /// The last path segment of a project.
  static func projectName(_ path: String) -> String {
    path.split(separator: "/").last.map(String.init) ?? path
  }

  /// A path with the home folder as `~`.
  static func shortPath(_ path: String) -> String {
    var value = path
    for pattern in ["^/private/var/folders/[^/]+/[^/]+/T/", "^/Users/[^/]+", "^/home/[^/]+"] {
      if let range = value.range(of: pattern, options: .regularExpression) {
        value.replaceSubrange(range, with: pattern.contains("folders") ? "$TMPDIR/" : "~")
        break
      }
    }
    return value
  }

  /// Markdown as plain text, for one-line previews.
  static func plainText(_ markdown: String) -> String {
    var value = markdown
    let rules: [(String, String)] = [
      ("```[\\s\\S]*?(```|$)", " "),
      ("`([^`]*)`", "$1"),
      ("!?\\[([^\\]]*)\\]\\([^)]*\\)", "$1"),
      ("(^|\\s)#{1,6}\\s+", "$1"),
      ("(\\*\\*|__|~~)(.*?)\\1", "$2"),
      ("(^|\\s)[-*+]\\s+", "$1"),
      ("\\|", " "),
      ("\\s+", " "),
    ]
    for (pattern, template) in rules {
      value = value.replacingOccurrences(of: pattern, with: template, options: .regularExpression)
    }
    return value.trimmingCharacters(in: .whitespaces)
  }
}

/// The agent states that the list shows, like the web sidebar
/// (`apps/smith/src/features/smith/agent-status-filter.ts`).
nonisolated enum AgentStatus: Sendable, Equatable {
  case waiting  // asks you something
  case working
  case pending  // waits for a job or a timer
  case done  // finished, and you did not look yet
  case idle

  init(_ agent: AgentSummary) {
    if agent.needsAnswer {
      self = .waiting
    } else if agent.isStreaming {
      self = .working
    } else if agent.waiting != nil {
      self = .pending
    } else if agent.isUnread {
      self = .done
    } else {
      self = .idle
    }
  }
}

nonisolated enum AgentOrder {
  private static func time(_ value: String?) -> Double {
    SmithDate.parse(value)?.timeIntervalSince1970 ?? 0
  }

  private static func group(_ agent: AgentSummary) -> Int {
    if agent.isUnread && !agent.isStreaming { return 0 }
    if agent.isStreaming { return 1 }
    return 2
  }

  /// Finished turns that you did not see first (newest first), then working
  /// agents, then the rest by your last message, so rows do not move while
  /// agents work (`apps/smith/src/features/smith/agent-order.ts`).
  static func precedes(_ left: AgentSummary, _ right: AgentSummary) -> Bool {
    let byGroup = group(left) - group(right)
    if byGroup != 0 { return byGroup < 0 }
    if group(left) == 0 {
      let l = time(left.lastMessageAt ?? left.modified)
      let r = time(right.lastMessageAt ?? right.modified)
      if l != r { return l > r }
    }
    let l = time(left.lastUserMessageAt ?? left.modified ?? left.lastMessageAt)
    let r = time(right.lastUserMessageAt ?? right.modified ?? right.lastMessageAt)
    if l != r { return l > r }
    return time(left.modified) > time(right.modified)
  }

  static func sorted(_ agents: [AgentSummary]) -> [AgentSummary] {
    agents.sorted(by: precedes)
  }
}
