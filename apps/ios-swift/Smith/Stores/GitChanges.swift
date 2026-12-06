import Foundation
import Observation

/// The Changes tab of a conversation: the Git state of the agent's folder.
/// It loads the branch line at once (for the count on the tab), and the
/// files and the history when they show.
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
  private var commitsLimit = GitChanges.pageSize
  /// What has shown, so a change loads only that again.
  @ObservationIgnored private var wantsFiles = false
  @ObservationIgnored private var wantsCommits = false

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
  }
}
