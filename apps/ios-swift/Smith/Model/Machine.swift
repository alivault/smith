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
    /// A more exact cause: `tailscale-check` (Tailscale SSH waits for an
    /// approval at `url`). Other values are ignored.
    var reason: String?
    var message: String
    /// The raw SSH lines.
    var detail: String?
    var url: String?
  }

  /// The last update from the hub (`POST /api/machines/update`).
  nonisolated struct Update: Decodable, Sendable, Equatable {
    /// updating, done, or failed.
    var state: String
    /// publishing, installing, restarting, or reconnecting.
    var step: String?
    var version: String?
    var message: String?
    /// A failed update: `tailscale-check` when SSH waited for an approval.
    var reason: String?
    /// A URL to open, for example the approval of a Tailscale SSH check.
    var url: String?
    var startedAt: Double
    var endedAt: Double?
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
  var features: [String]?
  var localhostForward: Bool?
  var version: String?
  var problem: Problem?
  var summary: Summary?
  var dataDir: String?
  /// When the state began (ms).
  var since: Double?
  var update: Update?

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

  /// The state in words, as the web's `machineStateLabel`.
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

  /// The state, version, and connection time in one line (the web's
  /// `machineStatusText`).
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

  /// The problem without the terminal command at its end (the web's
  /// `problemText`): the app shows a Repair button in its place.
  var problemText: String? {
    guard let message = problem?.message else { return nil }
    return TailscaleCheck.problemText(message)
  }

  /// The machine waits for the approval of a Tailscale SSH check (the
  /// web's `machineNeedsApproval`).
  var approval: TailscaleCheck.Approval? {
    guard state != .online, state != .disabled, let problem else { return nil }
    return TailscaleCheck.approval(
      reason: problem.reason, message: problem.message, detail: problem.detail, url: problem.url)
  }

  /// The web's `canRepairMachine`: the problems that `smith machine
  /// reconnect` fixes (sign-in, a stopped Smith, a missing Smith). Not
  /// while a Tailscale approval is open: a repair starts another SSH
  /// connection that needs another approval.
  var canRepair: Bool {
    guard !isLocal, enabled, state == .attention, approval?.url == nil else { return false }
    return ["auth", "stopped", "setup"].contains(problem?.kind ?? "")
  }


  var updating: Bool { update?.state == "updating" }

  /// What an update does now (the web's `UPDATE_STEPS`).
  var updateStepText: String {
    switch update?.step {
    case "publishing": return "Waiting for npm…"
    case "installing": return "Installing…"
    case "restarting": return "Restarting…"
    case "reconnecting": return "Reconnecting…"
    default: return "Updating…"
    }
  }

  /// The web's `canUpdateMachine`: a remote, enabled machine older than
  /// the hub, or too old to connect.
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

/// `GET /api/machines`, and each `machines` event of `/api/machines/events`.
nonisolated struct MachinesSnapshot: Decodable, Sendable {
  var type: String?
  var machines: [MachineInfo]
  var fileError: String?
}

/// Semver order, as the web's `compareVersions` (`machine-update.ts`):
/// negative when `left` is older; a prerelease is older than its release;
/// versions that do not parse sort first.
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

/// Tailscale SSH in check mode waits until someone approves the connection
/// in a browser. The web's `tailscaleApproval` and `problemText`
/// (`machine-setup.ts`): also the raw lines of an older hub, which did not
/// set `reason`, so `#` lines never show as the message.
nonisolated enum TailscaleCheck {
  static let reason = "tailscale-check"

  struct Approval: Equatable, Sendable {
    /// The page that approves the connection.
    var url: URL?
  }

  static func isCheckText(_ text: String) -> Bool {
    text.range(of: "tailscale ssh requires an additional check", options: .caseInsensitive) != nil
      || text.range(
        of: #"to authenticate, visit:\s*https://login\.tailscale\.com/"#,
        options: [.regularExpression, .caseInsensitive]) != nil
  }

  /// A problem's message without the terminal command at its end; the
  /// raw lines of a check become one plain sentence.
  static func problemText(_ message: String) -> String {
    if isCheckText(message) { return "Tailscale SSH needs approval." }
    return message.replacingOccurrences(
      of: #"\s*Run: smith machine \S+ \S+\.?$"#, with: "", options: .regularExpression
    ).trimmingCharacters(in: .whitespaces)
  }

  /// The approval that a problem waits for, or nil for other problems.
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
