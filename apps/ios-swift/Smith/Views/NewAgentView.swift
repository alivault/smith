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
  var onStarted: (AgentRef) -> Void

  @State private var machine: String?
  @State private var project: String?
  @State private var otherPath = ""
  /// The draft of the chosen folder, which the composer uses.
  @State private var draft: ConversationStore?
  @State private var error: String?
  @State private var started = 0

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
                  Image(systemName: machine.isLocal ? "laptopcomputer" : "server.rack")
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
          if project == Self.other || agents.projects.isEmpty {
            TextField("~/code/project", text: $otherPath)
              .textInputAutocapitalization(.never)
              .autocorrectionDisabled()
              .font(.body.monospaced())
          } else if let project {
            Text(Format.shortPath(project))
              .font(.footnote.monospaced())
              .foregroundStyle(.secondary)
          }
        }
        if let error {
          Section {
            Label(error, systemImage: "exclamationmark.triangle.fill").foregroundStyle(.red)
          }
        }
      }
      .navigationTitle("New Agent")
      .scrollEdgeEffectStyle(.soft, for: .all)
      .navigationBarTitleDisplayMode(.inline)
      .toolbar {
        ToolbarItem(placement: .cancellationAction) {
          Button("Cancel", role: .cancel) { dismiss() }
        }
      }
      // The conversation's composer, on the draft: Send starts the agent.
      .safeAreaBar(edge: .bottom, spacing: 0) {
        if let draft {
          ComposerView(placeholder: "What should the agent do?", focusOnAppear: true)
            .environment(draft)
        }
      }
      .sensoryFeedback(.success, trigger: started)
      .onAppear {
        if machine == nil { machine = initial?.machine ?? SmithClient.localMachine }
        if project == nil { project = initial?.project ?? agents.projects.first ?? Self.other }
      }
      // A draft for each machine and folder (a typed folder after a pause).
      .task(id: DraftKey(machine: machineId, cwd: cwd)) {
        await makeDraft()
      }
      .onChange(of: draft?.startedAgentPath) { _, path in
        guard let path, let draft else { return }
        started += 1
        let agents = agents
        let folder = draft.state.cwd ?? cwd
        draft.stop()
        Task { await agents.ensureProject(folder) }
        dismiss()
        onStarted(AgentRef(draft.client.machine, path.isEmpty ? draft.api.agentPath : path))
      }
      .onChange(of: agents.projects) { _, projects in
        // The list loaded after the sheet opened.
        if project == Self.other && otherPath.isEmpty, let first = projects.first { project = first }
      }
    }
  }

  /// A new machine starts at its first project.
  private var machineBinding: Binding<String> {
    Binding(
      get: { machineId },
      set: { next in
        guard next != machineId else { return }
        machine = next
        project = machines.store(next).projects.first ?? Self.other
      })
  }

  /// The draft of the chosen folder (`/api/agent/new`), with the model
  /// and effort chosen in the one before. A new draft starts at the
  /// server's default model and effort (the settings default), as on the
  /// web.
  private func makeDraft() async {
    let folder = cwd
    guard !folder.isEmpty, machines.machine(machineId)?.reachable != false else {
      draft?.stop()
      draft = nil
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
      draft?.stop()
      next.start()
      draft = next
      error = nil
    } catch is CancellationError {
    } catch {
      draft?.stop()
      draft = nil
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

  private var shown: [AgentSummary] {
    let needle = search.trimmingCharacters(in: .whitespaces).lowercased()
    guard !needle.isEmpty else { return archived ?? [] }
    return (archived ?? []).filter {
      $0.displayTitle.lowercased().contains(needle)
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
          Label(error, systemImage: "exclamationmark.triangle.fill").foregroundStyle(.red)
        }
        ForEach(shown) { agent in
          Menu {
            Button("Restore", systemImage: "arrow.uturn.backward") { restore(agent, open: false) }
            Button("Restore and Open", systemImage: "arrow.up.forward.app") { restore(agent, open: true) }
          } label: {
            VStack(alignment: .leading, spacing: 3) {
              HStack {
                Text(agent.displayTitle).foregroundStyle(.primary).lineLimit(1)
                Spacer()
                Text(Format.relative(SmithDate.parse(agent.archivedAt) ?? agent.activity))
                  .font(.footnote)
                  .foregroundStyle(.secondary)
              }
              Text(Format.projectName(agent.project ?? agent.cwd ?? ""))
                .font(.subheadline)
                .foregroundStyle(.secondary)
            }
          }
          .tint(.primary)
          .swipeActions {
            Button("Restore", systemImage: "arrow.uturn.backward") { restore(agent, open: false) }
              .tint(.blue)
          }
        }
      }
      .overlay {
        if archived == nil {
          ProgressView()
        } else if shown.isEmpty {
          if search.isEmpty {
            ContentUnavailableView("No Archived Agents", systemImage: "archivebox")
          } else {
            ContentUnavailableView.search(text: search)
          }
        }
      }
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
        await load()
      }
    }
  }

  private func load() async {
    let client = agents.client
    do {
      archived = try await client.archivedAgents()
      error = nil
    } catch {
      self.error = error.localizedDescription
      if archived == nil { archived = [] }
    }
  }

  private func restore(_ agent: AgentSummary, open: Bool) {
    Task {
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
