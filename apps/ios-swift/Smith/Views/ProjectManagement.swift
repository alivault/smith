import SwiftUI

struct FolderChoice: View {
  let client: SmithClient
  var projects: [String] = []
  @Binding var path: String
  @State private var matches = [String]()
  @State private var error: String?
  @State private var loading = false

  var body: some View {
    Section("Folder") {
      if !projects.isEmpty {
        Menu("Choose Project") {
          ForEach(projects, id: \.self) { folder in
            Button(Format.shortPath(folder)) { path = folder }
          }
        }
      }
      TextField("Folder name or ~/code/project", text: $path, axis: .vertical)
        .textInputAutocapitalization(.never).autocorrectionDisabled().font(.body.monospaced())
      if loading { ProgressView() }
      if let error { Text(error).font(.footnote).foregroundStyle(.secondary) }
      ForEach(matches, id: \.self) { match in
        Button(Format.shortPath(match)) { path = match }.font(.subheadline)
      }
    }
    .task(id: path) { await search() }
  }

  private func search() async {
    struct Response: Decodable {
      struct Item: Decodable {
        let value: String
        let isDirectory: Bool?
      }
      let items: [Item]
    }
    let prefix = path.trimmingCharacters(in: .whitespacesAndNewlines)
    matches = []
    error = nil
    loading = false
    guard !prefix.isEmpty, !DemoServer.isDemo(client) else { return }
    do {
      try await Task.sleep(for: .milliseconds(250))
      loading = true
      let completion = prefix.contains("/") || prefix.hasPrefix("~")
      let result = try await client.post(
        completion ? "/api/path-completions" : "/api/directory-search",
        [completion ? "prefix" : "query": .string(prefix)], as: Response.self)
      try Task.checkCancellation()
      matches = result.items.filter { $0.isDirectory == true && $0.value != prefix }.prefix(6).map(\.value)
    } catch {
      guard !Task.isCancelled else { return }
      self.error = "Folder suggestions unavailable: \(error.localizedDescription)"
    }
    loading = false
  }
}

struct ProjectManagement: Identifiable {
  enum Action: String {
    case move = "Move Project"
    case cleanup = "Archive Old Agents"
    case add = "Add Project"
    case bulk = "Manage Agents"
  }
  let id = UUID()
  let agents: AgentsStore
  let project: String
  let action: Action
}

struct ProjectManagementView: View {
  @Environment(\.dismiss) private var dismiss
  let target: ProjectManagement
  let onArchived: ([String]) -> Void
  @State private var folder = ""
  @State private var days = "30"
  @State private var preview: [AgentSummary]?
  @State private var selected = Set<String>()
  @State private var removeWorktrees = false
  @State private var busy = false
  @State private var confirm = false
  @State private var create = false
  @State private var error: String?
  @State private var result: String?

  private var agents: AgentsStore { target.agents }
  private var client: SmithClient { agents.client }
  private var path: String { folder.trimmingCharacters(in: .whitespacesAndNewlines) }
  private var projectAgents: [AgentSummary] { agents.indexes[target.project]?.agents ?? [] }
  private var chosen: [AgentSummary] { projectAgents.filter { selected.contains($0.path) } }

  var body: some View {
    NavigationStack {
      Form {
        if !target.project.isEmpty { Text(target.project).font(.footnote.monospaced()) }
        if let result {
          Text(result)
        } else {
          switch target.action {
          case .add:
            FolderChoice(client: client, path: $folder)
            Button("Add Project") { run { try await add() } }.disabled(path.isEmpty)
          case .move:
            Text(
              "Move the folder on this machine first. Smith will restart on this machine to update agent paths and repair worktrees. Agents resume after restart."
            )
            FolderChoice(client: client, path: $folder)
            Button("Move Project") { confirm = true }.disabled(path.isEmpty || path == target.project)
          case .cleanup: cleanup
          case .bulk: bulk
          }
        }
      }
      .navigationTitle(target.action.rawValue)
      .navigationBarTitleDisplayMode(.inline)
      .toolbar {
        ToolbarItem(placement: .cancellationAction) { Button(result == nil ? "Close" : "Done") { dismiss() } }
      }
      .disabled(busy)
      .overlay { if busy { SmithLoader(text: target.action == .move ? "Waiting for Smith to restart…" : "Working…") } }
      .alert("Could Not Complete Action", isPresented: Binding(get: { error != nil }, set: { if !$0 { error = nil } }))
      {
        Button("OK", role: .cancel) {}
      } message: {
        Text(error ?? "")
      }
      .alert("Create Folder?", isPresented: $create) {
        Button("Create and Add") { run { try await add(create: true) } }
        Button("Cancel", role: .cancel) {}
      } message: {
        Text(path)
      }
      .alert(target.action == .move ? "Restart Smith and Move Project?" : "Archive Agents?", isPresented: $confirm) {
        Button(target.action == .move ? "Restart and Move" : "Archive", role: .destructive) {
          run { try await apply() }
        }
        Button("Cancel", role: .cancel) {}
      } message: {
        switch target.action {
        case .move: Text("\(target.project) → \(path)")
        case .cleanup: Text("Smith checks the age again and skips busy or open agents. The final count can change.")
        default: Text(removeWorktrees ? "Worktree removal cannot be undone." : "You can restore these agents later.")
        }
      }
    }
    .interactiveDismissDisabled(busy)
    .onAppear { if target.action == .move { folder = target.project } }
  }

  private var cleanup: some View {
    Section {
      TextField("Older than (days)", text: $days).keyboardType(.decimalPad).onChange(of: days) { preview = nil }
      Button("Preview Agents Older Than \(days) Days") {
        run { preview = try await clean(dryRun: true).matchingAgents }
      }
      if let preview {
        if preview.isEmpty {
          Text("No matching agents.")
        } else {
          Button("Archive \(preview.count) Agents", role: .destructive) { confirm = true }
          ForEach(preview) { agent in Text(agent.displayTitle) }
        }
      }
    } footer: {
      Text("Excludes open and busy agents. Worktrees are kept.")
    }
  }

  @ViewBuilder private var bulk: some View {
    Section {
      Button(chosen.count == projectAgents.count ? "Deselect All" : "Select All") {
        selected = chosen.count == projectAgents.count ? [] : Set(projectAgents.map(\.path))
      }
      if chosen.contains(where: { $0.worktreeBranch != nil }) {
        Toggle("Remove Clean Worktrees", isOn: $removeWorktrees)
      }
      Button("Archive \(chosen.count) Agents", role: .destructive) { confirm = true }.disabled(chosen.isEmpty)
    }
    ForEach(projectAgents) { agent in
      Toggle(
        agent.displayTitle,
        isOn: Binding(
          get: { selected.contains(agent.path) },
          set: { value in
            if value { selected.insert(agent.path) } else { selected.remove(agent.path) }
          }))
    }.onChange(of: selected) { removeWorktrees = false }
  }

  private func add(create: Bool = false) async throws {
    struct Directory: Decodable {
      let path, reason: String?
      let canCreate: Bool?
    }
    let answer = try await client.post(
      "/api/directory/resolve", ["path": .string(path), "check": .bool(!create), "create": .bool(create)],
      as: Directory.self)
    if !create && answer.canCreate == true {
      self.create = true
      return
    }
    guard let folder = answer.path else { throw APIError(status: 400, message: answer.reason ?? "Choose a folder.") }
    try await agents.addProject(folder)
    dismiss()
  }

  private struct Cleanup: Decodable {
    let matchingAgents: [AgentSummary]
    let deletedAgentIds: [String]
  }
  private func clean(dryRun: Bool) async throws -> Cleanup {
    let decimal = Locale.current.decimalSeparator ?? "."
    guard let age = Double(days.replacingOccurrences(of: decimal, with: ".")), age.isFinite, age > 0 else {
      throw APIError(status: 400, message: "Enter a positive number of days.")
    }
    return try await client.post(
      "/api/project-agents/cleanup",
      ["project": .string(target.project), "olderThanMs": .number(age * 86_400_000), "dryRun": .bool(dryRun)],
      as: Cleanup.self)
  }

  private func apply() async throws {
    switch target.action {
    case .add: break
    case .bulk:
      let targets = chosen
      try await agents.archive(targets, removeWorktree: removeWorktrees)
      onArchived(targets.map(\.path))
      dismiss()
    case .cleanup:
      let removed = try await clean(dryRun: false).deletedAgentIds
      await agents.refresh()
      onArchived(removed.map { "smith:\($0)" })
      result = "Archived \(removed.count) agents."
    case .move:
      let moved = try await client.moveProject(from: target.project, to: path)
      await agents.didMoveProject(from: target.project, to: moved.to)
      let warnings = moved.worktrees.filter { !$0.ok }.map { "\($0.path): \($0.error ?? "Repair failed")" }
      result = (["Moved to \(moved.to). Updated \(moved.documents) documents and \(moved.tasks) tasks."] + warnings)
        .joined(separator: "\n")
    }
  }

  private func run(_ operation: @escaping @MainActor () async throws -> Void) {
    guard !busy else { return }
    busy = true
    Task {
      defer { busy = false }
      do { try await operation() } catch { self.error = error.localizedDescription }
    }
  }
}

extension SmithClient {
  struct MovedProject: Decodable {
    struct Repair: Decodable {
      let path: String
      let ok: Bool
      let error: String?
    }
    let to: String
    let documents, tasks: Int
    let worktrees: [Repair]
  }

  func moveProject(from: String, to: String) async throws -> MovedProject {
    struct Start: Decodable { let id: String }
    struct Progress: Decodable {
      let done: Bool
      let result: MovedProject?
    }
    let start = try await post("/api/projects/move", ["from": .string(from), "to": .string(to)], as: Start.self)
    // The server deliberately goes offline. Retry only the status request.
    let deadline = ContinuousClock.now + .seconds(120)
    while ContinuousClock.now < deadline {
      try await Task.sleep(for: .seconds(1))
      let progress: Progress? = try? await get("/api/projects/move/\(start.id)", timeout: 4)
      if progress?.done == true, let result = progress?.result { return result }
    }
    throw APIError(
      status: 0, message: "Smith did not report the move within two minutes. Check its server log before trying again.")
  }
}
