import Foundation

// The Changes tab's data: the web's git routes (`/api/git-status`,
// `/api/git-changes`, `/api/git-review`, `/api/git-commit-*`), read only.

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
  var compactDate: String {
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

  /// The patch of one file of a commit.
  func gitCommitDiff(cwd: String, commit: String, file: GitFile) async throws -> String {
    struct Result: Decodable { var patch: String? }
    var more = [("commit", commit), ("mode", "commit"), ("path", file.path)]
    if let previous = file.previousPath { more.append(("previousPath", previous)) }
    let result: Result = try await client.get("/api/git-commit-diff", gitQuery(cwd, more))
    return result.patch ?? ""
  }
}
