import Foundation

/// A machine of the hub (`GET /api/machines`): the hub's own runtime
/// (`local`) or a remote machine over SSH. The shape of `MachineInfo` in
/// `apps/smith/src/features/smith/machine-store.ts`.
nonisolated struct MachineInfo: Decodable, Sendable, Identifiable, Equatable {
  enum State: String, Sendable {
    case connecting, online, offline, attention, disabled
  }

  nonisolated struct Problem: Decodable, Sendable, Equatable {
    var kind: String?
    var message: String
  }

  nonisolated struct Summary: Decodable, Sendable, Equatable {
    var hostname: String?
    var version: String?
  }

  var id: String
  var label: String
  var target: String?
  var enabled: Bool
  var stateName: String
  var version: String?
  var problem: Problem?
  var summary: Summary?

  var state: State { State(rawValue: stateName) ?? .offline }
  var isLocal: Bool { id == SmithClient.localMachine }
  /// The machine answers requests (the local one always does).
  var reachable: Bool { isLocal || (enabled && state == .online) }

  /// Its name in the list: the label, or the host name.
  var name: String {
    let label = label.trimmingCharacters(in: .whitespaces)
    if !label.isEmpty { return label }
    return summary?.hostname ?? (isLocal ? "This Mac" : id)
  }

  /// The state in words, for the heading and VoiceOver.
  var stateText: String {
    if !enabled { return "Turned off" }
    switch state {
    case .online: return "Online"
    case .connecting: return "Connecting"
    case .offline: return "Offline"
    case .attention: return "Needs attention"
    case .disabled: return "Turned off"
    }
  }

  var shownVersion: String? { version ?? summary?.version }

  enum CodingKeys: String, CodingKey {
    case id, label, target, enabled, state, version, problem, summary
  }

  init(
    id: String, label: String, target: String? = nil, enabled: Bool = true, state: String = "online",
    version: String? = nil, problem: Problem? = nil, summary: Summary? = nil
  ) {
    self.id = id
    self.label = label
    self.target = target
    self.enabled = enabled
    stateName = state
    self.version = version
    self.problem = problem
    self.summary = summary
  }

  init(from decoder: Decoder) throws {
    let container = try decoder.container(keyedBy: CodingKeys.self)
    id = try container.decode(String.self, forKey: .id)
    label = (try? container.decodeIfPresent(String.self, forKey: .label)) ?? ""
    target = try? container.decodeIfPresent(String.self, forKey: .target)
    enabled = (try? container.decodeIfPresent(Bool.self, forKey: .enabled)) ?? true
    stateName = (try? container.decodeIfPresent(String.self, forKey: .state)) ?? "online"
    version = try? container.decodeIfPresent(String.self, forKey: .version)
    problem = try? container.decodeIfPresent(Problem.self, forKey: .problem)
    summary = try? container.decodeIfPresent(Summary.self, forKey: .summary)
  }
}

/// `GET /api/machines`, and each `machines` event of `/api/machines/events`.
nonisolated struct MachinesSnapshot: Decodable, Sendable {
  var type: String?
  var machines: [MachineInfo]
}

/// An agent on a machine: the selection, unique across machines (agent
/// paths such as `smith:s2` repeat on each machine).
nonisolated struct AgentRef: Hashable, Sendable, Codable {
  var machine: String
  var path: String

  init(_ machine: String, _ path: String) {
    self.machine = machine
    self.path = path
  }
}

/// A project on a machine (New Agent's start, a project page, Remove from
/// List). `project` is nil for "the machine's first project".
nonisolated struct ProjectRef: Hashable, Sendable, Identifiable {
  var machine: String
  var project: String?
  var id: String { machine + "\u{0}" + (project ?? "") }

  init(_ machine: String, _ project: String?) {
    self.machine = machine
    self.project = project
  }
}
