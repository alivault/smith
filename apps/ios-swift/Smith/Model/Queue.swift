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
