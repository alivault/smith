import Foundation

/// The queue of an agent: prompts that wait while it works. A steer goes in
/// at the next tool boundary; a follow-up waits for the turn to end. After a
/// Stop, the server holds the queue (`held:` IDs) until you resume it.
/// The rules follow the web (`apps/smith/src/features/smith/pending-queue.ts`)
/// and the server (`requeue`, `holdQueue` in `server/src/core/agents.ts`).
nonisolated enum QueueLane: String, Sendable, Equatable, CaseIterable {
  case steer, followUp

  var title: String { self == .steer ? "Steer" : "Follow-up" }
  var symbol: String { self == .steer ? "arrow.turn.down.right" : "text.append" }
}

nonisolated struct QueueRow: Sendable, Equatable, Identifiable {
  var pendingId: String
  var text: String
  var images: [PendingImage]
  var lane: QueueLane
  /// A notice from another agent, a job, a watch, or a timer: not editable.
  var notice: AgentNotice?

  /// The ID without its `pending:` or `held:` prefix: it stays the same when
  /// the queue is held or resumed.
  var id: String { Queue.identity(pendingId) }
  var held: Bool { pendingId.hasPrefix("held:") }
}

nonisolated enum Queue {
  static func identity(_ pendingId: String) -> String {
    pendingId.replacingOccurrences(of: "^(pending|held):", with: "", options: .regularExpression)
  }

  /// The rows in delivery order: steers first, each lane in its order.
  static func rows(_ messages: [PendingUserMessage]) -> [QueueRow] {
    let rows = messages.compactMap { message -> QueueRow? in
      guard let pendingId = message.pendingId else { return nil }
      let text = message.text ?? ""
      return QueueRow(
        pendingId: pendingId, text: text, images: message.images ?? [],
        lane: message.streamingBehavior == "steer" ? .steer : .followUp, notice: AgentNotice.parse(text))
    }
    return ordered(rows)
  }

  static func ordered(_ rows: [QueueRow]) -> [QueueRow] {
    rows.filter { $0.lane == .steer } + rows.filter { $0.lane == .followUp }
  }

  static func isPaused(_ rows: [QueueRow]) -> Bool { rows.contains(where: \.held) }

  /// Move rows as a List drag does (`onMove` offsets of the whole list).
  /// A row below a follow-up becomes a follow-up, a row above a steer
  /// becomes a steer; at the boundary it keeps its lane.
  static func move(_ rows: [QueueRow], from source: IndexSet, to destination: Int) -> [QueueRow] {
    var next = rows
    next.move(fromOffsets: source, toOffset: destination)
    let moved = Set(source.map { rows[$0].id })
    for index in next.indices where moved.contains(next[index].id) {
      let above = next[..<index].last { !moved.contains($0.id) }?.lane
      let below = next[(index + 1)...].first { !moved.contains($0.id) }?.lane
      if above == .followUp {
        next[index].lane = .followUp
      } else if below == .steer {
        next[index].lane = .steer
      }
    }
    return ordered(next)
  }

  static func setLane(_ rows: [QueueRow], id: String, lane: QueueLane) -> [QueueRow] {
    guard let index = rows.firstIndex(where: { $0.id == id }), rows[index].lane != lane else { return rows }
    var next = rows
    var row = next.remove(at: index)
    row.lane = lane
    // A steer goes to the end of the steers; a follow-up to the front of the follow-ups.
    let insertAt = next.firstIndex { $0.lane == .followUp } ?? next.count
    next.insert(row, at: insertAt)
    return ordered(next)
  }

  static func edit(_ rows: [QueueRow], id: String, text: String) -> [QueueRow] {
    rows.map { $0.id == id ? QueueRow(pendingId: $0.pendingId, text: text, images: $0.images, lane: $0.lane) : $0 }
  }

  /// The body of `/api/pending-messages/reorder` for the rows.
  static func reorderBody(_ rows: [QueueRow], edited: Set<String> = []) -> [JSONValue] {
    rows.map { row in
      var entry: [String: JSONValue] = [
        "pendingId": .string(row.pendingId), "streamingBehavior": .string(row.lane.rawValue),
      ]
      if edited.contains(row.id) { entry["text"] = .string(row.text) }
      return .object(entry)
    }
  }
}

/// A notice that the server puts in as a user message: a report or message
/// of another agent, or a job, watch, or timer notice. The formats come from
/// `apps/smith/src/lib/smith/agent-notice.ts`; this app only needs the kind
/// and the first line.
nonisolated struct AgentNotice: Sendable, Equatable, Hashable {
  enum Kind: String, Sendable { case agent, job, watch, timer }

  var kind: Kind
  var title: String

  var symbol: String {
    switch kind {
    case .agent: "person.2"
    case .job: "terminal"
    case .watch: "eye"
    case .timer: "alarm"
    }
  }

  static func parse(_ text: String) -> AgentNotice? {
    guard text.hasPrefix("[") || text.hasPrefix("Agent ") else { return nil }
    let first = String(text.split(separator: "\n", maxSplits: 1, omittingEmptySubsequences: false).first ?? "")
    func title(_ value: String) -> String {
      value.trimmingCharacters(in: CharacterSet(charactersIn: "[] ")).isEmpty ? first : value
    }
    if first.firstMatch(of: #/^\[(Subagent|Agent) \S(?:.*\S)?: (done|done, stopped|question)\]/#) != nil
      || first.firstMatch(of: #/^\[Message from agent \S+( on the hub)?\] /#) != nil
      || first.firstMatch(of: #/^Agent s\d+(?: \(.*\))? may hang: /#) != nil
    {
      return AgentNotice(kind: .agent, title: first)
    }
    if first.firstMatch(of: #/^\[Job (finished|failed|lost|waits for input|input not taken|changed)\] /#) != nil {
      return AgentNotice(kind: .job, title: first)
    }
    if first.firstMatch(of: #/^\[Watch( timed out)?\]/#) != nil || text.contains("\n(watch ") && first.hasPrefix("[") {
      return AgentNotice(kind: .watch, title: title(first))
    }
    if first.firstMatch(of: #/^\[Timer(?:, run \d+)?\] /#) != nil {
      return AgentNotice(kind: .timer, title: first)
    }
    return nil
  }
}
