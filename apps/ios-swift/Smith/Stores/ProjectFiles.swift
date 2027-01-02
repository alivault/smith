import Observation
import SwiftUI

nonisolated struct FolderRef: Hashable, Sendable {
  var path: String
  var outside: Bool

  static let root = FolderRef(path: "", outside: false)
}

nonisolated enum FilesRoute: Hashable, Sendable {
  case folder(FolderRef)
  case file(FileTarget)
  case search
}

@MainActor @Observable
final class ProjectFiles {
  let client: SmithClient
  let cwd: String

  private(set) var root: String
  private(set) var paths: [String] = []
  private(set) var loaded = false
  private(set) var error: String?
  var path: [FilesRoute] = []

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

  func children(of folder: String) -> (folders: [String], files: [String]) {
    guard let entry = index[folder] else { return ([], []) }
    let order: (String, String) -> Bool = { $0.localizedStandardCompare($1) == .orderedAscending }
    return (entry.folders.sorted(by: order), entry.files.sorted(by: order))
  }

  func hasFolder(_ folder: String) -> Bool { index[folder] != nil }

  func absolute(_ folder: FolderRef) -> String {
    if folder.outside { return folder.path }
    return folder.path.isEmpty ? root : root + "/" + folder.path
  }

  func folder(absolute path: String) -> FolderRef {
    if let inside = FilePaths.relative(path, to: root) { return FolderRef(path: inside, outside: false) }
    return FolderRef(path: path, outside: true)
  }

  func name(_ folder: FolderRef) -> String {
    let path = absolute(folder)
    let name = (path as NSString).lastPathComponent
    return name.isEmpty ? "/" : name
  }

  func parents(of folder: FolderRef) -> [FolderRef] {
    var result: [FolderRef] = []
    var current = absolute(folder)
    while let parent = FilePaths.parent(current) {
      result.append(self.folder(absolute: parent))
      current = parent
    }
    return result
  }

  var openFile: ((FileTarget) -> Void)?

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

  func reveal(_ file: FileTarget) {
    let absolute = FilePaths.isOutside(file.path) ? file.path : root + "/" + file.path
    show(folder(absolute: (absolute as NSString).deletingLastPathComponent))
  }

  struct Match: Identifiable, Hashable {
    var path: String
    var id: String { path }
    var name: String { (path as NSString).lastPathComponent }
    var folder: String { (path as NSString).deletingLastPathComponent }
  }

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
