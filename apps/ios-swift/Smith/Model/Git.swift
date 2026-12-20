import Foundation

// The Changes tab's data and actions: the web's git routes
// (`/api/git-status`, `/api/git-changes`, `/api/git-review`,
// `/api/git-commit-*`, and the writes: stage, discard, commit, push, pull,
// checkout, and the commit actions of History).

/// The branch line (`GitStatusSummary` on the web).
nonisolated struct GitStatus: Decodable, Sendable, Equatable {
  var branch: String?
  var detached: Bool
  var revision: String?
  var dirty: Bool
  var changedFileCount: Int
  var ahead: Int
  var behind: Int

  private enum CodingKeys: String, CodingKey {
    case branch, detached, revision, dirty, changedFileCount, ahead, behind
  }

  init(from decoder: any Decoder) throws {
    let c = try decoder.container(keyedBy: CodingKeys.self)
    branch = try c.decodeIfPresent(String.self, forKey: .branch)
    detached = (try? c.decode(Bool.self, forKey: .detached)) ?? false
    revision = try c.decodeIfPresent(String.self, forKey: .revision)
    dirty = (try? c.decode(Bool.self, forKey: .dirty)) ?? false
    changedFileCount = (try? c.decode(Int.self, forKey: .changedFileCount)) ?? 0
    ahead = (try? c.decode(Int.self, forKey: .ahead)) ?? 0
    behind = (try? c.decode(Int.self, forKey: .behind)) ?? 0
  }

  /// The name for the branch line: the branch, else "detached <revision>".
  var name: String {
    if detached { return revision.map { "detached \($0)" } ?? "detached" }
    return branch ?? ""
  }

  /// As the web's `getGitChangedFileCount`.
  var changedFiles: Int { changedFileCount > 0 ? changedFileCount : dirty ? 1 : 0 }
}

/// A changed file of the work tree, or a file of a commit.
nonisolated struct GitFile: Decodable, Sendable, Hashable, Identifiable {
  var status: String
  var path: String
  var previousPath: String?
  var linesAdded: Int?
  var linesDeleted: Int?
  var sizeBytes: Int?

  var id: String { path }
  var name: String { (path as NSString).lastPathComponent }
  var folder: String {
    let folder = (path as NSString).deletingLastPathComponent
    return folder
  }
  var added: Int { max(0, linesAdded ?? 0) }
  var deleted: Int { max(0, linesDeleted ?? 0) }

  private var letters: (index: Character, worktree: Character) {
    let characters = Array(status.padding(toLength: 2, withPad: " ", startingAt: 0).prefix(2))
    return (characters[0], characters[1])
  }

  /// The web's `gitFileCanStage`: a change in the work tree, or untracked.
  var canStage: Bool { letters.worktree != " " || letters.index == "?" }
  /// The web's `gitFileCanUnstage`: a staged change.
  var canUnstage: Bool { letters.index != " " && letters.index != "?" }
}

/// A local branch (`GitLocalBranch` on the web).
nonisolated struct GitLocalBranch: Decodable, Sendable, Hashable, Identifiable {
  var name: String
  var current: Bool
  var upstream: String?
  var ahead: Int
  var behind: Int
  var upstreamGone: Bool
  var hash: String?
  var subject: String?
  var relativeDate: String?

  var id: String { name }

  private enum CodingKeys: String, CodingKey {
    case name, current, upstream, ahead, behind, upstreamGone, hash, subject, relativeDate
  }

  init(name: String, current: Bool, ahead: Int = 0, behind: Int = 0, hash: String? = nil) {
    self.name = name
    self.current = current
    self.ahead = ahead
    self.behind = behind
    upstreamGone = false
    self.hash = hash
  }

  init(from decoder: any Decoder) throws {
    let c = try decoder.container(keyedBy: CodingKeys.self)
    name = try c.decode(String.self, forKey: .name)
    current = (try? c.decode(Bool.self, forKey: .current)) ?? false
    upstream = try? c.decodeIfPresent(String.self, forKey: .upstream)
    ahead = (try? c.decode(Int.self, forKey: .ahead)) ?? 0
    behind = (try? c.decode(Int.self, forKey: .behind)) ?? 0
    upstreamGone = (try? c.decode(Bool.self, forKey: .upstreamGone)) ?? false
    hash = try? c.decodeIfPresent(String.self, forKey: .hash)
    subject = try? c.decodeIfPresent(String.self, forKey: .subject)
    relativeDate = try? c.decodeIfPresent(String.self, forKey: .relativeDate)
  }

  /// The web's `gitLocalBranchTrackText`: "↓1 ↑2", "synced", "gone", or
  /// empty without an upstream.
  var trackText: String {
    guard upstream != nil else { return "" }
    if upstreamGone { return "gone" }
    if ahead > 0 && behind > 0 { return "↓\(behind) ↑\(ahead)" }
    if behind > 0 { return "↓\(behind)" }
    if ahead > 0 { return "↑\(ahead)" }
    return "synced"
  }
}

/// A remote branch (`GitRemoteBranch` on the web): "origin/main".
nonisolated struct GitRemoteBranch: Decodable, Sendable, Hashable, Identifiable {
  var name: String
  var hash: String?
  var subject: String?
  var relativeDate: String?

  var id: String { name }

  /// The web's `gitRemoteBranchParts`.
  var parts: (remote: String, branch: String) {
    let value = name.trimmingCharacters(in: .whitespaces)
    guard let slash = value.firstIndex(of: "/"), slash != value.startIndex else { return ("", value) }
    return (String(value[..<slash]), String(value[value.index(after: slash)...]))
  }
}

/// What a git write answers (`GitActionResponse`).
nonisolated struct GitActionResult: Decodable, Sendable {
  var stdout: String?
  var stderr: String?
  var pushedCommitMessages: [String]?
  var message: String?

  /// The web's `formatPushedCommitMessages`: the subject, or "3 commits:
  /// a · b · c + 2 more"; nil without pushed commits.
  var pushedSummary: String? {
    let messages = (pushedCommitMessages ?? []).map { $0.trimmingCharacters(in: .whitespacesAndNewlines) }
      .filter { !$0.isEmpty }
    guard !messages.isEmpty else { return nil }
    if messages.count == 1 { return messages[0] }
    let shown = messages.prefix(3)
    let rest = messages.count - shown.count
    return "\(messages.count) commits: \(shown.joined(separator: " · "))\(rest > 0 ? " + \(rest) more" : "")"
  }
}

/// A generated commit message (`/api/git-commit-message`): from the model,
/// or the server's heuristic with the reason.
nonisolated struct GitGeneratedMessage: Decodable, Sendable {
  var message: String
  var source: String?
  var reason: String?
}

/// How History searches (`GitCommitSearchMode`).
nonisolated enum GitSearchMode: String, CaseIterable, Sendable, Identifiable {
  case message, code, author, file
  var id: Self { self }

  var title: String {
    switch self {
    case .message: "Message"
    case .code: "Code"
    case .author: "Author"
    case .file: "File"
    }
  }

  var prompt: String {
    switch self {
    case .message: "Search Messages"
    case .code: "Search Code Changes"
    case .author: "Search Authors"
    case .file: "Search a File’s History"
    }
  }
}

/// A commit action of History (`git-commit-action`), with its confirmation
/// as on the web.
nonisolated struct GitCommitActionRequest: Sendable, Identifiable, Hashable {
  var action: String
  var commit: String
  /// The text of the success notice ("Reverted commit").
  var label: String
  var tagName: String?
  var resetMode: String?
  var message: String?
  var title = ""
  var detail = ""
  var confirmLabel = ""
  var destructive = false

  var id: String { "\(action):\(commit):\(resetMode ?? "")" }
}

/// One row of the history (`parseGitCommitGraphLine` on the web).
nonisolated struct GitCommit: Sendable, Hashable, Identifiable {
  var hash: String
  var fullHash: String
  var author: String
  var email: String
  var relativeDate: String
  var fullDate: String
  var subject: String

  var id: String { fullHash.isEmpty ? hash : fullHash }

  var date: Date? {
    fullDate.isEmpty ? nil : (try? Date(fullDate, strategy: .iso8601))
  }

  /// A commit row of `/api/git-changes` (graph, hash, a tab, then fields
  /// split by U+001F); nil for a graph-only row.
  init?(line: String) {
    guard let tab = line.firstIndex(of: "\t") else { return nil }
    let lead = String(line[..<tab])
    let metadata = String(line[line.index(after: tab)...])
    let shortHash = lead.firstMatch(of: /([0-9a-fA-F]{5,40})$/).map { String($0.1) } ?? ""
    let fields = metadata.components(separatedBy: "\u{1F}")
    let isDate = { (value: String) in value.firstMatch(of: /^\d{4}-\d{2}-\d{2}T/) != nil }
    var email = ""
    var rest: [String]
    if fields.count >= 5 {
      fullHash = fields[0]
      author = fields[2]
      relativeDate = fields[3]
      let hasDate = isDate(fields[4])
      fullDate = hasDate ? fields[4] : ""
      rest = Array(fields.dropFirst(hasDate ? 5 : 4))
      // The email is a last field after the subject, in angle brackets.
      if rest.count > 1, let last = rest.last, let match = last.firstMatch(of: /^<([^<>\s]*)>$/) {
        email = String(match.1)
        rest.removeLast()
      }
    } else if fields.count >= 4 {
      fullHash = fields[0]
      author = fields[1]
      relativeDate = fields[2]
      let hasDate = isDate(fields[3])
      fullDate = hasDate ? fields[3] : ""
      rest = Array(fields.dropFirst(hasDate ? 4 : 3))
    } else {
      fullHash = shortHash
      author = ""
      relativeDate = ""
      fullDate = ""
      rest = [metadata]
    }
    // A last field after the subject is the stats.
    if rest.count > 1 { rest.removeLast() }
    self.email = email
    hash = shortHash.isEmpty ? String(fullHash.prefix(7)) : shortHash
    subject = rest.joined(separator: "\u{1F}").trimmingCharacters(in: .whitespaces)
  }

  /// "2 hours ago" as "2h" (`formatGitRelativeDateCompact`).
  var compactDate: String { Self.compact(relativeDate) }

  static func compact(_ relativeDate: String) -> String {
    let text = relativeDate.trimmingCharacters(in: .whitespaces).lowercased()
    guard let match = text.firstMatch(of: /(\d+)\s+(second|minute|hour|day|week|month|year)s?/) else {
      return text.replacingOccurrences(of: " ago", with: "")
    }
    let suffix: String
    switch match.2 {
    case "second": suffix = "s"
    case "minute": suffix = "m"
    case "hour": suffix = "h"
    case "day": suffix = "d"
    case "week": suffix = "w"
    case "month": suffix = "mo"
    default: suffix = "y"
    }
    return "\(match.1)\(suffix)"
  }
}

/// A commit author's avatar: the web's rules (`git-author.ts`).
nonisolated enum GitAuthor {
  /// The GitHub avatar of an email (a noreply email gives its user's).
  static func avatarURL(email: String, size: Int = 64) -> URL? {
    let value = email.trimmingCharacters(in: .whitespaces)
    guard value.contains("@") else { return nil }
    if let match = value.lowercased().firstMatch(
      of: /^(?:(\d+)\+)?([a-z\d](?:[a-z\d-]*[a-z\d])?(?:\[bot\])?)@users\.noreply\.github\.com$/)
    {
      if let id = match.1 { return URL(string: "https://avatars.githubusercontent.com/u/\(id)?s=\(size)") }
      let login = String(match.2).addingPercentEncoding(withAllowedCharacters: .urlPathAllowed) ?? ""
      return URL(string: "https://avatars.githubusercontent.com/\(login)?s=\(size)")
    }
    let encoded = value.addingPercentEncoding(withAllowedCharacters: .alphanumerics) ?? ""
    return URL(string: "https://avatars.githubusercontent.com/u/e?email=\(encoded)&s=\(size)")
  }

  /// One or two letters: the first letters of the first and last word.
  static func initials(name: String, email: String) -> String {
    let words = name.split(whereSeparator: { " ._-".contains($0) })
      .compactMap { $0.first(where: { $0.isLetter || $0.isNumber }) }
    if words.count > 1 { return "\(words[0])\(words[words.count - 1])".uppercased() }
    if let first = words.first { return String(first).uppercased() }
    return email.first(where: { $0.isLetter || $0.isNumber }).map { String($0).uppercased() } ?? "?"
  }

  static let colors: [UInt32] = [
    0x0284c7, 0xdb2777, 0x059669, 0xd97706, 0x7c3aed, 0x0d9488, 0x4f46e5, 0xe11d48, 0xea580c, 0x2563eb,
  ]

  /// The same email (or name) gives the same color (FNV-1a).
  static func color(name: String, email: String) -> UInt32 {
    let key = (email.trimmingCharacters(in: .whitespaces).isEmpty ? name : email).lowercased()
    var hash: UInt32 = 0x811c_9dc5
    for unit in key.utf16 {
      hash ^= UInt32(unit)
      hash = hash &* 0x0100_0193
    }
    return colors[Int(hash % UInt32(colors.count))]
  }
}

// MARK: - Diffs

/// One line of a diff.
nonisolated struct DiffLine: Sendable, Hashable {
  enum Kind: Sendable { case context, added, removed }
  var kind: Kind
  var old: Int?
  var new: Int?
  var text: String
}

/// A row of the diff page: a line, or a run of unchanged lines that is
/// folded ("Show N lines"; `hidden` is empty when its text is not known).
nonisolated enum DiffRow: Sendable, Hashable, Identifiable {
  case line(DiffLine)
  case fold(id: Int, count: Int, hidden: [DiffLine])

  var id: String {
    switch self {
    case .line(let line): "l\(line.old ?? -1):\(line.new ?? -1):\(line.kind)"
    case .fold(let id, _, _): "f\(id)"
    }
  }
}

nonisolated enum DiffBuilder {
  /// The unchanged lines shown around a change.
  static let context = 3

  /// The diff of two texts by lines, with the long runs of unchanged lines
  /// folded.
  static func rows(old: String, new: String) -> [DiffRow] {
    let a = split(old)
    let b = split(new)
    let difference = b.difference(from: a)
    var removed = Set<Int>()
    var inserted = Set<Int>()
    for change in difference {
      switch change {
      case .remove(let offset, _, _): removed.insert(offset)
      case .insert(let offset, _, _): inserted.insert(offset)
      }
    }
    var lines: [DiffLine] = []
    lines.reserveCapacity(max(a.count, b.count))
    var i = 0
    var j = 0
    while i < a.count || j < b.count {
      if i < a.count, removed.contains(i) {
        lines.append(DiffLine(kind: .removed, old: i + 1, new: nil, text: a[i]))
        i += 1
      } else if j < b.count, inserted.contains(j) {
        lines.append(DiffLine(kind: .added, old: nil, new: j + 1, text: b[j]))
        j += 1
      } else if i < a.count, j < b.count {
        lines.append(DiffLine(kind: .context, old: i + 1, new: j + 1, text: b[j]))
        i += 1
        j += 1
      } else {
        break
      }
    }
    return fold(lines)
  }

  /// Fold the runs of unchanged lines, but keep `context` lines next to
  /// each change.
  static func fold(_ lines: [DiffLine]) -> [DiffRow] {
    var rows: [DiffRow] = []
    var index = 0
    while index < lines.count {
      guard lines[index].kind == .context else {
        rows.append(.line(lines[index]))
        index += 1
        continue
      }
      var end = index
      while end < lines.count, lines[end].kind == .context { end += 1 }
      let run = Array(lines[index..<end])
      let keepBefore = index == 0 ? 0 : context
      let keepAfter = end == lines.count ? 0 : context
      if run.count > keepBefore + keepAfter + 1 {
        rows += run.prefix(keepBefore).map(DiffRow.line)
        let hidden = Array(run.dropFirst(keepBefore).dropLast(keepAfter))
        rows.append(.fold(id: index + keepBefore, count: hidden.count, hidden: hidden))
        rows += run.suffix(keepAfter).map(DiffRow.line)
      } else {
        rows += run.map(DiffRow.line)
      }
      index = end
    }
    return rows
  }

  /// A unified patch (`git diff`), hunk by hunk; the unchanged lines between
  /// hunks are folds without text. Nil for a binary patch.
  static func rows(patch: String) -> [DiffRow]? {
    if patch.contains("\nBinary files ") || patch.hasPrefix("Binary files ") { return nil }
    var rows: [DiffRow] = []
    var old = 0
    var new = 0
    var nextNew = 1
    var started = false
    for raw in patch.split(separator: "\n", omittingEmptySubsequences: false) {
      let line = String(raw)
      if let match = line.firstMatch(of: /^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@/) {
        old = Int(match.1) ?? 0
        new = Int(match.3) ?? 0
        // A count of 0 starts after the line it names.
        if match.2 == "0" { old += 1 }
        if match.4 == "0" { new += 1 }
        let gap = new - nextNew
        if gap > 0 { rows.append(.fold(id: rows.count, count: gap, hidden: [])) }
        started = true
        continue
      }
      guard started, let first = line.first else { continue }
      let text = String(line.dropFirst())
      switch first {
      case "+":
        rows.append(.line(DiffLine(kind: .added, old: nil, new: new, text: text)))
        new += 1
      case "-":
        rows.append(.line(DiffLine(kind: .removed, old: old, new: nil, text: text)))
        old += 1
      case " ":
        rows.append(.line(DiffLine(kind: .context, old: old, new: new, text: text)))
        old += 1
        new += 1
      default:
        // "\ No newline at end of file", or the next file's header.
        if line.hasPrefix("diff --git") { started = false }
        continue
      }
      nextNew = new
    }
    return rows
  }

  /// The added and removed lines of a patch.
  static func count(patch: String) -> (added: Int, deleted: Int) {
    var added = 0
    var deleted = 0
    var inHunk = false
    for line in patch.split(separator: "\n", omittingEmptySubsequences: false) {
      if line.hasPrefix("@@") {
        inHunk = true
      } else if line.hasPrefix("diff --git") {
        inHunk = false
      } else if inHunk, line.hasPrefix("+") {
        added += 1
      } else if inHunk, line.hasPrefix("-") {
        deleted += 1
      }
    }
    return (added, deleted)
  }

  private static func split(_ text: String) -> [String] {
    guard !text.isEmpty else { return [] }
    var lines = text.components(separatedBy: "\n")
    if lines.last == "" { lines.removeLast() }
    return lines
  }
}

// MARK: - Calls

extension AgentAPI {
  private func gitQuery(_ cwd: String, _ more: [(String, String)] = []) -> [(String, String)] {
    [("context", context), ("cwd", cwd)] + more
  }

  /// Nil when the folder is not in a Git repository.
  func gitStatus(cwd: String) async throws -> GitStatus? {
    struct Result: Decodable { var gitStatus: GitStatus? }
    let result: Result = try await client.get("/api/git-status", gitQuery(cwd))
    return result.gitStatus
  }

  func gitFiles(cwd: String) async throws -> [GitFile] {
    struct Result: Decodable { var files: [GitFile]? }
    let result: Result = try await client.get("/api/git-changes", gitQuery(cwd, [("gitScope", "files")]))
    return result.files ?? []
  }

  func gitCommits(cwd: String, limit: Int) async throws -> (commits: [GitCommit], hasMore: Bool) {
    struct Result: Decodable {
      var commits: [String]?
      var commitsHasMore: Bool?
    }
    let result: Result = try await client.get(
      "/api/git-changes", gitQuery(cwd, [("gitScope", "commits"), ("commitsLimit", String(limit))]))
    return ((result.commits ?? []).compactMap(GitCommit.init(line:)), result.commitsHasMore ?? false)
  }

  /// The old and new text of a changed file (`/api/git-review`).
  func gitReview(cwd: String, file: GitFile) async throws -> (old: String, new: String, binary: Bool) {
    struct Result: Decodable {
      var oldContent: String?
      var newContent: String?
      var binary: Bool?
    }
    var more = [("path", file.path)]
    if let previous = file.previousPath { more.append(("previousPath", previous)) }
    let result: Result = try await client.get("/api/git-review", gitQuery(cwd, more))
    return (result.oldContent ?? "", result.newContent ?? "", result.binary ?? false)
  }

  /// The patch of a changed file (`/api/git-diff`).
  func gitDiff(cwd: String, path: String) async throws -> String {
    struct Result: Decodable { var patch: String? }
    let result: Result = try await client.get("/api/git-diff", gitQuery(cwd, [("path", path)]))
    return result.patch ?? ""
  }

  func gitCommitFiles(cwd: String, commit: String) async throws -> [GitFile] {
    struct Result: Decodable { var files: [GitFile]? }
    let result: Result = try await client.get("/api/git-commit-files", gitQuery(cwd, [("commit", commit)]))
    return result.files ?? []
  }

  func gitCommitMessage(cwd: String, commit: String) async throws -> String {
    struct Result: Decodable { var message: String? }
    let result: Result = try await client.get("/api/git-commit-body", gitQuery(cwd, [("commit", commit)]))
    return result.message ?? ""
  }

  // MARK: Writes (the web's mutations)

  private func gitPost<T: Decodable>(_ path: String, _ body: [String: JSONValue], as: T.Type) async throws -> T {
    try await client.post(path, body, query: [("context", context)], as: T.self)
  }

  /// `stage`, `unstage`, `stage-all`, or `unstage-all`.
  @discardableResult
  func gitStage(cwd: String, action: String, file: GitFile? = nil) async throws -> GitActionResult {
    var body: [String: JSONValue] = ["cwd": .string(cwd), "action": .string(action)]
    if let file {
      body["path"] = .string(file.path)
      if let previous = file.previousPath { body["previousPath"] = .string(previous) }
    }
    return try await gitPost("/api/git-stage", body, as: GitActionResult.self)
  }

  /// One file (with its status: an untracked file is deleted), or
  /// `discard-all`, or `nuke-working-tree`.
  @discardableResult
  func gitDiscard(cwd: String, action: String? = nil, file: GitFile? = nil) async throws -> GitActionResult {
    var body: [String: JSONValue] = ["cwd": .string(cwd)]
    if let action { body["action"] = .string(action) }
    if let file {
      body["path"] = .string(file.path)
      body["status"] = .string(file.status)
      if let previous = file.previousPath { body["previousPath"] = .string(previous) }
    }
    return try await gitPost("/api/git-discard", body, as: GitActionResult.self)
  }

  @discardableResult
  func gitCheckout(
    cwd: String, branch: String, create: Bool = false, startPoint: String? = nil, track: Bool = false
  ) async throws -> GitActionResult {
    var body: [String: JSONValue] = ["cwd": .string(cwd), "branch": .string(branch)]
    if create { body["create"] = .bool(true) }
    if let startPoint { body["startPoint"] = .string(startPoint) }
    if track { body["track"] = .bool(true) }
    return try await gitPost("/api/git-checkout", body, as: GitActionResult.self)
  }

  func gitCommit(
    cwd: String, message: String, includeUnstaged: Bool, push: Bool, forcePush: Bool
  ) async throws -> GitActionResult {
    try await gitPost(
      "/api/git-commit",
      [
        "cwd": .string(cwd), "message": .string(message), "includeUnstaged": .bool(includeUnstaged),
        "push": .bool(push), "forcePush": .bool(forcePush),
      ], as: GitActionResult.self)
  }

  func gitGenerateMessage(cwd: String) async throws -> GitGeneratedMessage {
    try await gitPost("/api/git-commit-message", ["cwd": .string(cwd)], as: GitGeneratedMessage.self)
  }

  func gitPush(cwd: String, force: Bool) async throws -> GitActionResult {
    try await gitPost("/api/git-push", ["cwd": .string(cwd), "force": .bool(force)], as: GitActionResult.self)
  }

  func gitFetch(cwd: String) async throws -> GitActionResult {
    try await gitPost("/api/git-fetch", ["cwd": .string(cwd)], as: GitActionResult.self)
  }

  func gitPull(cwd: String) async throws -> GitActionResult {
    try await gitPost("/api/git-pull", ["cwd": .string(cwd)], as: GitActionResult.self)
  }

  @discardableResult
  func gitCommitAction(cwd: String, _ request: GitCommitActionRequest) async throws -> GitActionResult {
    var body: [String: JSONValue] = [
      "cwd": .string(cwd), "action": .string(request.action), "commit": .string(request.commit),
      "label": .string(request.label),
    ]
    if let tag = request.tagName { body["tagName"] = .string(tag) }
    if let mode = request.resetMode { body["resetMode"] = .string(mode) }
    if let message = request.message { body["message"] = .string(message) }
    return try await gitPost("/api/git-commit-action", body, as: GitActionResult.self)
  }

  func gitBranches(cwd: String) async throws -> (local: [GitLocalBranch], remote: [GitRemoteBranch]) {
    struct Result: Decodable {
      var localBranches: [GitLocalBranch]?
      var remoteBranches: [GitRemoteBranch]?
    }
    let result: Result = try await client.get("/api/git-changes", gitQuery(cwd, [("gitScope", "branches")]))
    return (result.localBranches ?? [], result.remoteBranches ?? [])
  }

  func gitSearchCommits(
    cwd: String, mode: GitSearchMode, query: String, limit: Int
  ) async throws -> (commits: [GitCommit], hasMore: Bool, total: Int?) {
    struct Result: Decodable {
      var commits: [String]?
      var commitsHasMore: Bool?
      var commitsTotal: Int?
    }
    let result: Result = try await client.get(
      "/api/git-commits-search",
      gitQuery(cwd, [("mode", mode.rawValue), ("q", query), ("limit", String(limit))]))
    return ((result.commits ?? []).compactMap(GitCommit.init(line:)), result.commitsHasMore ?? false, result.commitsTotal)
  }

  func gitCommitRemoteURL(cwd: String, commit: String) async throws -> URL? {
    struct Result: Decodable { var remoteUrl: String? }
    let result: Result = try await client.get("/api/git-commit-remote-url", gitQuery(cwd, [("commit", commit)]))
    return result.remoteUrl.flatMap(URL.init(string:))
  }

  /// The whole patch of a commit against HEAD (`head`) or its parent
  /// (`previous`), all files.
  func gitCompare(cwd: String, commit: String, mode: String) async throws -> (title: String, patch: String) {
    struct Result: Decodable {
      var title: String?
      var patch: String?
    }
    let result: Result = try await client.get(
      "/api/git-commit-diff", gitQuery(cwd, [("commit", commit), ("mode", mode)]))
    return (result.title ?? "", result.patch ?? "")
  }

  /// The patch of one file of a commit.
  func gitCommitDiff(cwd: String, commit: String, file: GitFile) async throws -> String {
    struct Result: Decodable { var patch: String? }
    var more = [("commit", commit), ("mode", "commit"), ("path", file.path)]
    if let previous = file.previousPath { more.append(("previousPath", previous)) }
    let result: Result = try await client.get("/api/git-commit-diff", gitQuery(cwd, more))
    return result.patch ?? ""
  }
}
