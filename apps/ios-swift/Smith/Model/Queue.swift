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

  /// The queue drawer's list: a Steer heading, the steers, a Follow-up
  /// heading, the follow-ups. The headings are rows too, so that a drag can
  /// put a message in the other lane.
  static func items(_ rows: [QueueRow]) -> [QueueItem] {
    QueueLane.allCases.flatMap { lane in
      let lanes = rows.filter { $0.lane == lane }
      // An empty lane has a drop target, so that a drag can reach it.
      return [QueueItem.header(lane, count: lanes.count)] + (lanes.isEmpty ? [.empty(lane)] : lanes.map(QueueItem.row))
    }
  }

  /// Move items of `items(rows)` as a List drag does: a message takes the
  /// lane of the heading above it (Steer when it lands above both).
  static func moveItems(_ rows: [QueueRow], from source: IndexSet, to destination: Int) -> [QueueRow] {
    var items = items(rows)
    // Only messages move (the placeholder of an empty lane can be dragged:
    // a List does not drop next to a row with `moveDisabled`).
    guard source.allSatisfy({ items.indices.contains($0) && items[$0].isRow }) else { return rows }
    items.move(fromOffsets: source, toOffset: destination)
    var lane = QueueLane.steer
    var result: [QueueRow] = []
    for item in items {
      switch item {
      case .header(let heading, _): lane = heading
      case .empty: break
      case .row(var row):
        row.lane = lane
        result.append(row)
      }
    }
    return ordered(result)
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

nonisolated enum QueueItem: Identifiable, Equatable, Sendable {
  case header(QueueLane, count: Int)
  case empty(QueueLane)
  case row(QueueRow)

  var isRow: Bool {
    if case .row = self { true } else { false }
  }

  var id: String {
    switch self {
    case .header(let lane, _): "lane-\(lane.rawValue)"
    case .empty(let lane): "empty-\(lane.rawValue)"
    case .row(let row): row.id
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

  /// The sender (and a state, but not for a message) and the summary, as
  /// the web's queue rows show them (`QueueRowSummary`):
  /// "[Message from agent s12] Fix it" → ("Agent s12", "Fix it");
  /// "[Job failed] npm test exited with code 1 after 4s." →
  /// ("Job · failed", "npm test · exit 1 · 4s").
  var heading: (sender: String, summary: String) {
    let line = title
    if let match = line.firstMatch(of: #/^\[Message from agent (\S+)(?: on the hub)?\] ?(.*)$/#) {
      return ("Agent \(match.1)", String(match.2))
    }
    if let match = line.firstMatch(of: #/^\[(Subagent|Agent) (\S(?:.*\S)?): (done|done, stopped|question)\] ?(.*)$/#) {
      let state = match.3 == "done, stopped" ? "stopped" : String(match.3)
      return ("\(match.1) \(match.2) · \(state)", String(match.4))
    }
    if let match = line.firstMatch(of: #/^Agent (s\d+)(?: \((.*)\))? may hang: (.*)$/#) {
      let detail = [match.2.map(String.init), String(match.3)].compactMap { $0 }.joined(separator: " · ")
      return ("Subagent \(match.1) · may hang", detail)
    }
    if let match = line.firstMatch(
      of: #/^\[Job (finished|failed)\] (.+) exited with code (\S+) after (.+?)(?:, while the Smith server restarted)?\.$/#)
    {
      return ("Job · \(match.1)", "\(match.2) · exit \(match.3) · \(match.4)")
    }
    if let match = line.firstMatch(of: #/^\[Job ([^\]]+)\] ?(.*)$/#) {
      return ("Job · \(match.1)", String(match.2))
    }
    if let match = line.firstMatch(of: #/^\[Watch timed out\] (.*): the condition did not come true\.$/#) {
      return ("Watch · timed out", String(match.1))
    }
    if let match = line.firstMatch(of: #/^\[Watch\] ?(.*)$/#) {
      return ("Watch · fired", String(match.1))
    }
    if let match = line.firstMatch(of: #/^\[Timer(?:, run (\d+))?\] ?(.*)$/#) {
      return ("Timer · \(match.1.map { "run \($0)" } ?? "fired")", String(match.2))
    }
    return (kind.rawValue.capitalized, line)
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
