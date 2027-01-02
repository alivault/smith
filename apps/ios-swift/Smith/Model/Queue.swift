import Foundation

nonisolated enum QueueLane: String, Sendable, Equatable, CaseIterable {
  case steer, followUp

  var title: String { self == .steer ? "Steer" : "Follow-up" }
  var symbol: Icon { self == .steer ? .steer : .followUp }
}

nonisolated struct QueueRow: Sendable, Equatable, Identifiable {
  var pendingId: String
  var text: String
  var images: [PendingImage]
  var lane: QueueLane
  var notice: AgentNotice?

  var id: String { Queue.identity(pendingId) }
  var held: Bool { pendingId.hasPrefix("held:") }
}

nonisolated enum Queue {
  static func identity(_ pendingId: String) -> String {
    pendingId.replacingOccurrences(of: "^(pending|held):", with: "", options: .regularExpression)
  }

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

  static func items(_ rows: [QueueRow]) -> [QueueItem] {
    QueueLane.allCases.flatMap { lane in
      let lanes = rows.filter { $0.lane == lane }
      return [QueueItem.header(lane, count: lanes.count)] + (lanes.isEmpty ? [.empty(lane)] : lanes.map(QueueItem.row))
    }
  }

  static func moveItems(_ rows: [QueueRow], from source: IndexSet, to destination: Int) -> [QueueRow] {
    var items = items(rows)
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
    let insertAt = next.firstIndex { $0.lane == .followUp } ?? next.count
    next.insert(row, at: insertAt)
    return ordered(next)
  }

  static func edit(_ rows: [QueueRow], id: String, text: String) -> [QueueRow] {
    rows.map { $0.id == id ? QueueRow(pendingId: $0.pendingId, text: text, images: $0.images, lane: $0.lane) : $0 }
  }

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

nonisolated struct AgentNotice: Sendable, Equatable, Hashable {
  enum Kind: String, Sendable { case agent, job, watch, timer }

  var kind: Kind
  var title: String

  var symbol: Icon {
    switch kind {
    case .agent: .subagent
    case .job: .job
    case .watch: .watch
    case .timer: .timer
    }
  }

  var heading: (sender: String, summary: String) {
    let line = title
    if let match = line.firstMatch(
      of: #/^\[Message from agent ([^\s,\]]+)(?: on the hub)?(, a notice: no reply expected)?\] ?(.*)$/#)
    {
      return ("Agent \(match.1)\(match.2 == nil ? "" : " · notice")", String(match.3))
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
      || first.firstMatch(of: #/^\[Message from agent [^\s,\]]+( on the hub)?(, a notice: no reply expected)?\] /#) != nil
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
