import Observation
import SwiftUI

/// A folder of the Files tab: in the agent's folder (`path` from it, "" is
/// the folder itself), or outside it (`path` absolute).
nonisolated struct FolderRef: Hashable, Sendable {
  var path: String
  var outside: Bool

  static let root = FolderRef(path: "", outside: false)
}

/// What the Files tab pushes.
nonisolated enum FilesRoute: Hashable, Sendable {
  case folder(FolderRef)
  case file(FileTarget)
  /// Search the files of the project.
  case search
}

/// The Files tab of a conversation: the files of the agent's folder (from
/// `/api/files/tree`), the folders outside it (`/api/files/list`, one at a
/// time), and the pages that show (`path`, a stack of routes: a page at
/// index i pushes the route at i + 1).
@MainActor @Observable
final class ProjectFiles {
  let client: SmithClient
  /// The agent's folder, as the agent has it.
  let cwd: String

  /// The agent's folder, absolute (the server's answer).
  private(set) var root: String
  private(set) var paths: [String] = []
  private(set) var loaded = false
  private(set) var error: String?
  /// The pushed pages.
  var path: [FilesRoute] = []

  /// Each folder of the project: its folders and its files (names).
  @ObservationIgnored private var index: [String: (folders: Set<String>, files: [String])] = [:]

  init(client: SmithClient, cwd: String) {
    self.client = client
    self.cwd = cwd
    root = cwd
  }

  func load() async {
    do {
      let tree = try await client.fileTree(cwd: cwd)
      if tree.paths != paths || !loaded {
        paths = tree.paths
        rebuild()
      }
      root = tree.cwd
      loaded = true
      error = nil
    } catch {
      self.error = error.localizedDescription
      loaded = true
    }
  }

  private func rebuild() {
    var value: [String: (folders: Set<String>, files: [String])] = ["": ([], [])]
    for path in paths {
      let parts = path.split(separator: "/").map(String.init)
      var folder = ""
      for (offset, part) in parts.enumerated() {
        if offset == parts.count - 1 {
          value[folder, default: ([], [])].files.append(part)
        } else {
          value[folder, default: ([], [])].folders.insert(part)
          folder = folder.isEmpty ? part : folder + "/" + part
          if value[folder] == nil { value[folder] = ([], []) }
        }
      }
    }
    index = value
  }

  /// The folders and files of a project folder, each sorted by name.
  func children(of folder: String) -> (folders: [String], files: [String]) {
    guard let entry = index[folder] else { return ([], []) }
    let order: (String, String) -> Bool = { $0.localizedStandardCompare($1) == .orderedAscending }
    return (entry.folders.sorted(by: order), entry.files.sorted(by: order))
  }

  /// The project folder exists in the tree.
  func hasFolder(_ folder: String) -> Bool { index[folder] != nil }

  /// The absolute path of a folder.
  func absolute(_ folder: FolderRef) -> String {
    if folder.outside { return folder.path }
    return folder.path.isEmpty ? root : root + "/" + folder.path
  }

  /// A folder by its absolute path: in the project when it is in it.
  func folder(absolute path: String) -> FolderRef {
    if let inside = FilePaths.relative(path, to: root) { return FolderRef(path: inside, outside: false) }
    return FolderRef(path: path, outside: true)
  }

  /// The folder name for a title ("smith-demo" for the root).
  func name(_ folder: FolderRef) -> String {
    let path = absolute(folder)
    let name = (path as NSString).lastPathComponent
    return name.isEmpty ? "/" : name
  }

  /// The folders above a folder, nearest first, to the file system's root.
  func parents(of folder: FolderRef) -> [FolderRef] {
    var result: [FolderRef] = []
    var current = absolute(folder)
    while let parent = FilePaths.parent(current) {
      result.append(self.folder(absolute: parent))
      current = parent
    }
    return result
  }

  // MARK: Navigation

  /// Files open in the conversation strip. Folders and search stay in this stack.
  var openFile: ((FileTarget) -> Void)?

  /// The route that the page at `index` pushes (index 0: the tab).
  func binding(_ index: Int) -> Binding<FilesRoute?> {
    Binding(
      get: { [weak self] in
        guard let self, self.path.count > index else { return nil }
        return self.path[index]
      },
      set: { [weak self] value in
        guard let self else { return }
        if case .file(let target) = value, let openFile = self.openFile {
          openFile(target)
        } else if let value {
          if self.path.count > index { self.path = Array(self.path.prefix(index)) + [value] } else { self.path.append(value) }
        } else if self.path.count > index {
          self.path = Array(self.path.prefix(index))
        }
      })
  }

  /// Show a folder: the root is the tab; a project folder pushes its
  /// parents too, so Back goes up; an outside folder is one page.
  func show(_ folder: FolderRef) {
    if folder == .root {
      path = []
    } else if folder.outside {
      path = [.folder(folder)]
    } else {
      let parts = folder.path.split(separator: "/").map(String.init)
      path = parts.indices.map { .folder(FolderRef(path: parts[0...$0].joined(separator: "/"), outside: false)) }
    }
  }

  /// Show the folder containing the current file tab ("Show in Files").
  func reveal(_ file: FileTarget) {
    let absolute = FilePaths.isOutside(file.path) ? file.path : root + "/" + file.path
    show(folder(absolute: (absolute as NSString).deletingLastPathComponent))
  }

  /// A file of the tree, for search: its name and folder.
  struct Match: Identifiable, Hashable {
    var path: String
    var id: String { path }
    var name: String { (path as NSString).lastPathComponent }
    var folder: String { (path as NSString).deletingLastPathComponent }
  }

  /// The files whose name or path has all the words of the query: names
  /// first, then shorter paths, at most 200.
  func search(_ query: String) -> [Match] {
    let words = query.lowercased().split(separator: " ").map(String.init)
    guard !words.isEmpty else { return [] }
    var named: [String] = []
    var pathed: [String] = []
    for path in paths {
      let lower = path.lowercased()
      guard words.allSatisfy({ lower.contains($0) }) else { continue }
      let name = (lower as NSString).lastPathComponent
      if words.allSatisfy({ name.contains($0) }) { named.append(path) } else { pathed.append(path) }
    }
    let order: (String, String) -> Bool = { $0.count == $1.count ? $0 < $1 : $0.count < $1.count }
    return (named.sorted(by: order) + pathed.sorted(by: order)).prefix(200).map { Match(path: $0) }
  }
}
