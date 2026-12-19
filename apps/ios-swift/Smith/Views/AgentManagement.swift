import SwiftUI

struct AgentEditorSeed {
  var text: String
  var images: [EditorImage]
}

struct AgentManagement: Identifiable {
  enum Action: String {
    case generate = "Generate Name"
    case clone = "Clone Agent"
    case fork = "Fork Agent"
    case move = "Move Agent"
    case tree = "Conversation Tree"
    case archive = "Archive Agent"
  }
  let id = UUID()
  let action: Action
  let agent: AgentSummary
}

struct AgentManagementButtons: View {
  let run: (AgentManagement.Action) -> Void

  var body: some View {
    Section {
      Button("Generate Name", systemImage: "wand.and.stars") { run(.generate) }
      Button("Clone Agent", systemImage: "plus.square.on.square") { run(.clone) }
      Button("Fork Agent…", systemImage: "arrow.triangle.branch") { run(.fork) }
      Button("Conversation Tree…", systemImage: "list.bullet.indent") { run(.tree) }
      Button("Move Agent…", systemImage: "folder") { run(.move) }
    }
  }
}

struct AgentManagementView: View {
  @Environment(\.dismiss) private var dismiss
  @Environment(AppModel.self) private var app
  let target: AgentManagement
  let agents: AgentsStore
  let onOpen: (String) -> Void
  let onArchived: () -> Void
  @State private var busy = false
  @State private var error: String?
  @State private var folder = ""
  @State private var removeWorktree = false
  @State private var includeChildren = false
  @State private var messages: [ForkMessage]?
  @State private var search = ""
  @State private var generated: NameResult?

  private struct ForkMessage: Decodable { let entryId, text: String }
  private struct NameResult: Decodable {
    let name: String
    let reason: String?
  }
  private var agent: AgentSummary { target.agent }
  private var client: SmithClient { agents.client }
  private var query: [(String, String)] { [("agent", agent.path), ("context", app.listContext + "-management")] }

  var body: some View {
    NavigationStack {
      Group {
        if target.action == .tree {
          ConversationTreePage(agents: agents, query: query, open: open, saving: $busy)
        } else if target.action == .fork {
          forks
        } else {
          Form {
            Section {
              Text(agent.displayTitle).font(.headline)
              if let cwd = agent.cwd { Text(cwd).font(.footnote.monospaced()).foregroundStyle(.secondary) }
            }
            switch target.action {
            case .generate:
              if let generated {
                Text(generated.name)
                if let reason = generated.reason { Text("Used a suggested name instead: \(reason)") }
              } else {
                Text("Replace the name using the first prompt and the agent’s model. This can incur model charges.")
                Button("Generate Name") {
                  run {
                    generated = try await client.post(
                      "/api/agent/name", ["path": .string(agent.path)], as: NameResult.self)
                    await agents.refresh()
                  }
                }
              }
            case .clone:
              Text("Start a new agent with a copy of this conversation in the same folder.")
              Button("Clone Agent") { run { try await copy() } }
            case .move:
              FolderChoice(client: client, projects: agents.projects, path: $folder)
              Button("Move Agent") {
                run {
                  struct Moved: Decodable { let cwd: String }
                  let moved = try await client.post(
                    "/api/agent/move", ["path": .string(agent.path), "cwd": .string(folder)], as: Moved.self)
                  await agents.ensureProject(moved.cwd)
                  await agents.refresh()
                  dismiss()
                }
              }.disabled(folder.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty || folder == agent.cwd)
            case .archive: archiveOptions
            default: EmptyView()
            }
          }
        }
      }
      .navigationTitle(target.action.rawValue)
      .navigationBarTitleDisplayMode(.inline)
      .toolbar {
        ToolbarItem(placement: .cancellationAction) {
          Button(generated == nil ? "Close" : "Done") { dismiss() }
        }
      }
      .disabled(busy)
      .overlay { if busy && target.action != .tree { SmithLoader() } }
      .alert("Could Not Complete Action", isPresented: Binding(get: { error != nil }, set: { if !$0 { error = nil } }))
      {
        Button("OK", role: .cancel) {}
      } message: {
        Text(error ?? "")
      }
    }
    .interactiveDismissDisabled(busy)
  }

  private var archiveOptions: some View {
    let children = AgentTree.descendants(of: agent.id, children: AgentTree.children(of: agents.allAgents))
    let targets = [agent] + (includeChildren ? children : [])
    let branches = targets.compactMap(\.worktreeBranch)
    return Section {
      if !children.isEmpty {
        Toggle("Include \(children.count) subagents", isOn: $includeChildren)
          .onChange(of: includeChildren) { removeWorktree = false }
        if children.contains(where: { $0.isStreaming || $0.waiting != nil }) {
          Text("Working subagents may lose their reports.").foregroundStyle(.orange)
        }
      }
      if !branches.isEmpty {
        Toggle("Remove Worktrees", isOn: $removeWorktree)
        Text("\(branches.joined(separator: ", ")) — Only clean worktrees can be removed. Removal cannot be undone.")
          .font(.footnote)
      }
      Text("You can restore archived agents in Archived Agents.")
      Button(targets.count == 1 ? "Archive Agent" : "Archive \(targets.count) Agents", role: .destructive) {
        run {
          try await agents.archive(targets, removeWorktree: removeWorktree && !branches.isEmpty)
          dismiss()
          onArchived()
        }
      }
    }
  }

  private var forks: some View {
    List {
      if let messages {
        Section("Choose a prompt to edit in a new agent") {
          ForEach(
            messages.reversed().filter { search.isEmpty || $0.text.localizedCaseInsensitiveContains(search) },
            id: \.entryId
          ) { message in
            Button(message.text.isEmpty ? "Image prompt" : message.text) {
              run { try await copy(at: message) }
            }.lineLimit(5)
          }
          if messages.isEmpty { Text("No prompts to fork.") }
        }
      } else if !busy {
        Button("Load Prompts") { loadForks() }
      }
    }
    .searchable(text: $search, prompt: "Search Prompts")
    .onAppear { if messages == nil { loadForks() } }
  }

  private func loadForks() {
    struct Response: Decodable { let messages: [ForkMessage] }
    run {
      let response: Response = try await client.get("/api/agent/fork", query)
      messages = response.messages
    }
  }

  private func copy(at message: ForkMessage? = nil) async throws {
    struct Copy: Decodable { let agentFile: String }
    var seed: AgentEditorSeed?
    if let message {
      guard !DemoServer.isDemo(client) else {
        throw APIError(status: 400, message: "Forks require a connected machine.")
      }
      // The server publishes the editor only once, before the new conversation
      // has a subscriber. Fork messages have no image count. The image route
      // returns 404 at the first missing index.
      var images: [EditorImage] = []
      while true {
        let url = client.url("/api/agent-image/\(agent.id)/\(message.entryId)/\(images.count)")
        let (data, response) = try await URLSession.shared.data(from: url)
        let status = (response as? HTTPURLResponse)?.statusCode
        if status == 404 { break }
        guard status == 200, let type = response.mimeType, type.hasPrefix("image/") else {
          throw APIError(status: status ?? 0, message: "Could not read the prompt images.")
        }
        images.append(EditorImage(mimeType: type, data: data.base64EncodedString()))
      }
      seed = AgentEditorSeed(text: message.text, images: images)
    }
    let result = try await client.post(
      message == nil ? "/api/agent/clone" : "/api/agent/fork",
      message.map { ["entryId": .string($0.entryId)] } ?? [:], query: query, as: Copy.self)
    agents.editorSeeds[result.agentFile] = seed
    await agents.refresh()
    open(result.agentFile)
  }

  private func open(_ path: String) {
    dismiss()
    onOpen(path)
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
