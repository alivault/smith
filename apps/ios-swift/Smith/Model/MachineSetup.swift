import Foundation

/// A setup job of the hub (Add Machine, Repair Connection): the shape of
/// `SetupJob` in `apps/smith/src/features/smith/machine-setup.ts`.
nonisolated struct SetupJob: Decodable, Sendable, Equatable, Identifiable {
  nonisolated struct Step: Decodable, Sendable, Equatable {
    /// ssh, node, smith, install, start, or connect.
    var id: String
    /// pending, running, done, skipped, or failed.
    var state: String
    var detail: String?
  }

  /// A question of the setup: `host-key`, `install`, or `update`. The
  /// answer is yes or no (`POST …/answer { prompt, yes }`).
  nonisolated struct Prompt: Decodable, Sendable, Equatable {
    var id: String
    var kind: String
    var text: String?
    var host: String?
    var port: Int?
    var keyType: String?
    var fingerprint: String?
    var version: String?
    var installed: String?
  }

  nonisolated struct Approval: Decodable, Sendable, Equatable {
    var reason: String?
    var message: String
    var url: String?
  }

  nonisolated struct Failure: Decodable, Sendable, Equatable {
    var message: String
    var detail: String?
    /// `tailscale-check`: nobody approved the Tailscale SSH check in time.
    var reason: String?
    var needsTerminal: Bool?
    var url: String?
    var canceled: Bool?
  }

  var id: String
  /// add or repair.
  var kind: String
  var machineId: String
  var label: String
  var target: String
  var dataDir: String?
  /// running, waiting, done, or failed.
  var state: String
  var steps: [Step]
  var prompt: Prompt?
  /// While the job runs: SSH waits for a Tailscale SSH check. The job
  /// continues by itself after the approval at `url`.
  var approval: Approval?
  var error: Failure?
  var added: Bool?
  var startedAt: Double?
  var endedAt: Double?

  var ended: Bool { endedAt != nil }
}

/// What the setup sheet shows of a job, and the web's helpers for the Add
/// Machine form (`machine-setup.ts`).
nonisolated enum MachineSetup {
  struct StepRow: Identifiable, Equatable {
    var id: String
    var state: String
    var label: String
    var detail: String?
  }

  private static let labels: [String: (pending: String, running: String, done: String, skipped: String?)] = [
    "ssh": ("Connect with SSH", "Connecting with SSH…", "Connected with SSH", nil),
    "node": ("Find Node.js", "Looking for Node.js…", "Node.js found", nil),
    "smith": ("Find Smith", "Looking for Smith…", "Smith on the machine", "Smith needs an install"),
    "install": ("Install Smith", "Installing Smith…", "Smith installed", nil),
    "start": ("Start Smith", "Starting Smith…", "Smith runs", nil),
    "connect": ("Connect the hub", "Connecting the hub…", "Connected", nil),
  ]

  /// The rows of the step list. The install step shows only when the
  /// setup installs or updates Smith.
  static func rows(_ job: SetupJob) -> [StepRow] {
    job.steps
      .filter { $0.id != "install" || ["running", "done", "failed"].contains($0.state) }
      .map { step in
        let names = labels[step.id] ?? (step.id, step.id, step.id, nil)
        let label: String
        switch step.state {
        case "running": label = names.running
        case "done": label = names.done
        case "skipped": label = names.skipped ?? names.pending
        default: label = names.pending
        }
        return StepRow(id: step.id, state: step.state, label: label, detail: step.detail)
      }
  }

  /// The short name of a host key type: `ssh-ed25519` gives `ED25519`.
  static func keyTypeLabel(_ keyType: String) -> String {
    let lower = keyType.lowercased()
    if lower.contains("ed25519") { return "ED25519" }
    if lower.contains("ecdsa") { return "ECDSA" }
    if lower.contains("rsa") { return "RSA" }
    return keyType.uppercased()
  }

  /// The title and the button of a prompt.
  static func promptTitle(_ prompt: SetupJob.Prompt, label: String) -> (title: String, confirm: String) {
    switch prompt.kind {
    case "host-key": return ("Trust the host key of \(prompt.host ?? label)?", "Trust")
    case "update": return ("Update Smith on \(label) to \(prompt.version ?? "")?", "Update")
    default: return ("Install Smith \(prompt.version ?? "") on \(label)?", "Install")
    }
  }

  /// The text under an install or update prompt.
  static func promptText(_ prompt: SetupJob.Prompt, label: String) -> String {
    let first =
      prompt.installed.map { "\(label) has Smith \($0), which is too old for this hub. " }
      ?? "Smith is not installed on \(label). "
    return first
      + (prompt.kind == "update"
        ? "Smith updates with npm and restarts. Its agents continue after the restart."
        : "Smith installs with npm into ~/.local. It needs no root.")
  }

  /// The host of an SSH target, without user, port, and brackets.
  static func targetHost(_ target: String) -> String {
    var host = target.trimmingCharacters(in: .whitespaces)
    if host.hasPrefix("ssh://") { host.removeFirst(6) }
    if let at = host.firstIndex(of: "@") { host = String(host[host.index(after: at)...]) }
    host = host.replacingOccurrences(of: #":\d+/?$"#, with: "", options: .regularExpression)
    host = host.trimmingCharacters(in: CharacterSet(charactersIn: "[]"))
    return host
  }

  /// A short label from an SSH target: `ali@workbox.ts.net:22` gives `workbox`.
  static func labelFromTarget(_ target: String) -> String {
    let host = targetHost(target)
    if host.range(of: #"^[\d.]+$"#, options: .regularExpression) != nil || host.contains(":") { return host }
    return host.split(separator: ".").first.map(String.init) ?? host
  }

  /// Why an SSH target is not good, or nil when it is.
  static func targetProblem(_ target: String) -> String? {
    let value = target.trimmingCharacters(in: .whitespaces)
    if value.isEmpty { return "Enter an SSH target." }
    if value.hasPrefix("-") || value.rangeOfCharacter(from: .whitespacesAndNewlines) != nil {
      return "An SSH target has no spaces and does not start with a dash."
    }
    return nil
  }

  /// The SSH target for a tailnet device: keeps the `user@` of the current.
  static func tailnetTarget(current: String, name: String) -> String {
    let value = current.trimmingCharacters(in: .whitespaces)
    let trimmed = value.hasPrefix("ssh://") ? String(value.dropFirst(6)) : value
    if let at = trimmed.firstIndex(of: "@"), at != trimmed.startIndex,
      trimmed[..<at].rangeOfCharacter(from: CharacterSet(charactersIn: " /")) == nil
    {
      return "\(trimmed[..<at])@\(name)"
    }
    return name
  }

  /// The tailnet devices that Add Machine offers: online, not a phone or
  /// tablet, not the hub, and not a machine yet (the web's
  /// `tailnetCandidates`).
  static func candidates(_ devices: TailnetDevices, machines: [MachineInfo]) -> [TailnetDevices.Device] {
    let known = Set(machines.compactMap { $0.target.map { targetHost($0).lowercased() } }.filter { !$0.isEmpty })
    let me = devices.me?.dnsName.map(trimDot)?.lowercased()
    return devices.devices.filter { device in
      guard device.online == true else { return false }
      if ["ios", "ipados", "android"].contains((device.os ?? "").lowercased()) { return false }
      if let me, let dns = device.dnsName.map(trimDot)?.lowercased(), dns == me { return false }
      let hosts = [device.name, device.dnsName.map(trimDot) ?? ""] + (device.ips ?? [])
      return !hosts.contains { !$0.isEmpty && known.contains($0.lowercased()) }
    }
  }

  private static func trimDot(_ name: String) -> String { name.hasSuffix(".") ? String(name.dropLast()) : name }
}
