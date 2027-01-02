import Foundation

nonisolated struct FileTree: Decodable, Sendable {
  var cwd: String
  var paths: [String]
}

nonisolated struct DirectoryListing: Decodable, Sendable {
  var dir: String
  var entries: [Entry]
  var total: Int?
  var truncated: Int?

  nonisolated struct Entry: Decodable, Sendable, Hashable {
    var name: String
    var kind: String
    var size: Double?
    var symlink: Bool?
  }
}

nonisolated struct FileContent: Decodable, Sendable, Equatable {
  var cwd: String?
  var path: String
  var resolved: String?
  var outside: Bool?
  var content: String?
  var version: String
  var unchanged: Bool?
  var image: ImageInfo?
  var media: MediaInfo?

  nonisolated struct ImageInfo: Decodable, Sendable, Equatable {
    var mimeType: String
    var size: Double
  }

  nonisolated struct MediaInfo: Decodable, Sendable, Equatable {
    var mimeType: String
    var kind: String
    var size: Double

    var isVideo: Bool { kind == "video" }
  }

  var text: String? { image == nil && media == nil ? content : nil }
}

nonisolated struct FileTarget: Hashable, Sendable {
  var path: String
  var line: Int?
  var endLine: Int?
  var id = UUID()

  var name: String { (path as NSString).lastPathComponent }

  var label: String {
    var text = FilePaths.display(path)
    if let line {
      text += ":\(line)"
      if let endLine, endLine > line { text += "-\(endLine)" }
    }
    return text
  }
}

nonisolated struct OpenFileEvent: Decodable, Sendable, Equatable {
  var agentId: String?
  var cwd: String?
  var path: String
  var line: Int?
  var endLine: Int?
  var note: String?
  var callId: String?
}

nonisolated enum FilePaths {
  static func isOutside(_ path: String) -> Bool { path.hasPrefix("/") || path == "~" || path.hasPrefix("~/") }

  static func display(_ path: String) -> String {
    isOutside(path) ? Format.shortPath(path) : path
  }

  static func parent(_ path: String) -> String? {
    guard path != "/", !path.isEmpty else { return nil }
    let value = (path as NSString).deletingLastPathComponent
    return value.isEmpty ? "/" : value
  }

  static func relative(_ child: String, to root: String) -> String? {
    let base = root.hasSuffix("/") ? String(root.dropLast()) : root
    if child == base { return "" }
    return child.hasPrefix(base + "/") ? String(child.dropFirst(base.count + 1)) : nil
  }

  static func target(path: String, eventCwd: String?, agentCwd: String?) -> String {
    guard !isOutside(path), let eventCwd, !eventCwd.isEmpty, eventCwd != agentCwd else { return path }
    return (eventCwd.hasSuffix("/") ? eventCwd : eventCwd + "/") + path
  }

  static let imageExtensions: Set<String> = ["png", "jpg", "jpeg", "gif", "webp", "bmp", "ico", "heic", "avif", "tif", "tiff"]
  static let markdownExtensions: Set<String> = ["md", "markdown", "mdx"]
  static let videoExtensions: Set<String> = ["mp4", "m4v", "mov", "webm", "ogv"]
  static let audioExtensions: Set<String> = ["mp3", "m4a", "aac", "wav", "flac", "ogg", "oga", "opus"]

  static func ext(_ path: String) -> String { (path as NSString).pathExtension.lowercased() }
  static func isImage(_ path: String) -> Bool { imageExtensions.contains(ext(path)) }
  static func isMarkdown(_ path: String) -> Bool { markdownExtensions.contains(ext(path)) }
  static func isVideo(_ path: String) -> Bool { videoExtensions.contains(ext(path)) }
  static func isAudio(_ path: String) -> Bool { audioExtensions.contains(ext(path)) }
}

extension SmithClient {
  func fileTree(cwd: String) async throws -> FileTree {
    try await get("/api/files/tree", [("cwd", cwd)], timeout: 30)
  }

  func listDirectory(_ dir: String) async throws -> DirectoryListing {
    try await get("/api/files/list", [("dir", dir)], timeout: 30)
  }

  func readFile(cwd: String, path: String, version: String? = nil) async throws -> FileContent {
    var query = [("cwd", cwd), ("path", path)]
    if let version { query.append(("version", version)) }
    return try await get("/api/files/read", query, timeout: 30)
  }

  func rawFileURL(cwd: String, path: String, version: String) -> URL {
    url("/api/files/raw", [("cwd", cwd), ("path", path), ("v", version)])
  }

  func writeFile(cwd: String, path: String, content: String, version: String?) async throws -> String {
    struct Saved: Decodable { var version: String }
    var body: [String: JSONValue] = ["cwd": .string(cwd), "path": .string(path), "content": .string(content)]
    if let version { body["version"] = .string(version) }
    return try await post("/api/files/write", body, as: Saved.self).version
  }
}
