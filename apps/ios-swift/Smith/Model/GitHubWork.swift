import Foundation

/// Issue and PR summaries share the list fields. Detail endpoints add the
/// conversation, and (for PRs) reviews, checks, and changed files.
nonisolated struct GHItem: Decodable, Identifiable {
  let number: Int
  let title, state, author, updatedAt, url: String
  let commentCount: Int
  let labels: [GHLabel]
  let stateReason, createdAt, body: String?
  let comments: [GHComment]?
  let assignees, reviewRequests: [String]?
  let headRefName, baseRefName, reviewDecision, mergeable, mergeStateStatus: String?
  let isDraft, isCrossRepository: Bool?
  let headRepositoryOwner, headRepository: String?
  let checks: Checks?
  let checkRuns: [GHCheck]?
  let threads: [GHThread]?
  let reviews: [Review]?
  let files: [File]?
  let additions, deletions, changedFiles: Int?

  var id: Int { number }
  var open: Bool { state == "OPEN" }
  var pr: Bool { headRefName != nil }
  var status: String {
    if open && isDraft == true { return "Draft" }
    if !pr && state == "CLOSED" { return stateReason == "NOT_PLANNED" ? "Not planned" : "Completed" }
    return state.capitalized
  }
  var branches: String { "\(headRefName ?? "") → \(baseRefName ?? "")" }
  var failed: [GHCheck] { (checkRuns ?? []).filter { $0.failed } }
  var unresolved: [GHThread] { (threads ?? []).filter { !$0.isResolved } }
  var reference: String { "#\(number) \(title)" }

  struct Checks: Decodable {
    let state: String
    let passed, failed, pending, skipped: Int
    var summary: String {
      [(passed, "passed"), (failed, "failed"), (pending, "pending"), (skipped, "skipped")]
        .compactMap { $0.0 > 0 ? "\($0.0) \($0.1)" : nil }.joined(separator: " · ")
    }
  }
  struct Review: Decodable, Identifiable {
    let id, author, state, body, submittedAt: String
  }
  struct File: Decodable, Identifiable {
    let path, changeType: String
    let additions, deletions: Int
    var id: String { path }
  }
}

nonisolated struct GHLabel: Decodable, Identifiable {
  let name, color: String
  let description: String?
  var id: String { name }
}

nonisolated struct GHComment: Decodable, Identifiable {
  let id, author, body, createdAt, url: String
}

nonisolated struct GHCheck: Decodable {
  let name, bucket, state, link, workflow, description, startedAt, completedAt: String
  let runId: String?
  var failed: Bool { bucket == "fail" || bucket == "cancel" }
}

nonisolated struct GHThread: Decodable, Identifiable {
  let id, path, diffHunk: String
  let line, startLine: Int?
  let isResolved, isOutdated: Bool
  let comments: [GHComment]
  var location: String {
    path + (line.map { ":" + (startLine.map { "\($0)–" } ?? "") + String($0) } ?? "")
  }
}

nonisolated struct GHReviewDraft: Codable, Equatable {
  var body = ""
  var comments: [Line] = []
  struct Line: Codable, Equatable, Identifiable {
    var id = UUID()
    let path, side: String
    let line: Int
    var body = ""
    var startLine: Int?
    var location: String {
      path + ":" + (startLine.map { "\($0)–" } ?? "") + "\(line) · \(side.capitalized)"
    }
    var json: JSONValue {
      var fields: [String: JSONValue] = [
        "path": .string(path), "side": .string(side), "line": .number(Double(line)), "body": .string(body),
      ]
      if let startLine, startLine < line {
        fields["startLine"] = .number(Double(startLine))
        fields["startSide"] = .string(side)
      }
      return .object(fields)
    }
  }
}

nonisolated struct GHCreateInfo: Decodable {
  let branch, defaultBranch, upstream, reason: String
  let ahead: Int
  let bases: [String]
  let openPr: Int?
}

nonisolated struct GHMergeInfo: Decodable {
  let allowed: [String]
  let defaultMethod, state, mergeable, mergeStateStatus, squashTitle, squashBody, headRefName: String
  let isDraft, canAdmin: Bool
}

nonisolated struct GHCheckoutInfo: Decodable {
  let root, current, branch, worktree: String
  let dirty: Bool
}

nonisolated struct GHAgent: Decodable, Identifiable {
  let id, title: String
  let busy: Bool?
}

nonisolated struct GHCleanup: Decodable {
  let info: Info
  let keepLocalReason, keepBranchReason: String
  let agents: [GHAgent]
  struct Info: Decodable {
    let branch: String
    let isCrossRepository: Bool
    let remoteBranch: Remote
    let localBranch: Local
    let worktrees: [Tree]
    struct Remote: Decodable { let exists, matchesPr: Bool }
    struct Local: Decodable { let exists: Bool }
    struct Tree: Decodable {
      let path: String
      let main, dirty: Bool
    }
  }
}

nonisolated struct GHPeople: Decodable {
  let viewer: String
  let assignable, suggested: [Person]
  struct Person: Decodable { let login, name: String }
}

nonisolated struct GHWake: Decodable {
  let number: Int
  let events: Events
  struct Events: Decodable {
    var ci = false, comments = false, state = false
  }
}

nonisolated struct GitHubChange: Decodable, Sendable {
  let root: String
  let cwds: [String]
  let wake: String?

  func includes(_ cwd: String) -> Bool {
    cwds.contains(cwd) || (!root.isEmpty && (cwd == root || cwd.hasPrefix(root + "/")))
  }
}

nonisolated struct GHWork {
  let api: AgentAPI
  let cwd: String

  func get<T: Decodable>(_ route: String, _ number: Int? = nil, query: [(String, String)] = []) async throws -> T {
    var params = [("context", api.context), ("cwd", cwd)] + query
    if let number { params.append(("number", String(number))) }
    return try await api.client.get("/api/gh-" + route, params, timeout: 75)
  }

  func post<T: Decodable>(_ route: String, _ number: Int? = nil, _ fields: [String: JSONValue] = [:], as: T.Type)
    async throws -> T
  {
    var body = fields
    body["cwd"] = .string(cwd)
    if let number { body["number"] = .number(Double(number)) }
    // A worktree can take multiple 120 s fetch/checkout steps. Never replay a write.
    let timeout: TimeInterval = route == "watch/view" ? 20 : 600
    return try await api.client.post(
      "/api/gh-" + route, body, query: [("context", api.context)], timeout: timeout, as: T.self)
  }

  func write(_ route: String, _ number: Int? = nil, _ fields: [String: JSONValue] = [:]) async throws {
    _ = try await post(route, number, fields, as: SmithClient.OK.self)
  }

  struct Merge: Decodable {
    let state: String
    let merged: Bool
  }
  struct Checkout: Decodable {
    let branch: String
    let note, agentId: String?
  }

  // A lost response, including an invalid success body, does not imply a failed write.
  private func uncertain(_ error: APIError) -> Bool {
    error.status < 400 || error.status == 408 || error.status >= 500
  }

  func merge(_ number: Int, fields: [String: JSONValue]) async throws -> Merge {
    do {
      return try await post("pr/merge", number, fields, as: Merge.self)
    } catch let error as APIError where uncertain(error) {
      struct Result: Decodable { let info: GHMergeInfo }
      let result: Result? = try? await get("pr/merge-info", number)
      let state = result?.info.state ?? "unknown"
      return Merge(state: state, merged: state == "MERGED")
    }
  }

  func checkout(_ number: Int, mode: String, branch: String) async throws -> Checkout? {
    do {
      return try await post("pr/checkout", number, ["mode": .string(mode)], as: Checkout.self)
    } catch let error as APIError where uncertain(error) {
      struct Result: Decodable { let info: GHCheckoutInfo }
      let result: Result? = try? await get("pr/checkout-info", number)
      guard let info = result?.info, info.branch == branch else { return nil }
      if mode == "switch", info.current == branch {
        return Checkout(branch: branch, note: nil, agentId: nil)
      }
      guard mode == "worktree", !info.worktree.isEmpty else { return nil }
      return Checkout(branch: branch, note: "Worktree: \(info.worktree). Check the agent list for the new agent.", agentId: nil)
    }
  }

  func items(pr: Bool, filter: String, label: String, search: String) async throws -> [GHItem] {
    let query = [("search", search), (pr ? "filter" : "state", filter)]
    if pr {
      struct Result: Decodable { let prs: [GHItem] }
      let result: Result = try await get("prs", query: query)
      return result.prs
    }
    struct Result: Decodable { let issues: [GHItem] }
    let result: Result = try await get("issues", query: query + [("label", label)])
    return result.issues
  }

  func item(pr: Bool, number: Int) async throws -> GHItem {
    if pr {
      struct Result: Decodable { let pr: GHItem }
      let result: Result = try await get("pr", number)
      return result.pr
    }
    struct Result: Decodable { let issue: GHItem }
    let result: Result = try await get("issue", number)
    return result.issue
  }

  func labels() async throws -> [GHLabel] {
    struct Result: Decodable { let labels: [GHLabel] }
    let result: Result = try await get("labels")
    return result.labels
  }

  func log(_ number: Int, check: GHCheck) async throws -> GitHubJobLog {
    struct Result: Decodable { let check: GitHubJobLog }
    let result: Result = try await get("pr/check-log", number, query: [("check", check.name)])
    return result.check
  }

  func agents(_ pr: GHItem) async throws -> [GHAgent] {
    struct Result: Decodable { let agents: [GHAgent] }
    let branch = pr.headRefName ?? ""
    let result: Result = try await get("branch-agents", query: [("branches", "\(branch),pr-\(pr.number)-\(branch)")])
    return result.agents
  }

  /// Git uses the new path for renames and /dev/null for deletions.
  /// Parse only the header, never source lines starting with +++ or ---.
  static func splitPatch(_ patch: String) -> [String: String] {
    var result: [String: String] = [:]
    let parts = ("\n" + patch).components(separatedBy: "\ndiff --git ")
    for part in parts.dropFirst() {
      var name: String?
      for line in part.split(separator: "\n") {
        if line.hasPrefix("@@") { break }
        if line.hasPrefix("--- ") || line.hasPrefix("+++ ") {
          let path = unquote(String(line.dropFirst(4)).trimmingCharacters(in: .whitespaces))
          if path != "/dev/null" { name = String(path.dropFirst(2)) }
        } else if line.hasPrefix("rename to ") {
          name = unquote(String(line.dropFirst(10)))
        }
      }
      if let name { result[name] = "diff --git " + part }
    }
    return result
  }

  private static func unquote(_ path: String) -> String {
    guard path.first == "\"", path.last == "\"" else { return path }
    var input = path.dropFirst().dropLast().utf8[...]
    var bytes: [UInt8] = []
    while let byte = input.popFirst() {
      if byte == 92, let next = input.popFirst() {
        if (48...55).contains(next), input.count >= 2,
          let value = UInt8(String(decoding: [next] + input.prefix(2), as: UTF8.self), radix: 8)
        {
          bytes.append(value)
          input = input.dropFirst(2)
        } else {
          bytes.append([110: 10, 116: 9, 114: 13][next] ?? next)
        }
      } else {
        bytes.append(byte)
      }
    }
    return String(decoding: bytes, as: UTF8.self)
  }

  var draftPrefix: String { "smith.review:\(api.client.base):\(api.client.machine):\(cwd):" }
}

extension JSONValue {
  static func ghStrings(_ strings: Set<String>) -> JSONValue { .array(strings.sorted().map(JSONValue.string)) }
}
