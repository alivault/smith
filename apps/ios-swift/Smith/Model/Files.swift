import Foundation

/// The files of the agent's folder (`GET /api/files/tree`): the paths of
/// its files from the folder (Git aware: ignored files are not in it).
nonisolated struct FileTree: Decodable, Sendable {
  var cwd: String
  var paths: [String]
}

/// One folder outside the project (`GET /api/files/list`), one level.
nonisolated struct DirectoryListing: Decodable, Sendable {
  var dir: String
  var entries: [Entry]
  var total: Int?
  var truncated: Int?

  nonisolated struct Entry: Decodable, Sendable, Hashable {
    var name: String
    /// "file", "directory", or "other".
    var kind: String
    var size: Double?
    var symlink: Bool?
  }
}

/// A file as `GET /api/files/read` answers it: the text, or an image, a
/// video or an audio file (their bytes come from `/api/files/raw`). With
/// the version the client has, an unchanged file comes without content.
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

  /// A video or an audio file (server `MEDIA_TYPES` in `services/files.ts`).
  nonisolated struct MediaInfo: Decodable, Sendable, Equatable {
    var mimeType: String
    /// "video" or "audio".
    var kind: String
    var size: Double

    var isVideo: Bool { kind == "video" }
  }

  /// Text that the page can show, copy and edit: not an image or media.
  var text: String? { image == nil && media == nil ? content : nil }
}

/// A file to show, with the lines that a link or `open_file` asked for.
/// `path` is from the agent's folder, or absolute (or from `~`) outside it.
nonisolated struct FileTarget: Hashable, Sendable {
  var path: String
  var line: Int?
  var endLine: Int?
  /// Each request has its own, so the same file can show again.
  var id = UUID()

  var name: String { (path as NSString).lastPathComponent }

  /// "greet.ts:3-5".
  var label: String {
    var text = FilePaths.display(path)
    if let line {
      text += ":\(line)"
      if let endLine, endLine > line { text += "-\(endLine)" }
    }
    return text
  }
}

/// An `open_file` event (server `extensions/open-file.ts`).
nonisolated struct OpenFileEvent: Decodable, Sendable, Equatable {
  var agentId: String?
  var cwd: String?
  var path: String
  var line: Int?
  var endLine: Int?
  var note: String?
  var callId: String?
}

/// Paths of files, as the web's `file-paths.ts`.
nonisolated enum FilePaths {
  /// An absolute path or one from `~`: a file outside the agent's folder.
  static func isOutside(_ path: String) -> Bool { path.hasPrefix("/") || path == "~" || path.hasPrefix("~/") }

  /// A path for people: the home folder as `~`.
  static func display(_ path: String) -> String {
    isOutside(path) ? Format.shortPath(path) : path
  }

  /// The parent of an absolute path ("/" has none).
  static func parent(_ path: String) -> String? {
    guard path != "/", !path.isEmpty else { return nil }
    let value = (path as NSString).deletingLastPathComponent
    return value.isEmpty ? "/" : value
  }

  /// `child` from `root`, when it is inside it ("" for the root itself).
  static func relative(_ child: String, to root: String) -> String? {
    let base = root.hasSuffix("/") ? String(root.dropLast()) : root
    if child == base { return "" }
    return child.hasPrefix(base + "/") ? String(child.dropFirst(base.count + 1)) : nil
  }

  /// The path from a file event or a tool call: a relative path from a
  /// folder that is not the agent's folder now becomes absolute.
  static func target(path: String, eventCwd: String?, agentCwd: String?) -> String {
    guard !isOutside(path), let eventCwd, !eventCwd.isEmpty, eventCwd != agentCwd else { return path }
    return (eventCwd.hasSuffix("/") ? eventCwd : eventCwd + "/") + path
  }

  static let imageExtensions: Set<String> = ["png", "jpg", "jpeg", "gif", "webp", "bmp", "ico", "heic", "avif", "tif", "tiff"]
  static let markdownExtensions: Set<String> = ["md", "markdown", "mdx"]
  /// The server's media types (`MEDIA_TYPES`): it answers these with `media`.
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

  /// The bytes of an image, video or audio file. The server answers Range
  /// requests (206), which AVFoundation needs to play a video.
  func rawFileURL(cwd: String, path: String, version: String) -> URL {
    url("/api/files/raw", [("cwd", cwd), ("path", path), ("v", version)])
  }

  /// Save a text file. With `version`, the server refuses (409) when the
  /// file changed after that read; without it, the save overwrites.
  func writeFile(cwd: String, path: String, content: String, version: String?) async throws -> String {
    struct Saved: Decodable { var version: String }
    var body: [String: JSONValue] = ["cwd": .string(cwd), "path": .string(path), "content": .string(content)]
    if let version { body["version"] = .string(version) }
    return try await post("/api/files/write", body, as: Saved.self).version
  }
}
