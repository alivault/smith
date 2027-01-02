import Foundation

nonisolated enum Format {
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
    if days < 35 { return "\(days / 7)w" }
    if days < 365 { return "\(days / 30)mo" }
    return "\(days / 365)y"
  }

  static func projectName(_ path: String) -> String {
    path.split(separator: "/").last.map(String.init) ?? path
  }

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

nonisolated enum AgentStatus: Sendable, Equatable {
  case waiting
  case working
  case pending
  case done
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
