import Foundation

nonisolated struct FolderMachine: Identifiable, Equatable, Sendable {
  var id: String
  var name: String
  var online: Bool
  var projects: [String]
  var otherFolders: [String] = []
}

nonisolated struct FoundFolder: Identifiable, Equatable, Sendable {
  var ref: ProjectRef
  var id: String { ref.id }
}

nonisolated struct TypedFolder: Identifiable, Equatable, Sendable {
  enum State: Equatable, Sendable {
    case add, create
    case blocked(String)
  }
  var machine: FolderMachine
  var state: State
  var id: String { machine.id }
}

nonisolated struct PathCheck: Decodable, Equatable, Sendable {
  var exists: Bool
  var canCreate: Bool
  var reason: String?
}

nonisolated struct ProjectSearch: Equatable, Sendable {
  var machines: [FolderMachine]
  var query: String

  init(machines: [FolderMachine], query: String) {
    self.machines = machines
    self.query = query.trimmingCharacters(in: .whitespacesAndNewlines)
  }

  var isPath: Bool {
    query.hasPrefix("~") || query.hasPrefix(".") || query.contains("/") || query.contains("\\")
  }

  func projects(of machine: FolderMachine) -> [String] {
    query.isEmpty ? machine.projects : (machine.projects + machine.otherFolders).filter(matches)
  }

  var machinesToSearch: [String] {
    guard !query.isEmpty, !isPath else { return [] }
    return machines.filter { $0.online && projects(of: $0).isEmpty }.map(\.id)
  }

  var machinesWithPath: [String] {
    guard isPath else { return [] }
    let isSamePlaceEverywhere = query.hasPrefix("~") || query.hasPrefix("/")
    return machines.enumerated().filter { isSamePlaceEverywhere ? $0.element.online : $0.offset == 0 }.map(\.element.id)
  }

  func typedFolders(_ checks: [String: PathCheck]) -> [TypedFolder] {
    guard !query.isEmpty, !checks.isEmpty else { return [] }
    let online = machines.filter(\.online)
    let isProject = online.contains(where: isListed)
    let checked = online.compactMap { machine in checks[machine.id].map { (machine, $0) } }.filter { !isListed($0.0) }
    let existing = checked.filter(\.1.exists)
    if !existing.isEmpty || isProject { return existing.map { TypedFolder(machine: $0.0, state: .add) } }
    let creatable = checked.filter(\.1.canCreate)
    if !creatable.isEmpty { return creatable.map { TypedFolder(machine: $0.0, state: .create) } }
    return checked.prefix(1).map {
      TypedFolder(machine: $0.0, state: .blocked($0.1.reason ?? "Smith cannot use this folder."))
    }
  }

  private func isListed(_ machine: FolderMachine) -> Bool {
    let wanted = query.lowercased()
    return (machine.projects + machine.otherFolders).contains {
      $0.lowercased() == wanted || Self.shown($0).lowercased() == wanted
    }
  }

  private func matches(_ project: String) -> Bool {
    let wanted = query.lowercased()
    let words = Self.words(query)
    return [project, Self.shown(project)].contains {
      $0.lowercased().contains(wanted) || (!words.isEmpty && Self.words($0).contains(words))
    }
  }

  static func shown(_ path: String) -> String {
    path.replacingOccurrences(of: #"^/(Users|home)/[^/]+(?=/|$)"#, with: "~", options: .regularExpression)
  }

  private static func words(_ text: String) -> String {
    text.lowercased().split { !$0.isLetter && !$0.isNumber }.joined(separator: " ")
  }
}

extension SmithClient {
  func folders(matching search: ProjectSearch) async -> [FoundFolder] {
    struct Response: Decodable {
      struct Item: Decodable {
        let value: String
        let isDirectory: Bool?
      }
      let items: [Item]
    }
    let found = try? await post(
      search.isPath ? "/api/path-completions" : "/api/directory-search",
      [search.isPath ? "prefix" : "query": .string(search.query)], timeout: 10, as: Response.self)
    return (found?.items ?? []).filter { $0.isDirectory == true && $0.value != search.query }.map {
      FoundFolder(ref: ProjectRef(machine, $0.value))
    }
  }

  func checkFolder(_ path: String) async -> PathCheck? {
    try? await post("/api/directory/resolve", ["path": .string(path), "check": .bool(true)], timeout: 10, as: PathCheck.self)
  }

  func resolveFolder(_ path: String, create: Bool) async throws -> String {
    struct Resolved: Decodable { let path: String }
    return try await post(
      "/api/directory/resolve", ["path": .string(path), "create": .bool(create)], as: Resolved.self
    ).path
  }
}
