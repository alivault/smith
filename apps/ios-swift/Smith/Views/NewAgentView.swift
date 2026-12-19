import SwiftUI

/// Start an agent: pick a machine (with several) and a project (or type a
/// folder on it), then send the first prompt from the conversation's
/// composer ("+", the model and effort, Send). The server keeps the choice
/// in a draft of this screen's viewer context (`/api/agent/new`): the
/// composer works on that draft, so its model and effort go to the draft,
/// and its first prompt starts the agent with them, as on the web.
struct NewAgentView: View {
  @Environment(AppModel.self) private var app
  @Environment(MachinesStore.self) private var machines
  @Environment(\.dismiss) private var dismiss
  /// The machine and project chosen when the sheet opens (a project's New
  /// Agent button); nil for the local machine's first project.
  var initial: ProjectRef? = nil
  var initialPrompt: String?
  @State private var insertedPrompt = false
  var onStarted: (AgentRef) -> Void

  @State private var machine: String?
  @State private var project: String?
  @State private var otherPath = ""
  /// The draft of the chosen folder, which the composer uses.
  @State private var draft: ConversationStore?
  @State private var error: String?
  @State private var started = 0
  @State private var readyKey: DraftKey?
  @State private var gitFolder: String?
  @State private var worktree = false
  @State private var branch = ""
  @State private var savedBranch = ""
  @State private var saving = false
  @State private var retry = 0

  private var key: DraftKey { DraftKey(machine: machineId, cwd: cwd, reachable: machines.machine(machineId)?.reachable != false, retry: retry) }

  private var starting: Bool { draft?.composerDraft.sending == true || draft?.startedAgentPath != nil }

  private static let other = "\u{0}other"

  private var cwd: String {
    project == Self.other || project == nil
      ? otherPath.trimmingCharacters(in: .whitespacesAndNewlines) : project!
  }

  private var machineId: String { machine ?? initial?.machine ?? SmithClient.localMachine }
  private var agents: AgentsStore { machines.store(machineId) }

  private struct DraftKey: Equatable {
    var machine: String
    var cwd: String
    var reachable: Bool
    var retry: Int
  }

  var body: some View {
    NavigationStack {
      Form {
        if machines.multiple {
          Section {
            Picker("Machine", selection: machineBinding) {
              ForEach(machines.machines) { machine in
                Label {
                  Text(machine.reachable ? machine.name : "\(machine.name) (\(machine.stateText))")
                } icon: {
                  Image(icon: machine.isLocal ? .laptop : .server)
                }
                .tag(machine.id)
                .selectionDisabled(!machine.reachable)
              }
            }
          } footer: {
            if let shown = machines.machine(machineId), !shown.reachable {
              Text("\(shown.name) is \(shown.stateText.lowercased()). Choose another machine.")
            }
          }
        }
        Section("Project") {
          Picker("Project", selection: $project) {
            ForEach(agents.projects, id: \.self) { path in
              Text(Format.projectName(path)).tag(Optional(path))
            }
            Text("Other Folder…").tag(Optional(Self.other))
          }
          if let project, project != Self.other {
            Text(Format.shortPath(project))
              .font(.footnote.monospaced())
              .foregroundStyle(.secondary)
          }
        }
        if project == Self.other || agents.projects.isEmpty {
          FolderChoice(client: agents.client, path: $otherPath).id(machineId)
        }
        if readyKey == key, let draft { AgentProfileSection(store: draft) }
        if readyKey == key, gitFolder != nil {
          Section {
            Toggle("New Git Worktree", isOn: Binding(get: { worktree }, set: { saveWorktree($0) }))
            if worktree {
              TextField("Automatic branch name", text: $branch)
                .textInputAutocapitalization(.never).autocorrectionDisabled()
                .onSubmit { saveWorktree(true) }
              if branch != savedBranch { Button("Save Branch") { saveWorktree(true) } }
            }
            if saving { ProgressView() }
          } footer: { Text("The first prompt creates the worktree and its branch.") }
        } else if !cwd.isEmpty && key.reachable && readyKey != key && error == nil {
          ProgressView("Preparing draft…")
        }
        if let error {
          Section {
            Label(error, icon: .warning).foregroundStyle(.red)
            Button("Reload Draft") { retry += 1 }
          }
        }
      }
      .disabled(saving || starting)
      .interactiveDismissDisabled(saving || starting)
      .navigationTitle("New Agent")
      .scrollEdgeEffectStyle(.soft, for: .all)
      .navigationBarTitleDisplayMode(.inline)
      .toolbar {
        ToolbarItem(placement: .cancellationAction) {
          Button("Cancel", role: .cancel) { dismiss() }.disabled(saving || starting)
        }
      }
      // The conversation's composer, on the draft: Send starts the agent.
      .safeAreaBar(edge: .bottom, spacing: 0) {
        // Keep the composer's text and attachments when switching folders.
        // It cannot send until the server has confirmed the new draft.
        if let draft {
          ComposerView(placeholder: "What should the agent do?", focusOnAppear: true)
            .environment(draft)
            .modifier(SlashActions(store: draft))
            .disabled(readyKey != key || saving || (worktree && branch != savedBranch))
        }
      }
      .sensoryFeedback(.success, trigger: started)
      .onAppear {
        if machine == nil { machine = initial?.machine ?? SmithClient.localMachine }
        if project == nil {
          if let folder = initial?.project, !agents.projects.contains(folder) {
            project = Self.other
            otherPath = folder
          } else {
            project = initial?.project ?? agents.projects.first ?? Self.other
          }
        }
      }
      // A draft for each machine and folder (a typed folder after a pause).
      .task(id: key) {
        guard !starting else { return }
        await makeDraft()
      }
      .onChange(of: draft?.startedAgentPath) { _, path in
        guard let path, let draft else { return }
        started += 1
        let agents = machines.store(draft.client.machine)
        let folder = draft.state.cwd ?? readyKey?.cwd ?? cwd
        draft.stop()
        Task { await agents.ensureProject(folder) }
        dismiss()
        onStarted(AgentRef(draft.client.machine, path.isEmpty ? draft.api.agentPath : path))
      }
      .onChange(of: agents.projects) { _, projects in
        // The list loaded after the sheet opened.
        if !starting && project == Self.other && otherPath.isEmpty, let first = projects.first { project = first }
      }
    }
  }

  private func saveWorktree(_ enabled: Bool) {
    guard !saving, let gitFolder, let draft else { return }
    let name = enabled ? branch.trimmingCharacters(in: .whitespacesAndNewlines) : ""
    saving = true
    Task {
      defer { saving = false }
      do {
        try await draft.client.post("/api/agent/draft-worktree", ["cwd": .string(gitFolder), "enabled": .bool(enabled), "branch": .string(name)], query: [("context", draft.api.context)])
        guard self.draft === draft else { return }
        worktree = enabled
        branch = name
        savedBranch = name
        error = nil
      } catch {
        if self.draft === draft { self.error = error.localizedDescription; readyKey = nil }
      }
    }
  }

  /// A new machine starts at its first project.
  private var machineBinding: Binding<String> {
    Binding(
      get: { machineId },
      set: { next in
        guard !starting, next != machineId else { return }
        machine = next
        otherPath = ""
        project = machines.store(next).projects.first ?? Self.other
      })
  }

  /// The draft of the chosen folder (`/api/agent/new`), with the model
  /// and effort chosen in the one before. A new draft starts at the
  /// server's default model and effort (the settings default), as on the
  /// web.
  private func makeDraft() async {
    let request = key
    readyKey = nil
    error = nil
    let folder = cwd
    guard !folder.isEmpty, machines.machine(machineId)?.reachable != false else {
      draft?.stop()
      return
    }
    if project == Self.other || agents.projects.isEmpty {
      // A typed folder: after a pause.
      try? await Task.sleep(for: .milliseconds(600))
      guard !Task.isCancelled else { return }
    }
    let client = agents.client
    let context = app.newAgentContext
    struct Draft: Decodable {
      var cwd: String
      var agentKey: String
    }
    do {
      let made = try await client.post(
        "/api/agent/new", ["cwd": .string(folder)], query: [("context", context)], as: Draft.self)
      guard !Task.isCancelled else { return }
      let next = ConversationStore(client: client, context: context, agentPath: made.agentKey)
      if let model = draft?.chosenModel { await next.setModel(model) }
      if let level = draft?.chosenThinking { await next.setThinking(level) }
      guard !Task.isCancelled else { return }
      struct Worktree: Decodable { let gitRepository, enabled: Bool; let branch: String? }
      var option: Worktree?
      if !app.isDemo {
        do {
          option = try await client.get("/api/agent/draft-worktree", [("context", context), ("cwd", made.cwd)])
        } catch let failure as APIError where failure.status == 404 { /* Older server. */ }
      }
      guard !Task.isCancelled, request == key else { return }
      gitFolder = option?.gitRepository == true ? made.cwd : nil
      worktree = option?.enabled == true
      savedBranch = option?.branch ?? ""
      branch = savedBranch
      readyKey = request
      // Each server draft has its own key. Move unsent input to an empty
      // draft when switching folders, but never move it to another machine.
      if let previous = draft, previous.client == next.client,
        previous.composerDraft !== next.composerDraft, !previous.composerDraft.sending,
        previous.composerDraft.importing == 0, next.composerDraft.serialized.isEmpty,
        next.composerDraft.images.isEmpty, next.composerDraft.sourceComments.isEmpty {
        next.composerDraft.restore(previous.composerDraft.serialized)
        next.composerDraft.images = previous.composerDraft.images
        next.composerDraft.restoreSourceComments(previous.composerDraft.takeSourceComments())
        previous.composerDraft.replace("")
        previous.composerDraft.images = []
      }
      if !insertedPrompt, let initialPrompt, initial?.machine == machineId, initial?.project == folder {
        insertedPrompt = true
        next.insertPrompt(initialPrompt)
      }
      draft?.stop()
      next.start()
      draft = next
      error = nil
    } catch is CancellationError {
    } catch {
      guard !Task.isCancelled, request == key else { return }
      draft?.stop()
      self.error = error.localizedDescription
    }
  }
}

/// The archived agents of a machine, newest first. Restore brings one back
/// to the list. With several machines, a picker chooses the machine.
struct ArchivedView: View {
  @Environment(MachinesStore.self) private var machines
  @Environment(\.dismiss) private var dismiss
  var onOpen: (AgentRef) -> Void

  @State private var machine = SmithClient.localMachine
  private var agents: AgentsStore { machines.store(machine) }

  @State private var archived: [AgentSummary]?
  @State private var search = ""
  @State private var error: String?
  @State private var restored = 0
  @State private var restoring = false
  @State private var liveOnly = false

  private var shown: [AgentSummary] {
    let needle = search.trimmingCharacters(in: .whitespaces).lowercased()
    let candidates = (archived ?? []).filter { !liveOnly || SidebarStatus.live.matches($0) }
    guard !needle.isEmpty else { return candidates }
    return candidates.filter {
      $0.id.lowercased().contains(needle) || $0.displayTitle.lowercased().contains(needle)
        || Format.projectName($0.project ?? $0.cwd ?? "").lowercased().contains(needle)
    }
  }

  var body: some View {
    NavigationStack {
      List {
        if machines.multiple {
          Picker("Machine", selection: $machine) {
            ForEach(machines.machines) { machine in
              Text(machine.name).tag(machine.id)
            }
          }
        }
        if let error {
          Label(error, icon: .warning).foregroundStyle(.red)
        }
        if archived?.contains(where: { SidebarStatus.live.matches($0) }) == true || liveOnly {
          Toggle("Live Jobs Only", isOn: $liveOnly)
        }
        if let archived, shown.isEmpty && error == nil {
          if !search.isEmpty { ContentUnavailableView.search(text: search) }
          else { ContentUnavailableView(archived.isEmpty ? "No Archived Agents" : "No Live Jobs", icon: .archive) }
        }
        ForEach(shown) { agent in
          Menu {
            Button("Open Archived Agent", systemImage: "bubble.left") {
              dismiss()
              onOpen(AgentRef(machine, agent.path))
            }
            Button("Restore", icon: .restore) { restore(agent, open: false) }
            Button("Restore and Open", icon: .restoreAndOpen) { restore(agent, open: true) }
          } label: {
            VStack(alignment: .leading, spacing: 3) {
              HStack {
                Text(agent.displayTitle).foregroundStyle(.primary).lineLimit(1)
                Spacer()
                Text(Format.relative(SmithDate.parse(agent.archivedAt) ?? agent.activity))
                  .font(.footnote)
                  .foregroundStyle(.secondary)
              }
              if SidebarStatus.live.matches(agent) {
                Label("Live Jobs", systemImage: "terminal").font(.caption).foregroundStyle(.green)
              }
              Text(Format.projectName(agent.project ?? agent.cwd ?? ""))
                .font(.subheadline)
                .foregroundStyle(.secondary)
            }
          }
          .tint(.primary)
          .swipeActions {
            Button("Restore", icon: .restore) { restore(agent, open: false) }
              .tint(.blue)
          }
        }
      }
      .overlay {
        if restoring || archived == nil {
          SmithLoader()
        }
      }
      .disabled(restoring)
      .searchable(text: $search)
      .refreshable { await load() }
      .navigationTitle("Archived")
      .scrollEdgeEffectStyle(.soft, for: .all)
      .navigationBarTitleDisplayMode(.inline)
      .toolbar {
        ToolbarItem(placement: .confirmationAction) {
          Button("Done") { dismiss() }
        }
      }
      .sensoryFeedback(.success, trigger: restored)
      .task(id: machine) {
        archived = nil
        liveOnly = false
        error = nil
        await load()
      }
    }
  }

  private func load() async {
    let client = agents.client
    do {
      let response = try await client.archivedAgents()
      guard !Task.isCancelled, machine == client.machine else { return }
      archived = response
      error = nil
    } catch {
      guard !Task.isCancelled, machine == client.machine else { return }
      self.error = error.localizedDescription
      if archived == nil { archived = [] }
    }
  }

  private func restore(_ agent: AgentSummary, open: Bool) {
    guard !restoring else { return }
    restoring = true
    let agents = agents
    Task {
      defer { restoring = false }
      do {
        try await agents.restore(agent)
        restored += 1
        archived?.removeAll { $0.id == agent.id }
        if open {
          dismiss()
          onOpen(AgentRef(machine, agent.path))
        }
      } catch {
        self.error = error.localizedDescription
      }
    }
  }
}
