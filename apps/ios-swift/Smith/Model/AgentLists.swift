import Foundation

nonisolated struct SubagentCount: Equatable, Sendable {
  var count = 0
  var working = 0
  var asks = false

  var label: String {
    [
      count == 1 ? "1 subagent" : "\(count) subagents",
      working > 0 ? "\(working) working" : nil,
      asks ? "one waits for your answer" : nil,
    ].compactMap { $0 }.joined(separator: ", ")
  }
}

nonisolated struct AgentRow: Identifiable, Equatable, Sendable {
  var machine: String
  var agent: AgentSummary
  var subagents: SubagentCount?
  var isPinned = false

  var id: AgentRef { AgentRef(machine, agent.path) }

  var status: AgentStatus {
    let own = AgentStatus(agent)
    guard let subagents, subagents.working > 0, own == .pending || own == .idle else { return own }
    return .working
  }
}

nonisolated struct AgentTree: Equatable, Sendable {
  struct Entry: Equatable, Sendable {
    var key: String
    var agent: AgentSummary
    var promptTime: Double
  }

  private(set) var entries: [Entry] = []
  private(set) var byKey: [String: AgentSummary] = [:]
  private(set) var parentByKey: [String: String] = [:]
  private(set) var subagentsByKey: [String: SubagentCount] = [:]

  init() {}

  init(_ agents: [AgentSummary]) {
    var keyById: [String: String] = [:]
    for agent in agents where byKey[agent.pinKey] == nil {
      byKey[agent.pinKey] = agent
      keyById[agent.id] = keyById[agent.id] ?? agent.pinKey
      entries.append(Entry(key: agent.pinKey, agent: agent, promptTime: agent.promptTime))
    }
    for entry in entries {
      guard let parent = entry.agent.parent.flatMap({ keyById[$0] }) else { continue }
      var above: String? = parent
      while let current = above, current != entry.key { above = parentByKey[current] }
      if above == nil { parentByKey[entry.key] = parent }
    }
    for entry in entries {
      let works = AgentStatus(entry.agent) == .working
      var above = parentByKey[entry.key]
      while let current = above {
        subagentsByKey[current, default: SubagentCount()].count += 1
        if works { subagentsByKey[current]?.working += 1 }
        if entry.agent.needsAnswer { subagentsByKey[current]?.asks = true }
        above = parentByKey[current]
      }
    }
  }

  func rowKey(_ key: String, pinned: Set<String>) -> String {
    var row = key
    while !pinned.contains(row), let parent = parentByKey[row] { row = parent }
    return row
  }

  func row(_ key: String, machine: String, isPinned: Bool = false) -> AgentRow? {
    byKey[key].map { AgentRow(machine: machine, agent: $0, subagents: subagentsByKey[key], isPinned: isPinned) }
  }
}

nonisolated struct AgentLists: Equatable, Sendable {
  struct Source: Sendable {
    var machine: String
    var tree: AgentTree
    var pinnedKeys: [String]
  }

  static let recentAge: Double = 7 * 24 * 60 * 60
  static let recentMinimum = 5
  static let olderStep = 20

  private(set) var pinned: [AgentRow] = []
  private(set) var recent: [AgentRow] = []
  private(set) var olderCount = 0

  init(_ sources: [Source], now: Date = .now, older: Int, pinOrder: [String]) {
    var others: [(row: AgentRow, time: Double, busy: Bool)] = []
    for source in sources {
      let pins = Set(source.pinnedKeys)
      pinned += source.pinnedKeys.compactMap { source.tree.row($0, machine: source.machine, isPinned: true) }
      var busyRows = Set<String>()
      for entry in source.tree.entries {
        let status = AgentStatus(entry.agent)
        if status != .idle && status != .done { busyRows.insert(source.tree.rowKey(entry.key, pinned: pins)) }
      }
      for entry in source.tree.entries where !pins.contains(entry.key) && source.tree.parentByKey[entry.key] == nil {
        guard let row = source.tree.row(entry.key, machine: source.machine) else { continue }
        others.append((row, entry.promptTime, busyRows.contains(entry.key) || entry.agent.isUnread))
      }
    }
    pinned = PinOrder.sorted(pinned, by: pinOrder)
    let sorted = others.enumerated().sorted {
      $0.element.time != $1.element.time ? $0.element.time > $1.element.time : $0.offset < $1.offset
    }.map(\.element)
    var idleLeft = older
    for (index, other) in sorted.enumerated() {
      let isRecent =
        other.busy || index < Self.recentMinimum || now.timeIntervalSince1970 - other.time < Self.recentAge
      if !isRecent {
        idleLeft -= 1
        if idleLeft < 0 { continue }
      }
      recent.append(other.row)
    }
    olderCount = sorted.count - recent.count
  }

  var isEmpty: Bool { pinned.isEmpty && recent.isEmpty }
}

nonisolated enum PinOrder {
  static func id(_ machine: String, _ key: String) -> String { machine + "\n" + key }

  private static func id(_ row: AgentRow) -> String { id(row.machine, row.agent.pinKey) }

  static func sorted(_ pinned: [AgentRow], by order: [String]) -> [AgentRow] {
    let places = Dictionary(order.enumerated().map { ($1, $0) }, uniquingKeysWith: { _, last in last })
    return pinned.enumerated().sorted {
      let left = places[id($0.element)] ?? -1
      let right = places[id($1.element)] ?? -1
      return left != right ? left < right : $0.offset < $1.offset
    }.map(\.element)
  }

  static func drop(_ row: AgentRow, at gap: Int, in pinned: [AgentRow], order: [String])
    -> (order: [String], before: String?)
  {
    let below = pinned.dropFirst(gap).filter { $0.id != row.id }
    let known = Set(order)
    var next = (pinned.map(id).filter { !known.contains($0) } + order).filter { $0 != id(row) }
    let at = below.first.flatMap { next.firstIndex(of: id($0)) } ?? next.count
    next.insert(id(row), at: at)
    return (next, below.first { $0.machine == row.machine }?.agent.pinKey)
  }

  static func moving(_ key: String, before: String?, in keys: [String]) -> [String] {
    var next = keys.filter { $0 != key }
    next.insert(key, at: before.flatMap { next.firstIndex(of: $0) } ?? next.count)
    return next
  }
}
