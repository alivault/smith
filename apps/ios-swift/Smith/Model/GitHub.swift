import Foundation

// Repository and Actions models. Issues and pull requests are in GitHubWork.swift.

/// The folder's GitHub repository, or why there is none (`GhRepo`).
nonisolated struct GitHubRepo: Decodable, Sendable, Equatable {
  var available: Bool
  var nameWithOwner: String?
  var url: String?
  var reason: String?
  var defaultBranch: String?
  var issuesEnabled: Bool?
  var viewerLogin: String?
  var viewerCanWrite: Bool?
  var openIssues: Int?
  var openPullRequests: Int?
}

/// A workflow run (`GhRun`); with `jobs` for one run (`GhRunDetail`).
nonisolated struct GitHubRun: Decodable, Sendable, Hashable, Identifiable {
  var databaseId: Int
  var name: String
  var displayTitle: String
  var status: String
  var conclusion: String
  var event: String
  var headBranch: String
  var headSha: String
  var createdAt: String
  var updatedAt: String
  var url: String
  var workflowName: String
  var attempt: Int?
  var jobs: [GitHubJob]?

  var id: Int { databaseId }
  var state: RunState { RunState(status: status, conclusion: conclusion) }
  var created: Date? { try? Date(createdAt, strategy: .iso8601) }

  private enum CodingKeys: String, CodingKey {
    case databaseId, name, displayTitle, status, conclusion, event, headBranch, headSha, createdAt, updatedAt, url,
      workflowName, attempt, jobs
  }

  init(from decoder: any Decoder) throws {
    let c = try decoder.container(keyedBy: CodingKeys.self)
    databaseId = try c.decode(Int.self, forKey: .databaseId)
    func text(_ key: CodingKeys) -> String { (try? c.decode(String.self, forKey: key)) ?? "" }
    name = text(.name)
    displayTitle = text(.displayTitle)
    status = text(.status)
    conclusion = text(.conclusion)
    event = text(.event)
    headBranch = text(.headBranch)
    headSha = text(.headSha)
    createdAt = text(.createdAt)
    updatedAt = text(.updatedAt)
    url = text(.url)
    workflowName = text(.workflowName)
    attempt = try? c.decodeIfPresent(Int.self, forKey: .attempt)
    jobs = try? c.decodeIfPresent([GitHubJob].self, forKey: .jobs)
  }

  /// The web's `eventTitle`.
  var eventTitle: String {
    let titles = [
      "push": "Push", "pull_request": "Pull request", "pull_request_target": "Pull request",
      "workflow_dispatch": "Manual", "schedule": "Schedule", "release": "Release", "merge_group": "Merge queue",
      "workflow_run": "Workflow run", "repository_dispatch": "Dispatch",
    ]
    return titles[event] ?? event.replacingOccurrences(of: "_", with: " ")
  }

  /// Running and queued runs first, then the newest (`sortRuns`).
  static func sorted(_ runs: [GitHubRun]) -> [GitHubRun] {
    runs.sorted { a, b in
      if a.state.isActive != b.state.isActive { return a.state.isActive }
      let ta = a.created ?? .distantPast
      let tb = b.created ?? .distantPast
      if ta != tb { return ta > tb }
      return a.databaseId > b.databaseId
    }
  }
}

nonisolated struct GitHubJob: Decodable, Sendable, Hashable, Identifiable {
  var databaseId: Int
  var name: String
  var status: String
  var conclusion: String
  var startedAt: String
  var completedAt: String
  var url: String
  var steps: [GitHubStep]

  var id: Int { databaseId }
  var state: RunState { RunState(status: status, conclusion: conclusion) }

  private enum CodingKeys: String, CodingKey {
    case databaseId, name, status, conclusion, startedAt, completedAt, url, steps
  }

  init(from decoder: any Decoder) throws {
    let c = try decoder.container(keyedBy: CodingKeys.self)
    databaseId = try c.decode(Int.self, forKey: .databaseId)
    func text(_ key: CodingKeys) -> String { (try? c.decode(String.self, forKey: key)) ?? "" }
    name = text(.name)
    status = text(.status)
    conclusion = text(.conclusion)
    startedAt = text(.startedAt)
    completedAt = text(.completedAt)
    url = text(.url)
    steps = (try? c.decode([GitHubStep].self, forKey: .steps)) ?? []
  }
}

nonisolated struct GitHubStep: Decodable, Sendable, Hashable, Identifiable {
  var number: Int
  var name: String
  var status: String
  var conclusion: String
  var startedAt: String
  var completedAt: String

  var id: Int { number }
  var state: RunState { RunState(status: status, conclusion: conclusion) }
}

/// A failed job's log (`GhCheckLog`): the text, or only a link.
nonisolated struct GitHubJobLog: Decodable, Sendable, Equatable {
  var kind: String
  var name: String
  var link: String
  var log: String?
  var truncated: Bool?
}

/// One state of a run, job, or step (`runState` on the web).
nonisolated enum RunState: Sendable, Hashable {
  case queued, running, success, failure, cancelled, skipped

  init(status: String, conclusion: String) {
    let status = status.lowercased()
    let conclusion = conclusion.lowercased()
    if status != "completed" {
      if status == "in_progress" {
        self = .running
      } else {
        self = conclusion.isEmpty ? .queued : RunState(conclusion: conclusion)
      }
      return
    }
    self = RunState(conclusion: conclusion)
  }

  private init(conclusion: String) {
    switch conclusion {
    case "success": self = .success
    case "failure", "timed_out", "startup_failure", "action_required": self = .failure
    case "cancelled": self = .cancelled
    case "skipped", "neutral", "stale": self = .skipped
    default: self = conclusion.isEmpty ? .queued : .success
    }
  }

  /// Queued or running: it can still change, and it can be cancelled.
  var isActive: Bool { self == .queued || self == .running }

  var title: String {
    switch self {
    case .queued: "Queued"
    case .running: "In progress"
    case .success: "Succeeded"
    case .failure: "Failed"
    case .cancelled: "Cancelled"
    case .skipped: "Skipped"
    }
  }

  /// "45s", "3m 12s", or "1h 4m" (`formatDuration`); empty without a start.
  static func duration(_ startedAt: String, _ completedAt: String, now: Date = .now) -> String {
    guard let start = try? Date(startedAt, strategy: .iso8601), start.timeIntervalSince1970 > 0 else { return "" }
    let end = (try? Date(completedAt, strategy: .iso8601)).flatMap { $0.timeIntervalSince1970 > 0 ? $0 : nil } ?? now
    let seconds = max(0, Int((end.timeIntervalSince(start)).rounded()))
    if seconds < 60 { return "\(seconds)s" }
    let minutes = seconds / 60
    if minutes < 60 { return "\(minutes)m \(seconds % 60)s" }
    return "\(minutes / 60)h \(minutes % 60)m"
  }
}

extension AgentAPI {
  private func ghQuery(_ cwd: String, _ more: [(String, String)] = []) -> [(String, String)] {
    [("context", context), ("cwd", cwd)] + more
  }

  func gitHubRepo(cwd: String) async throws -> GitHubRepo {
    struct Result: Decodable { var repo: GitHubRepo }
    let result: Result = try await client.get("/api/gh-repo", ghQuery(cwd))
    return result.repo
  }

  /// The runs of one branch, or of all branches with no branch (30, as the web).
  func gitHubRuns(cwd: String, branch: String?) async throws -> [GitHubRun] {
    struct Result: Decodable { var runs: [GitHubRun] }
    var more = [("limit", "30")]
    if let branch, !branch.isEmpty { more.append(("branch", branch)) }
    let result: Result = try await client.get("/api/github/runs", ghQuery(cwd, more))
    return result.runs
  }

  func gitHubRun(cwd: String, id: Int) async throws -> GitHubRun {
    struct Result: Decodable { var run: GitHubRun }
    let result: Result = try await client.get("/api/github/runs/\(id)", ghQuery(cwd))
    return result.run
  }

  func gitHubJobLog(cwd: String, run: Int, job: Int) async throws -> GitHubJobLog {
    struct Result: Decodable { var check: GitHubJobLog }
    // The server allows 60 seconds to download a log.
    let result: Result = try await client.get(
      "/api/github/runs/\(run)/log", ghQuery(cwd, [("job", String(job))]), timeout: 75)
    return result.check
  }

  func gitHubRerun(cwd: String, run: Int, failedOnly: Bool) async throws {
    _ = try await client.post(
      "/api/github/runs/\(run)/rerun", ["cwd": .string(cwd), "failedOnly": .bool(failedOnly)],
      query: [("context", context)], timeout: 75, as: SmithClient.OK.self)
  }

  func gitHubCancel(cwd: String, run: Int) async throws {
    _ = try await client.post(
      "/api/github/runs/\(run)/cancel", ["cwd": .string(cwd)], query: [("context", context)],
      timeout: 75, as: SmithClient.OK.self)
  }
}
