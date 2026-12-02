import Foundation

/// A call of the `terminal` tool, read from its arguments and details (the
/// web's `terminal-call.ts`).
///
/// The server puts the job's name in the details (`name`, and `agentId` for
/// a job of another agent). A wait sets them when it starts, with
/// `pattern`, `timeoutMs`, and `waitStartedAt`, and adds `result` when it
/// ends. Older calls have only `id` and `result` (wait) or no details: the
/// app then looks the name up in the jobs it knows, or shows the ID.
nonisolated struct TerminalCall: Equatable, Sendable {
  var action: String
  /// The job ID, or a user terminal ID (`u-…`).
  var id: String?
  /// The job's name from the details.
  var name: String?
  /// The agent that started the job, when it is another agent.
  var agentId: String?
  /// wait: the text or expression that ends the wait.
  var pattern: String?
  /// wait: how long it waits at most, in milliseconds.
  var timeoutMs: Double
  /// wait: when the wait started, in epoch milliseconds.
  var waitStartedAt: Double?
  /// wait: how it ended (`match`, `waiting`, `exit`, `ended`, `timeout`,
  /// `aborted`).
  var result: String?

  /// The longest wait of the terminal tool, as the server clamps it.
  static let maxWaitMs: Double = 300_000
  static let defaultWaitMs: Double = 60_000

  init(_ block: ToolBlock) {
    let args = Self.record(block.args)
    let details = Self.record(block.details)
    func text(_ value: JSONValue?) -> String? {
      guard let value = value?.string?.trimmingCharacters(in: .whitespacesAndNewlines), !value.isEmpty else {
        return nil
      }
      return value
    }
    let timeout = details["timeoutMs"]?.number ?? args["timeout_ms"]?.number ?? Self.defaultWaitMs
    action = text(args["action"]) ?? ""
    id = text(args["id"]) ?? text(details["id"])
    name = text(details["name"])
    agentId = text(details["agentId"])
    pattern = text(args["pattern"]) ?? text(details["pattern"])
    timeoutMs = min(Self.maxWaitMs, max(0, timeout))
    waitStartedAt = details["waitStartedAt"]?.number
    result = text(details["result"])
  }

  /// An object, also from a JSON string.
  private static func record(_ value: JSONValue?) -> [String: JSONValue] {
    if let object = value?.asObject { return object }
    if let string = value?.string, let data = string.data(using: .utf8),
      let parsed = try? JSONDecoder().decode(JSONValue.self, from: data), let object = parsed.asObject
    {
      return object
    }
    return [:]
  }

  var isWait: Bool { action == "wait" }

  /// The name to show for the job: the name in the details, then the name
  /// that `lookup` knows for the ID, then the ID.
  func jobLabel(lookup: (String) -> String? = { _ in nil }) -> String? {
    if let name { return name }
    guard let id else { return nil }
    if let known = lookup(id)?.trimmingCharacters(in: .whitespaces), !known.isEmpty { return known }
    return id
  }

  /// When the wait ends at the latest, or nil without a start.
  func deadline(startedAt: Double?) -> Double? {
    guard let start = waitStartedAt ?? startedAt else { return nil }
    return start + timeoutMs
  }

  /// How a finished wait ended, in a few words.
  static func outcome(_ result: String?, output: String = "") -> String? {
    switch result {
    case "match": return "matched"
    case "waiting": return "input wanted"
    case "exit", "ended": return "exited"
    case "timeout": return "timed out"
    case "aborted": return "stopped"
    default: break
    }
    // An old call without a result in its details: read its text.
    if output.hasPrefix("Matched new output") || output.hasPrefix("Found in earlier output") { return "matched" }
    if output.hasPrefix("The job waits for input") { return "input wanted" }
    if output.hasPrefix("Timed out") { return "timed out" }
    if output.hasPrefix("The job exited") || output.hasPrefix("The job does not run") { return "exited" }
    if output.hasPrefix("The wait was stopped") { return "stopped" }
    return nil
  }

  /// The time a wait has left, as "1m 28s left".
  static func timeLeft(_ ms: Double) -> String {
    let seconds = max(0, Int((ms / 1000).rounded(.up)))
    let minutes = seconds / 60
    let rest = seconds % 60
    return minutes > 0 ? "\(minutes)m \(rest)s left" : "\(rest)s left"
  }

  /// The title of a terminal call's header, in place of the tool name.
  static func label(_ block: ToolBlock) -> String? {
    guard TerminalCall(block).isWait else { return nil }
    return block.running ? "Waiting for" : "Waited for"
  }

  /// The one-line summary, as plain text. A wait's summary follows its
  /// title: "engine builder until ready · matched".
  static func summary(_ block: ToolBlock, lookup: (String) -> String? = { _ in nil }) -> String {
    let call = TerminalCall(block)
    let label = call.jobLabel(lookup: lookup)
    if call.isWait {
      let outcome = block.running ? nil : outcome(call.result, output: block.output)
      let job = (label ?? "a job") + (call.pattern.map { " until \($0)" } ?? "")
      return outcome.map { "\(job) · \($0)" } ?? job
    }
    let args = record(block.args)
    let fallback = [args["label"]?.string, args["command"]?.string].compactMap { $0 }.first { !$0.isEmpty }
    return [call.action.isEmpty ? nil : call.action, label ?? fallback].compactMap { $0 }.joined(separator: " · ")
  }
}

/// A running wait of the terminal tool: the agent waits on this job.
nonisolated struct RunningTerminalWait: Identifiable, Equatable, Sendable {
  var callId: String
  var jobId: String
  var name: String?
  var agentId: String?
  var pattern: String?
  var id: String { callId }

  /// The running waits in a conversation. They are in the newest turn: the
  /// scan stops at the user's last sent prompt.
  static func find(in items: [ConversationItem]) -> [RunningTerminalWait] {
    var waits: [RunningTerminalWait] = []
    for (index, item) in items.enumerated().reversed() {
      switch item {
      case .user(let user):
        if user.queued == true { continue }
        return waits
      case .assistant(let assistant):
        for block in assistant.blocks {
          guard case .tool(let tool) = block, tool.name == "terminal", tool.running else { continue }
          let call = TerminalCall(tool)
          guard call.isWait, let jobId = call.id else { continue }
          waits.append(
            RunningTerminalWait(
              callId: tool.callId ?? "\(index):\(jobId)", jobId: jobId, name: call.name, agentId: call.agentId,
              pattern: call.pattern))
        }
      default:
        continue
      }
    }
    return waits
  }
}
