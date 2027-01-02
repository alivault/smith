import Foundation

nonisolated struct TerminalCall: Equatable, Sendable {
  var action: String
  var id: String?
  var name: String?
  var agentId: String?
  var pattern: String?
  var timeoutMs: Double
  var waitStartedAt: Double?
  var result: String?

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

  func jobLabel(lookup: (String) -> String? = { _ in nil }) -> String? {
    if let name { return name }
    guard let id else { return nil }
    if let known = lookup(id)?.trimmingCharacters(in: .whitespaces), !known.isEmpty { return known }
    return id
  }

  func deadline(startedAt: Double?) -> Double? {
    guard let start = waitStartedAt ?? startedAt else { return nil }
    return start + timeoutMs
  }

  static func outcome(_ result: String?, output: String = "") -> String? {
    switch result {
    case "match": return "matched"
    case "waiting": return "input wanted"
    case "exit", "ended": return "exited"
    case "timeout": return "timed out"
    case "aborted": return "stopped"
    default: break
    }
    if output.hasPrefix("Matched new output") || output.hasPrefix("Found in earlier output") { return "matched" }
    if output.hasPrefix("The job waits for input") { return "input wanted" }
    if output.hasPrefix("Timed out") { return "timed out" }
    if output.hasPrefix("The job exited") || output.hasPrefix("The job does not run") { return "exited" }
    if output.hasPrefix("The wait was stopped") { return "stopped" }
    return nil
  }

  static func timeLeft(_ ms: Double) -> String {
    let seconds = max(0, Int((ms / 1000).rounded(.up)))
    let minutes = seconds / 60
    let rest = seconds % 60
    return minutes > 0 ? "\(minutes)m \(rest)s left" : "\(rest)s left"
  }

  static func label(_ block: ToolBlock) -> String? {
    guard TerminalCall(block).isWait else { return nil }
    return block.running ? "Waiting for" : "Waited for"
  }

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

nonisolated struct RunningTerminalWait: Identifiable, Equatable, Sendable {
  var callId: String
  var jobId: String
  var name: String?
  var agentId: String?
  var pattern: String?
  var id: String { callId }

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
