import Foundation

nonisolated struct AgentNotice: Sendable, Equatable, Hashable {
  enum Kind: String, Sendable { case agent, job, watch, timer, reminder }
  enum Tone: Sendable { case normal, attention, muted, error }

  var kind: Kind
  var label: String
  var agentId: String?
  var jobId: String?
  var state: String
  var tone: Tone = .normal
  var summary: String
  var duration: String?
  var body = ""
  var markdown = false
  var hint: String?
  var command: String?
  var output: String?

  var isMessage: Bool { kind == .agent && state.hasPrefix("message") }
  var asksQuestion: Bool { kind == .agent && state == "question" }

  var localAgentPath: String? {
    guard let agentId, agentId.wholeMatch(of: #/s\d+/#) != nil else { return nil }
    return "smith:\(agentId)"
  }

  var sender: String { [label, agentId].compactMap { $0 }.joined(separator: " ") }

  var heading: (sender: String, summary: String) {
    (isMessage ? sender : "\(sender) · \(state)", summary)
  }

  var symbol: Icon {
    switch kind {
    case .job: .job
    case .reminder: .info
    case .timer: .timer
    case .watch: tone == .attention ? .warning : .watch
    case .agent:
      if isMessage { .agentMessage } else {
        switch tone {
        case .attention: asksQuestion ? .question : .warning
        case .error: .failed
        case .muted: .stopped
        case .normal: .done
        }
      }
    }
  }

  static func parse(_ text: String) -> AgentNotice? {
    guard text.hasPrefix("[") || text.hasPrefix("Agent ") else { return nil }
    return report(text) ?? message(text) ?? stall(text) ?? job(text) ?? watch(text) ?? timer(text) ?? reminder(text)
  }

  private static func splitFirstLine(_ text: String) -> (first: String, rest: String) {
    guard let end = text.firstIndex(of: "\n") else { return (text, "") }
    return (String(text[..<end]), String(text[text.index(after: end)...]))
  }

  private static func lines(_ text: String) -> [String] {
    text.split(separator: "\n", omittingEmptySubsequences: false).map(String.init)
  }

  private static func firstLine(_ text: String) -> String {
    splitFirstLine(text).first.trimmingCharacters(in: .whitespaces)
  }

  private static func report(_ text: String) -> AgentNotice? {
    let (first, rest) = splitFirstLine(text)
    guard let head = first.wholeMatch(of: #/\[(Subagent|Agent) (\S(?:.*\S)?): (done|done, stopped|question)\](?: (.*))?/#)
    else { return nil }
    let id = String(head.2)
    let state = String(head.3)
    var body = rest
    var hint: String?
    if state == "question" {
      let hints = [
        "It waits for the user in its ask_user question. You can also answer with agents send (id \(id)).",
        "Answer it with agents send (id \(id)). To give it a tool, use agents send with add.",
        "Only the user or its parent agent can answer. A message from you waits in its queue until then.",
      ]
      let all = lines(body)
      let last = all.last ?? ""
      if hints.contains(last) || last.hasPrefix("Answer it with agents send (id \(id)): your message answers its question.") {
        hint = last
        body = all.dropLast().joined(separator: "\n")
      }
    }
    return AgentNotice(
      kind: .agent, label: String(head.1), agentId: id, state: state == "done, stopped" ? "stopped" : state,
      tone: state == "question" ? .attention : state == "done, stopped" ? .muted : .normal,
      summary: (head.4.map(String.init) ?? "").trimmingCharacters(in: .whitespaces), body: body, markdown: true,
      hint: hint)
  }

  private static func message(_ text: String) -> AgentNotice? {
    guard let head = text.prefixMatch(
      of: #/\[Message from agent ([^\s,\]]+)( on the hub)?(, a notice: no reply expected)?\] /#)
    else { return nil }
    let body = String(text[head.range.upperBound...])
    return AgentNotice(
      kind: .agent, label: "Agent", agentId: String(head.1),
      state: (head.3 == nil ? "message" : "notice") + (head.2 == nil ? "" : ", on the hub"), summary: firstLine(body),
      body: body, markdown: true)
  }

  private static func stall(_ text: String) -> AgentNotice? {
    let all = lines(text)
    guard all.count == 4, all[1].hasPrefix("Command: "), all[2].hasPrefix("PIDs: "),
      let head = all[0].wholeMatch(
        of:
          #/Agent (s\d+)(?: \((.*)\))? may hang: one bash call has run for (.+?), with no new output for (.+?)(?: and almost no CPU or I\/O)?\./#)
    else { return nil }
    return AgentNotice(
      kind: .agent, label: "Subagent", agentId: String(head.1), state: "may hang", tone: .attention,
      summary: [head.2.map(String.init), "bash call ran \(head.3), silent \(head.4)"].compactMap { $0 }
        .filter { !$0.isEmpty }.joined(separator: " · "),
      body: all.prefix(3).joined(separator: "\n"), hint: all[3])
  }

  private static func job(_ text: String) -> AgentNotice? {
    guard text.hasPrefix("[Job ") else { return nil }
    let (first, rest) = splitFirstLine(text)
    func notice(_ state: String, _ tone: Tone, id: Substring, summary: String) -> AgentNotice {
      AgentNotice(kind: .job, label: "Job", jobId: String(id), state: state, tone: tone, summary: summary)
    }
    if let exit = first.wholeMatch(
      of:
        #/\[Job (finished|failed)\] (.+) exited with code (\S+) after (.+?)(, while the Smith server restarted)?\./#)
    {
      let mark = ")\nLast output:\n"
      guard let end = rest.range(of: mark),
        let line = (rest[..<end.lowerBound] + ")").wholeMatch(of: #/(?s)\(job (\S+?): (.*)\)/#)
      else { return nil }
      var result = notice(
        String(exit.1), exit.1 == "failed" ? .error : .normal, id: line.1,
        summary: ["\(exit.2)", "exit \(exit.3)", exit.5 == nil ? nil : "during a server restart"].compactMap { $0 }
          .joined(separator: " · "))
      result.duration = String(exit.4)
      result.command = String(line.2)
      result.output = String(rest[end.upperBound...])
      return result
    }
    if let lost = first.wholeMatch(
      of: #/\[Job lost\] (.+) stopped because (.+)\. Read its output with terminal output \(id (\S+)\)\./#)
    {
      guard let line = rest.wholeMatch(of: #/(?s)\(job (\S+?): (.*)\)/#), line.1 == lost.3 else { return nil }
      var result = notice("lost", .error, id: lost.3, summary: "\(lost.1) · \(lost.2)")
      result.command = String(line.2)
      result.body = first
      return result
    }
    if let waits = first.prefixMatch(of: #/\[Job waits for input\] (.+) \(job (\S+)\) waits for input/#) {
      let all = lines(rest)
      guard all.count == 2, all[0].hasPrefix("Last line: ") else { return nil }
      var result = notice("waits for input", .attention, id: waits.2, summary: String(waits.1))
      result.body = first + "\n" + all[0]
      result.hint = all[1]
      return result
    }
    if let ignored = first.prefixMatch(
      of: #/\[Job input not taken\] The user pressed Enter in (.+) \(job (\S+)\), but /#)
    {
      guard rest.hasPrefix("Last line: "), !rest.contains("\n") else { return nil }
      var result = notice("input not taken", .attention, id: ignored.2, summary: String(ignored.1))
      result.body = text
      return result
    }
    if rest.isEmpty, let changed = first.wholeMatch(of: #/\[Job changed\] (.+) \(job (\S+)\)\./#) {
      var result = notice("changed", .muted, id: changed.2, summary: String(changed.1))
      result.body = text
      return result
    }
    return nil
  }

  private static func watch(_ text: String) -> AgentNotice? {
    let mark = ")\nLast check:\n"
    guard text.hasPrefix("[Watch"), let end = text.range(of: mark) else { return nil }
    let head = text[..<end.lowerBound] + ")"
    guard let start = head.range(of: "\n(watch ", options: .backwards),
      let line = head[head.index(after: start.lowerBound)...].wholeMatch(
        of: #/(?s)\(watch (\S+?): (.*), (\d+) check\(s\)\)/#)
    else { return nil }
    let first = String(head[..<start.lowerBound])
    let timeout = first.wholeMatch(of: #/\[Watch timed out\] (.*): the condition did not come true\./#)
    guard timeout != nil || first.hasPrefix("[Watch] ") else { return nil }
    let body = timeout == nil ? String(first.dropFirst("[Watch] ".count)) : ""
    return AgentNotice(
      kind: .watch, label: "Watch", state: timeout == nil ? "fired" : "timed out",
      tone: timeout == nil ? .normal : .attention, summary: timeout.map { String($0.1) } ?? firstLine(body), body: body,
      markdown: true, command: "\(line.2) (\(line.3) checks)", output: String(text[end.upperBound...]))
  }

  private static func timer(_ text: String) -> AgentNotice? {
    guard let head = text.prefixMatch(of: #/\[Timer(?:, run (\d+))?\] /#),
      let line = text.firstMatch(of: #/\n\(timer (\S+?)(?:[:;] [^\n]*)?\)$/#), head.range.upperBound <= line.range.lowerBound
    else { return nil }
    let body = String(text[head.range.upperBound..<line.range.lowerBound])
    return AgentNotice(
      kind: .timer, label: "Timer", state: head.1.map { "run \($0)" } ?? "fired", summary: firstLine(body), body: body,
      markdown: true, hint: String(line.0.dropFirst()))
  }

  private static func reminder(_ text: String) -> AgentNotice? {
    let head = "[Plain-text question] "
    guard text.hasPrefix(head + "Your last message ends with a question to the user in plain text.") else { return nil }
    return AgentNotice(
      kind: .reminder, label: "Smith", state: "reminder", tone: .muted, summary: "Ask the question with ask_user",
      body: String(text.dropFirst(head.count)))
  }
}
