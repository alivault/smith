import Foundation
import Observation

/// A git write that worked: the banner's text (the web's toast).
struct GitNotice: Identifiable, Equatable {
  let id = UUID()
  var title: String
  var detail: String?
}

/// A git write that failed: the web's fallback text as the title, and
/// git's own message.
struct GitFailure: Identifiable, Equatable {
  let id = UUID()
  var title: String
  var message: String
}

/// The Changes tab of a conversation: the Git state of the agent's folder.
/// It loads the branch line at once (for the count on the tab), and the
/// files and the history when they show. The writes (stage, discard,
/// commit, push, pull, checkout, commit actions) go through `run`: one at
/// a time, then all that shows loads again.
@MainActor @Observable
final class GitChanges {
  static let pageSize = 50

  let api: AgentAPI
  let cwd: String

  private(set) var status: GitStatus?
  /// The folder is not in a Git repository.
  private(set) var notRepository = false
  private(set) var files: [GitFile] = []
  private(set) var filesLoaded = false
  private(set) var commits: [GitCommit] = []
  private(set) var commitsLoaded = false
  private(set) var hasMoreCommits = false
  private(set) var loadingMore = false
  private(set) var error: String?
  private(set) var localBranches: [GitLocalBranch] = []
  private(set) var remoteBranches: [GitRemoteBranch] = []
  private(set) var branchesLoaded = false
  /// The write that runs ("push", "stage:<path>", …); the others wait.
  private(set) var busy: String?
  /// The last write that worked, for the banner.
  var notice: GitNotice?
  /// Counts for the haptics.
  private(set) var successes = 0
  private(set) var failures = 0
  private var commitsLimit = GitChanges.pageSize
  /// What has shown, so a change loads only that again.
  @ObservationIgnored private var wantsFiles = false
  @ObservationIgnored private var wantsCommits = false
  @ObservationIgnored private var wantsBranches = false

  init(api: AgentAPI, cwd: String) {
    self.api = api
    self.cwd = cwd
  }

  func loadStatus() async {
    do {
      let value = try await api.gitStatus(cwd: cwd)
      notRepository = value == nil
      if status != value { status = value }
      error = nil
    } catch {
      self.error = error.localizedDescription
    }
  }

  func loadFiles() async {
    wantsFiles = true
    do {
      var value = try await api.gitFiles(cwd: cwd)
      // The counts known from an earlier load, until they load again.
      let known = Dictionary(files.map { ($0.path + $0.status, $0) }, uniquingKeysWith: { a, _ in a })
      for index in value.indices where value[index].linesAdded == nil {
        if let old = known[value[index].path + value[index].status] {
          value[index].linesAdded = old.linesAdded
          value[index].linesDeleted = old.linesDeleted
        }
      }
      if files != value { files = value }
      filesLoaded = true
      error = nil
      await countLines()
    } catch {
      self.error = error.localizedDescription
    }
  }

  /// The server gives no line counts for the work tree: they come from
  /// each file's patch (the first 100 files, 4 at a time).
  private func countLines() async {
    let api = api
    let cwd = cwd
    let paths = files.prefix(100).map(\.path)
    let counts = await withTaskGroup(of: (String, Int, Int)?.self) { group in
      var result: [String: (Int, Int)] = [:]
      var next = paths.makeIterator()
      func add() {
        guard let path = next.next() else { return }
        group.addTask {
          guard let patch = try? await api.gitDiff(cwd: cwd, path: path) else { return nil }
          let counted = DiffBuilder.count(patch: patch)
          return (path, counted.added, counted.deleted)
        }
      }
      for _ in 0..<4 { add() }
      for await item in group {
        if let item { result[item.0] = (item.1, item.2) }
        add()
      }
      return result
    }
    guard !Task.isCancelled else { return }
    var value = files
    for index in value.indices {
      if let count = counts[value[index].path] {
        value[index].linesAdded = count.0
        value[index].linesDeleted = count.1
      }
    }
    if files != value { files = value }
  }

  func loadCommits() async {
    wantsCommits = true
    do {
      let (value, more) = try await api.gitCommits(cwd: cwd, limit: commitsLimit)
      if commits != value { commits = value }
      hasMoreCommits = more
      commitsLoaded = true
      error = nil
    } catch {
      self.error = error.localizedDescription
    }
  }

  /// The next page of the history, at the end of the list.
  func loadMoreCommits() async {
    guard hasMoreCommits, !loadingMore else { return }
    loadingMore = true
    defer { loadingMore = false }
    commitsLimit += Self.pageSize
    await loadCommits()
  }

  /// All that shows, again (a `git_changed` event, or pull to refresh).
  func refresh() async {
    await loadStatus()
    guard !notRepository else { return }
    if wantsFiles { await loadFiles() }
    if wantsCommits { await loadCommits() }
    if wantsBranches { await loadBranches() }
  }

  /// The local and remote branches (the branch picker), as the web's
  /// `gitLocalBranchesForRender`: the status's branch when git lists none.
  func loadBranches() async {
    wantsBranches = true
    do {
      let value = try await api.gitBranches(cwd: cwd)
      var local = value.local
      if local.isEmpty, let status, let branch = status.branch, !branch.isEmpty {
        local = [GitLocalBranch(name: branch, current: true, ahead: status.ahead, behind: status.behind)]
      }
      localBranches = local
      // As the web, without `origin/HEAD`; git can also list it as just
      // "origin", which is not a branch.
      remoteBranches = value.remote.filter { !$0.name.hasSuffix("/HEAD") && $0.name.contains("/") }
      branchesLoaded = true
    } catch {
      self.error = error.localizedDescription
    }
  }

  // MARK: Writes

  /// Push: the branch is ahead (`canPush` on the web).
  var canPush: Bool { status.map { !$0.detached && $0.ahead > 0 } ?? false }
  /// Pull: the branch is behind.
  var canPull: Bool { status.map { !$0.detached && $0.behind > 0 } ?? false }
  /// Force push: ahead and behind (`gitStatusHasDiverged`).
  var hasDiverged: Bool { status.map { !$0.detached && $0.ahead > 0 && $0.behind > 0 } ?? false }
  var hasChanges: Bool { (status?.dirty ?? false) || !files.isEmpty }

  /// Run a write: nothing while another runs; then all that shows loads
  /// again and the banner shows the notice. Returns the failure, with the
  /// web's fallback text when git gives none.
  @discardableResult
  func run(_ key: String, failure title: String, _ work: () async throws -> GitNotice?) async -> GitFailure? {
    guard busy == nil else { return nil }
    busy = key
    defer { busy = nil }
    do {
      let notice = try await work()
      await refresh()
      successes += 1
      if let notice { self.notice = notice }
      return nil
    } catch {
      failures += 1
      // The state may have changed in part (a commit before a failed push).
      await refresh()
      let message = (error as? APIError)?.message ?? error.localizedDescription
      return GitFailure(title: title, message: message.isEmpty ? title : message)
    }
  }

  func isBusy(_ key: String) -> Bool { busy == key }
}
