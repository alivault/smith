import Foundation

/// The Agent panel state of an agent (`/api/agent/extensions`): what it
/// keeps besides its transcript. The web reads the same state
/// (`apps/smith/src/features/smith/agent/*`). Each part decodes on its own,
/// so one part that changes shape does not hide the others.
nonisolated struct AgentPanelState: Decodable, Sendable, Equatable {
  var profile: String?
  var scratch: [ScratchOutput] = []
  var instructionPaths: [String] = []
  var linearIssue: LinearLink?
  var todo: [TodoItem] = []
  var jobs: [AgentJob] = []
  var timers: [AgentTimer] = []
  var subagents: [Subagent] = []
  /// The agent's browser: its pages (saved, also while it is closed).
  var browser: AgentBrowserState?
  /// The questions that wait; a browser handoff has `browser`.
  var questions: [PendingQuestion] = []

  init(
    todo: [TodoItem] = [], jobs: [AgentJob] = [], timers: [AgentTimer] = [], subagents: [Subagent] = [],
    browser: AgentBrowserState? = nil, questions: [PendingQuestion] = []
  ) {
    self.todo = todo
    self.jobs = jobs
    self.timers = timers
    self.subagents = subagents
    self.browser = browser
    self.questions = questions
  }

  private enum CodingKeys: String, CodingKey {
    case todo, jobs, timers, subagents, browser, questions, profile, scratch, instructions, agent
  }
  private struct Info: Decodable { var linearIssue: LinearLink? }
  private struct Instructions: Decodable {
    struct File: Decodable { var path: String }
    var files: [File]
  }
  private struct Todo: Decodable { var items: [Lenient<TodoItem>]? }

  init(from decoder: any Decoder) throws {
    let container = try decoder.container(keyedBy: CodingKeys.self)
    profile = try? container.decode(String.self, forKey: .profile)
    scratch = ((try? container.decode([Lenient<ScratchOutput>].self, forKey: .scratch)) ?? []).compactMap(\.value)
    instructionPaths = (try? container.decode(Instructions.self, forKey: .instructions).files.map(\.path)) ?? []
    linearIssue = try? container.decode(Info.self, forKey: .agent).linearIssue
    todo = ((try? container.decodeIfPresent(Todo.self, forKey: .todo))?.items ?? []).compactMap(\.value)
    jobs = ((try? container.decodeIfPresent([Lenient<AgentJob>].self, forKey: .jobs)) ?? []).compactMap(\.value)
    timers = ((try? container.decodeIfPresent([Lenient<AgentTimer>].self, forKey: .timers)) ?? []).compactMap(\.value)
    subagents =
      ((try? container.decodeIfPresent([Lenient<Subagent>].self, forKey: .subagents)) ?? []).compactMap(\.value)
    browser = try? container.decodeIfPresent(AgentBrowserState.self, forKey: .browser)
    questions =
      ((try? container.decodeIfPresent([Lenient<PendingQuestion>].self, forKey: .questions)) ?? []).compactMap(\.value)
  }

  var isEmpty: Bool { todo.isEmpty && jobs.isEmpty && timers.isEmpty && subagents.isEmpty && !showsBrowser }

  /// The browser handoff that waits, if any.
  var browserHandoff: PendingQuestion? { questions.first(where: \.browser) }
  /// The Agent tab shows its Browser section: pages, or a handoff.
  var showsBrowser: Bool { !(browser?.tabs.isEmpty ?? true) || browserHandoff != nil }
  var runningJobs: [AgentJob] { jobs.filter(\.isRunning) }
  var pendingTimers: [AgentTimer] { timers.filter { $0.status == .pending } }
  var workingSubagents: [Subagent] { subagents.filter { $0.busy || $0.needsInput } }

  /// True when something runs: a job, or a subagent that works or waits.
  var isBusy: Bool { !runningJobs.isEmpty || !workingSubagents.isEmpty }

  /// One short line for the More menu, such as "2 jobs running".
  var activity: String? {
    var parts: [String] = []
    let jobs = runningJobs.count
    if jobs > 0 { parts.append(jobs == 1 ? "1 job running" : "\(jobs) jobs running") }
    let working = workingSubagents.count
    if working > 0 { parts.append(working == 1 ? "1 subagent working" : "\(working) subagents working") }
    if parts.isEmpty {
      let timers = pendingTimers.count
      if timers > 0 { parts.append(timers == 1 ? "1 timer or watch" : "\(timers) timers and watches") }
    }
    if parts.isEmpty, !todo.isEmpty {
      parts.append("\(todo.filter { $0.status == .done }.count) of \(todo.count) done")
    }
    return parts.isEmpty ? nil : parts.joined(separator: ", ")
  }
}

/// A value that decodes to nil instead of failing.
nonisolated struct Lenient<Value: Decodable & Sendable>: Decodable, Sendable {
  var value: Value?
  init(from decoder: any Decoder) throws { value = try? Value(from: decoder) }
}

nonisolated struct TodoItem: Decodable, Sendable, Equatable, Identifiable {
  enum Status: String, Decodable, Sendable, CaseIterable {
    case pending, active, done, blocked

    /// The web's `STATUS_LABEL`.
    var label: String {
      switch self {
      case .pending: "To do"
      case .active: "In progress"
      case .done: "Done"
      case .blocked: "Blocked"
      }
    }

    var symbol: Icon {
      switch self {
      case .pending: .notStarted
      case .active: .active
      case .done: .done
      case .blocked: .blocked
      }
    }
  }
  var id: String
  var text: String
  var status: Status
  var note: String?

  init(id: String, text: String, status: Status, note: String? = nil) {
    self.id = id
    self.text = text
    self.status = status
    self.note = note
  }

  private enum CodingKeys: String, CodingKey { case id, text, status, note }

  init(from decoder: any Decoder) throws {
    let container = try decoder.container(keyedBy: CodingKeys.self)
    id = try container.decode(String.self, forKey: .id)
    text = try container.decode(String.self, forKey: .text)
    status = (try? container.decode(Status.self, forKey: .status)) ?? .pending
    note = try container.decodeIfPresent(String.self, forKey: .note)
  }
}

/// A change of the plan by the user (`POST /api/agent/todo`).
nonisolated enum TodoChange: Sendable, Equatable {
  case update(id: String, status: TodoItem.Status? = nil, text: String? = nil, note: String? = nil)
  case add(text: String)
  case remove(id: String)
  case clearDone

  var body: [String: JSONValue] {
    switch self {
    case .update(let id, let status, let text, let note):
      var body: [String: JSONValue] = ["op": .string("update"), "id": .string(id)]
      if let status { body["status"] = .string(status.rawValue) }
      if let text { body["text"] = .string(text) }
      if let note { body["note"] = .string(note) }
      return body
    case .add(let text): return ["op": .string("add"), "text": .string(text)]
    case .remove(let id): return ["op": .string("remove"), "id": .string(id)]
    case .clearDone: return ["op": .string("clear"), "scope": .string("done")]
    }
  }

  /// The change applied here at once, as the server does it (`applyTodo`).
  func applied(to items: [TodoItem]) -> [TodoItem] {
    switch self {
    case .update(let id, let status, let text, let note):
      return items.map { item in
        var item = item
        if item.id == id {
          if let status { item.status = status }
          if let text = text?.trimmingCharacters(in: .whitespacesAndNewlines), !text.isEmpty { item.text = text }
          if let note {
            let note = note.trimmingCharacters(in: .whitespacesAndNewlines)
            item.note = note.isEmpty ? nil : note
          }
        } else if status == .active && item.status == .active {
          // One item is active at a time.
          item.status = .pending
        }
        return item
      }
    case .add(let text):
      let text = text.trimmingCharacters(in: .whitespacesAndNewlines)
      guard !text.isEmpty else { return items }
      return items + [TodoItem(id: "pending-\(UUID().uuidString)", text: text, status: .pending)]
    case .remove(let id):
      return items.filter { $0.id != id }
    case .clearDone:
      return items.filter { $0.status != .done }
    }
  }
}

nonisolated struct AgentJob: Decodable, Sendable, Equatable, Identifiable {
  enum Status: String, Decodable, Sendable { case running, exited, stopped, lost, failed }
  struct Waiting: Decodable, Sendable, Equatable {
    var prompt: String?
    /// The job waits for a password (its echo is off).
    var secret: Bool?
  }
  struct Focus: Decodable, Sendable, Equatable { var prompt: String? }

  var id: String
  var name: String
  var command: String
  var status: Status
  var exitCode: Int?
  /// Milliseconds since 1970.
  var startedAt: Double?
  var endedAt: Double?
  var waiting: Waiting?
  /// The agent asked the user to type into the job.
  var focus: Focus?
  /// The tool call that started the job.
  var callId: String?

  var isRunning: Bool { status == .running }
  var started: Date? { startedAt.map { Date(timeIntervalSince1970: $0 / 1000) } }
  var ended: Date? { endedAt.map { Date(timeIntervalSince1970: $0 / 1000) } }

  /// "Running", "Exited with 0", "Failed (exit 1)", "Stopped".
  var stateText: String {
    switch status {
    case .running: waiting != nil ? "Waits for input" : "Running"
    case .exited: exitCode.map { $0 == 0 ? "Done" : "Failed with exit code \($0)" } ?? "Done"
    case .stopped: "Stopped"
    case .lost: "Lost"
    case .failed: exitCode.map { "Failed with exit code \($0)" } ?? "Failed"
    }
  }

  var succeeded: Bool { status == .exited && (exitCode ?? 0) == 0 }
}

nonisolated struct AgentTimer: Decodable, Sendable, Equatable, Identifiable {
  enum Kind: String, Decodable, Sendable { case timer, watch }
  enum Status: String, Decodable, Sendable { case pending, done, cancelled, failed }

  var id: String
  var kind: Kind
  var label: String
  var message: String?
  var status: Status
  var nextAt: Double?
  var every: String?
  var cron: String?
  var timeoutAt: Double?
  var runs: Int?
  var lastOutput: String?

  var next: Date? { nextAt.map { Date(timeIntervalSince1970: $0 / 1000) } }

  /// "Fires in 2 hr", "Next check in 20 sec", "Done".
  func timeText(now: Date) -> String {
    switch status {
    case .done: return "Done"
    case .cancelled: return "Cancelled"
    case .failed: return "Timed out"
    case .pending:
      guard let next, next > now else { return kind == .watch ? "Checks now" : "Due now" }
      let left = next.formatted(.relative(presentation: .numeric, unitsStyle: .abbreviated))
      return kind == .watch ? "Next check \(left)" : "Fires \(left)"
    }
  }
}

nonisolated struct Subagent: Decodable, Sendable, Equatable, Identifiable {
  var id: String
  var title: String?
  var busy: Bool
  var needsInput: Bool
  var unread: Bool
  var waiting: String?
  var lastMessagePreview: String?
  /// When it last wrote, in epoch ms: the web's "Done" (its dot).
  var lastMessageAt: Double?

  private enum CodingKeys: String, CodingKey {
    case id, title, busy, needsInput, unread, waiting, lastMessagePreview, lastMessageAt
  }

  init(
    id: String, title: String?, busy: Bool = false, needsInput: Bool = false, unread: Bool = false,
    waiting: String? = nil, lastMessagePreview: String? = nil
  ) {
    self.id = id
    self.title = title
    self.busy = busy
    self.needsInput = needsInput
    self.unread = unread
    self.waiting = waiting
    self.lastMessagePreview = lastMessagePreview
  }

  init(from decoder: any Decoder) throws {
    let container = try decoder.container(keyedBy: CodingKeys.self)
    id = try container.decode(String.self, forKey: .id)
    title = try container.decodeIfPresent(String.self, forKey: .title)
    busy = (try? container.decodeIfPresent(Bool.self, forKey: .busy)) ?? false
    needsInput = (try? container.decodeIfPresent(Bool.self, forKey: .needsInput)) ?? false
    unread = (try? container.decodeIfPresent(Bool.self, forKey: .unread)) ?? false
    // `waiting` is text in some versions and an object in others.
    waiting = try? container.decodeIfPresent(String.self, forKey: .waiting)
    lastMessagePreview = try? container.decodeIfPresent(String.self, forKey: .lastMessagePreview)
    lastMessageAt = try? container.decodeIfPresent(Double.self, forKey: .lastMessageAt)
  }

  var path: String { "smith:\(id)" }
}
