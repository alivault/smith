import Foundation

nonisolated struct MachineInfo: Decodable, Sendable, Identifiable, Equatable {
  enum State: String, Sendable {
    case connecting, online, offline, attention, disabled
  }

  nonisolated struct Problem: Decodable, Sendable, Equatable {
    var kind: String?
    var reason: String?
    var message: String
    var detail: String?
    var url: String?
  }

  nonisolated struct Update: Decodable, Sendable, Equatable {
    var state: String
    var step: String?
    var version: String?
    var message: String?
    var reason: String?
    var url: String?
    var startedAt: Double
    var endedAt: Double?
  }

  nonisolated struct Summary: Decodable, Sendable, Equatable {
    var hostname: String?
    var version: String?
    var projects: [String]?
    var agents: [Agent]?
  }

  nonisolated struct Agent: Decodable, Sendable, Equatable {
    var id: String
    var family: String?
    var title: String?
    var cwd: String?
    var project: String?
    var busy: Bool?
    var needsInput: Bool?
    var question: String?
    var waiting: String?
    var unread: Bool?
    var parent: String?
    var worktreeBranch: String?
    var lastMessageAt: Double?
    var lastUserMessageAt: Double?
    var lastMessagePreview: String?

    var summary: AgentSummary {
      let date = { (ms: Double?) in ms.map { Date(timeIntervalSince1970: $0 / 1000).formatted(.iso8601) } }
      return AgentSummary(
        path: "smith:" + id, id: id, family: family, cwd: project ?? cwd, title: title,
        lastUserMessageAt: date(lastUserMessageAt), lastMessageAt: date(lastMessageAt),
        lastMessagePreview: lastMessagePreview, streaming: busy, unread: unread, parent: parent,
        worktreeBranch: worktreeBranch, needsInput: needsInput, question: question, waiting: waiting)
    }
  }

  var id: String
  var label: String
  var target: String?
  var enabled: Bool
  var stateName: String
  var features: [String]?
  var localhostForward: Bool?
  var version: String?
  var problem: Problem?
  var summary: Summary?
  var dataDir: String?
  var since: Double?
  var update: Update?

  var state: State { State(rawValue: stateName) ?? .offline }
  var isLocal: Bool { id == SmithClient.localMachine }
  var reachable: Bool { isLocal || (enabled && state == .online) }

  var name: String {
    let label = label.trimmingCharacters(in: .whitespaces)
    if !label.isEmpty { return label }
    return summary?.hostname ?? (isLocal ? "This Mac" : id)
  }

  var stateText: String {
    if approval != nil { return "Needs approval" }
    if state == .attention {
      switch problem?.kind {
      case "update": return "Update needed"
      case "auth": return "Sign-in needed"
      case "stopped": return "Smith stopped"
      default: return "Needs attention"
      }
    }
    if !enabled { return "Disabled" }
    switch state {
    case .online: return "Online"
    case .connecting: return "Connecting"
    case .offline: return "Offline"
    case .attention: return "Needs attention"
    case .disabled: return "Disabled"
    }
  }

  func statusText(now: Date = .now) -> String {
    var parts = [stateText]
    if let version = shownVersion { parts.append("Smith \(version)") }
    if isLocal {
      parts.append("this hub")
    } else if state == .online, let since {
      let time = Format.relative(Date(timeIntervalSince1970: since / 1000), now: now)
      parts.append(time == "now" ? "connected just now" : "connected \(time) ago")
    }
    return parts.joined(separator: " · ")
  }

  var problemText: String? {
    guard let message = problem?.message else { return nil }
    return TailscaleCheck.problemText(message)
  }

  var approval: TailscaleCheck.Approval? {
    guard state != .online, state != .disabled, let problem else { return nil }
    return TailscaleCheck.approval(
      reason: problem.reason, message: problem.message, detail: problem.detail, url: problem.url)
  }

  func needsAttention(hasPins: Bool) -> Bool {
    guard enabled, !updating else { return false }
    return approval != nil || state == .attention || (state == .offline && hasPins)
  }

  var canRepair: Bool {
    guard !isLocal, enabled, state == .attention, approval?.url == nil else { return false }
    return ["auth", "stopped", "setup"].contains(problem?.kind ?? "")
  }

  var updating: Bool { update?.state == "updating" }

  var updateStepText: String {
    switch update?.step {
    case "publishing": return "Waiting for npm…"
    case "installing": return "Installing…"
    case "restarting": return "Restarting…"
    case "reconnecting": return "Reconnecting…"
    default: return "Updating…"
    }
  }

  func canUpdate(hub: String?) -> Bool {
    guard !isLocal, enabled, let hub else { return false }
    if problem?.kind == "update" { return true }
    guard let version = shownVersion else { return false }
    return SemVer.compare(version, hub) < 0
  }

  var shownVersion: String? { version ?? summary?.version }

  enum CodingKeys: String, CodingKey {
    case id, label, target, enabled, state, version, problem, summary, dataDir, since, update, features, localhostForward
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
    features = try? container.decodeIfPresent([String].self, forKey: .features)
    localhostForward = try? container.decodeIfPresent(Bool.self, forKey: .localhostForward)
    problem = try? container.decodeIfPresent(Problem.self, forKey: .problem)
    summary = try? container.decodeIfPresent(Summary.self, forKey: .summary)
    dataDir = try? container.decodeIfPresent(String.self, forKey: .dataDir)
    since = try? container.decodeIfPresent(Double.self, forKey: .since)
    update = try? container.decodeIfPresent(Update.self, forKey: .update)
  }
}

nonisolated struct MachinesSnapshot: Decodable, Sendable {
  var type: String?
  var machines: [MachineInfo]
  var fileError: String?
}

nonisolated enum SemVer {
  private static func parse(_ value: String) -> (numbers: [Int], pre: [String])? {
    let pattern = #"^v?(\d+)\.(\d+)\.(\d+)(?:-([0-9A-Za-z.-]+))?(?:\+.*)?$"#
    let text = value.trimmingCharacters(in: .whitespaces)
    guard let regex = try? NSRegularExpression(pattern: pattern),
      let match = regex.firstMatch(in: text, range: NSRange(text.startIndex..., in: text))
    else { return nil }
    func group(_ index: Int) -> String? {
      Range(match.range(at: index), in: text).map { String(text[$0]) }
    }
    let numbers = (1...3).compactMap { group($0).flatMap { Int($0) } }
    guard numbers.count == 3 else { return nil }
    return (numbers, group(4).map { $0.split(separator: ".").map(String.init) } ?? [])
  }

  static func compare(_ left: String, _ right: String) -> Int {
    let a = parse(left)
    let b = parse(right)
    guard let a, let b else { return a != nil ? 1 : b != nil ? -1 : 0 }
    for index in 0..<3 where a.numbers[index] != b.numbers[index] {
      return a.numbers[index] < b.numbers[index] ? -1 : 1
    }
    if a.pre.isEmpty || b.pre.isEmpty { return b.pre.count.signum() - a.pre.count.signum() }
    for index in 0..<max(a.pre.count, b.pre.count) {
      guard index < a.pre.count else { return -1 }
      guard index < b.pre.count else { return 1 }
      let x = a.pre[index]
      let y = b.pre[index]
      if x == y { continue }
      switch (Int(x), Int(y)) {
      case let (left?, right?): return left < right ? -1 : 1
      case (.some, nil): return -1
      case (nil, .some): return 1
      default: return x < y ? -1 : 1
      }
    }
    return 0
  }
}

nonisolated struct AgentRef: Hashable, Sendable, Codable {
  var machine: String
  var path: String

  init(_ machine: String, _ path: String) {
    self.machine = machine
    self.path = path
  }
}

nonisolated struct ProjectRef: Hashable, Sendable, Identifiable {
  var machine: String
  var project: String?
  var id: String { machine + "\u{0}" + (project ?? "") }

  init(_ machine: String, _ project: String?) {
    self.machine = machine
    self.project = project
  }
}

nonisolated enum TailscaleCheck {
  static let reason = "tailscale-check"

  struct Approval: Equatable, Sendable {
    var url: URL?
  }

  static func isCheckText(_ text: String) -> Bool {
    text.range(of: "tailscale ssh requires an additional check", options: .caseInsensitive) != nil
      || text.range(
        of: #"to authenticate, visit:\s*https://login\.tailscale\.com/"#,
        options: [.regularExpression, .caseInsensitive]) != nil
  }

  static func problemText(_ message: String) -> String {
    if isCheckText(message) { return "Tailscale SSH needs approval." }
    return message.replacingOccurrences(
      of: #"\s*Run: smith machine \S+ \S+\.?$"#, with: "", options: .regularExpression
    ).trimmingCharacters(in: .whitespaces)
  }

  static func approval(reason: String?, message: String?, detail: String?, url: String?) -> Approval? {
    let text = (message ?? "") + "\n" + (detail ?? "")
    guard reason == Self.reason || isCheckText(text) else { return nil }
    if let url, let link = URL(string: url) { return Approval(url: link) }
    guard let range = text.range(of: #"https://login\.tailscale\.com/\S+"#, options: [.regularExpression, .caseInsensitive])
    else { return Approval(url: nil) }
    var found = String(text[range])
    while let last = found.last, ").,".contains(last) { found.removeLast() }
    return Approval(url: URL(string: found))
  }
}
