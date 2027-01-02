import Foundation

nonisolated struct InboxItem: Identifiable, Equatable, Sendable {
  enum Group: Sendable { case waiting, done }

  var machine: String
  var agent: AgentSummary
  var group: Group
  var time: Date?

  var id: AgentRef { AgentRef(machine, agent.path) }

  var text: String {
    let text = (group == .waiting ? agent.question : agent.lastMessagePreview) ?? ""
    return NoticeText.plainWords(text)
  }

  init?(machine: String, agent: AgentSummary) {
    switch AgentStatus(agent) {
    case .waiting: group = .waiting
    case .done where agent.parent == nil: group = .done
    default: return nil
    }
    self.machine = machine
    self.agent = agent
    time = agent.activity
  }

  static func precedes(_ left: InboxItem, _ right: InboxItem) -> Bool {
    if left.group != right.group { return left.group == .waiting }
    let (leftTime, rightTime) = (left.time ?? .distantPast, right.time ?? .distantPast)
    if leftTime != rightTime { return leftTime > rightTime }
    return (left.machine, left.agent.pinKey) < (right.machine, right.agent.pinKey)
  }

  static func label(_ count: Int) -> String {
    count == 0 ? "Inbox" : "Inbox, \(count) \(count == 1 ? "agent needs" : "agents need") you"
  }
}
