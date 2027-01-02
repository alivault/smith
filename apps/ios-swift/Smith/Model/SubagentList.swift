import Foundation

nonisolated struct SubagentList {
  struct Row: Identifiable {
    var subagent: Subagent
    var status: AgentStatus
    var id: String { subagent.id }
    var finished: Bool { status == .done || status == .idle }
  }

  static let finishedAtFirst = 20

  var rows: [Row]

  init(_ subagents: [Subagent], agents: [AgentSummary]) {
    let busyParents = Self.parentsOfWork(agents)
    rows = subagents.map { Row(subagent: $0, status: Self.status($0, working: busyParents.contains($0.id))) }
  }

  private static func status(_ subagent: Subagent, working: Bool) -> AgentStatus {
    if subagent.needsInput { return .waiting }
    if subagent.busy { return .working }
    if subagent.waiting != nil { return working ? .working : .pending }
    if subagent.unread { return .done }
    return working ? .working : .idle
  }

  static func parentsOfWork(_ agents: [AgentSummary]) -> Set<String> {
    let parents = Dictionary(
      agents.compactMap { agent in agent.parent.map { (agent.id, $0) } }, uniquingKeysWith: { first, _ in first })
    var result = Set<String>()
    for agent in agents where agent.isStreaming && !agent.needsAnswer {
      var next = parents[agent.id]
      while let id = next, result.insert(id).inserted { next = parents[id] }
    }
    return result
  }

  func count(_ status: AgentStatus) -> Int { rows.count { $0.status == status } }

  var active: Bool { rows.contains { $0.subagent.busy || $0.subagent.needsInput || $0.subagent.waiting != nil } }

  var total: String { rows.count == 1 ? "1 subagent" : "\(rows.count) subagents" }

  var working: Int { count(.waiting) > 0 ? 0 : count(.working) }

  var title: String {
    working == 0 ? total : working == 1 ? "1 subagent working" : "\(working) subagents working"
  }

  var summary: String {
    [
      (count(.waiting), "waiting for you"), (count(.working), "working"), (count(.pending), "waiting"),
      (count(.done), "done"),
    ]
    .filter { $0.0 > 0 }.map { "\($0.0) \($0.1)" }.joined(separator: ", ")
  }

  var liveStatus: AgentStatus? {
    [AgentStatus.waiting, .working, .pending, .done].first { count($0) > 0 }
  }

  func shown(older: Bool) -> (rows: [Row], older: Int) {
    let finished = rows.filter(\.finished).sorted {
      ($0.subagent.lastMessageAt ?? 0) > ($1.subagent.lastMessageAt ?? 0)
    }
    let hidden = older ? 0 : max(0, finished.count - Self.finishedAtFirst)
    return (rows.filter { !$0.finished } + finished.dropLast(hidden), hidden)
  }
}

nonisolated enum AgentWaiting {
  static func label(_ waiting: String) -> String {
    waiting == "subagents" ? "Waiting for subagents" : "Waiting on \(waiting)"
  }

  static func text(_ waiting: String) -> String {
    if let name = waiting.wholeMatch(of: #/a (?:job|timer|watch) \((.+)\)/#)?.1, !name.contains(") and ") {
      return "Waiting on \(name)"
    }
    return withoutNames(label(waiting))
  }

  private static func withoutNames(_ label: String) -> String {
    var depth = 0
    var text = ""
    for character in label {
      if character == "(" { depth += 1 } else if character == ")" { depth -= 1 } else if depth == 0 { text.append(character) }
    }
    guard depth == 0 else { return label }
    return text.replacingOccurrences(of: " {2,}", with: " ", options: .regularExpression)
      .trimmingCharacters(in: .whitespaces)
  }

  static func isSubagents(_ waiting: String) -> Bool {
    waiting.prefixMatch(of: #/(?:a|\d+) (?:job|timer|watch)/#) == nil
  }
}
