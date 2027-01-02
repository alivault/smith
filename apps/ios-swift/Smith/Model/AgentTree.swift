import Foundation

nonisolated struct AgentTreeRow: Identifiable, Equatable, Sendable {
  var agent: AgentSummary
  var depth: Int
  var descendantCount: Int
  var expanded: Bool
  var orphan: Bool
  var hiddenStatus: AgentStatus?
  var parentTitle: String?

  var id: String { agent.id }
  var hasChildren: Bool { descendantCount > 0 }
}

nonisolated enum AgentTree {
  static let maxDepth = 4

  static func children(of agents: [AgentSummary]) -> [String: [AgentSummary]] {
    let ids = Set(agents.map(\.id))
    var children: [String: [AgentSummary]] = [:]
    for agent in AgentOrder.sorted(agents) {
      guard let parent = agent.parent, parent != agent.id, ids.contains(parent) else { continue }
      children[parent, default: []].append(agent)
    }
    return children
  }

  static func descendants(of id: String, children: [String: [AgentSummary]]) -> [AgentSummary] {
    var result: [AgentSummary] = []
    var seen: Set<String> = [id]
    var stack = children[id] ?? []
    while let agent = stack.popLast() {
      guard seen.insert(agent.id).inserted else { continue }
      result.append(agent)
      stack.append(contentsOf: children[agent.id] ?? [])
    }
    return result
  }

  static func defaultExpanded(_ id: String, children: [String: [AgentSummary]]) -> Bool {
    descendants(of: id, children: children).contains {
      let status = AgentStatus($0)
      return status == .working || status == .waiting
    }
  }

  static func rows(
    roots: [AgentSummary], members: [AgentSummary], all: [AgentSummary], drawUnreached: Bool = true,
    isExpanded: (AgentSummary, Bool) -> Bool
  ) -> [AgentTreeRow] {
    let children = children(of: members)
    let allIds = Set(all.map(\.id))
    var rows: [AgentTreeRow] = []
    var drawn = Set<String>()
    var covered = Set<String>()

    func visit(_ agent: AgentSummary, depth: Int) {
      guard drawn.insert(agent.id).inserted else { return }
      let subtree = descendants(of: agent.id, children: children)
      covered.insert(agent.id)
      covered.formUnion(subtree.map(\.id))
      let expanded = subtree.isEmpty ? false : isExpanded(agent, defaultExpanded(agent.id, children: children))
      var hidden: AgentStatus?
      if !expanded {
        let states = subtree.map(AgentStatus.init)
        hidden = states.contains(.waiting) ? .waiting : states.contains(.working) ? .working : nil
      }
      let orphan = depth == 0 && agent.parent.map { $0 != agent.id && !allIds.contains($0) } == true
      rows.append(
        AgentTreeRow(
          agent: agent, depth: min(depth, maxDepth), descendantCount: subtree.count, expanded: expanded,
          orphan: orphan, hiddenStatus: hidden))
      if expanded {
        for child in children[agent.id] ?? [] { visit(child, depth: depth + 1) }
      }
    }
    for root in roots { visit(root, depth: 0) }
    if drawUnreached {
      for agent in AgentOrder.sorted(members) where !covered.contains(agent.id) { visit(agent, depth: 0) }
    }
    return rows
  }

  static func roots(of members: [AgentSummary]) -> [AgentSummary] {
    let ids = Set(members.map(\.id))
    return AgentOrder.sorted(members).filter { agent in
      guard let parent = agent.parent, parent != agent.id else { return true }
      return !ids.contains(parent)
    }
  }
}
