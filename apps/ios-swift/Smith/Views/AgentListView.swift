import SwiftUI

struct AgentListView: View {
  @Environment(AppModel.self) private var app
  @Environment(AgentsStore.self) private var agents
  @Binding var selection: String?
  @Binding var showNewAgent: Bool
  @Binding var showSettings: Bool
  @Binding var showArchived: Bool
  @State private var search = ""
  @State private var renaming: AgentSummary?
  @State private var newName = ""
  @State private var actionError: String?
  @State private var feedback = 0

  var body: some View {
    let sections = agents.sections(search: search)
    List(selection: $selection) {
      if let error = agents.error {
        Label(error, systemImage: "exclamationmark.triangle.fill")
          .foregroundStyle(.orange)
          .font(.footnote)
      }
      ForEach(sections) { section in
        Section {
          if section.agents.isEmpty {
            Text("No agents")
              .foregroundStyle(.secondary)
              .font(.subheadline)
          }
          ForEach(section.agents) { agent in
            AgentRow(agent: agent, showProject: section.id == "pinned")
              .tag(agent.path)
              .swipeActions(edge: .trailing) {
                Button(role: .destructive) {
                  archive(agent)
                } label: {
                  Label("Archive", systemImage: "archivebox")
                }
                pinButton(agent).tint(.orange)
              }
              .swipeActions(edge: .leading) {
                readButton(agent).tint(.blue)
              }
              .contextMenu { menu(agent) }
          }
        } header: {
          if section.id == "pinned" {
            Label("Pinned", systemImage: "pin.fill")
          } else {
            Text(section.title)
          }
        }
      }
      if !search.isEmpty && sections.allSatisfy(\.agents.isEmpty) {
        ContentUnavailableView.search(text: search)
      }
      Section {
      } footer: {
        footer
      }
    }
    .listStyle(.sidebar)
    .navigationTitle("Agents")
    .searchable(text: $search, prompt: "Search Agents")
    .refreshable { await agents.refresh() }
    .overlay {
      if !agents.loaded {
        ProgressView("Loading agents…")
      } else if sections.isEmpty && search.isEmpty {
        ContentUnavailableView {
          Label("No Agents", systemImage: "person.crop.circle.badge.questionmark")
        } description: {
          Text("Start an agent in a project folder on your Mac.")
        } actions: {
          Button("New Agent") { showNewAgent = true }
            .buttonStyle(.borderedProminent)
        }
      }
    }
    .toolbar {
      ToolbarItem(placement: .topBarLeading) {
        Menu {
          Button("Archived Agents", systemImage: "archivebox") { showArchived = true }
          Button("Settings", systemImage: "gear") { showSettings = true }
        } label: {
          Label("More", systemImage: "ellipsis")
        }
      }
      ToolbarItem(placement: .primaryAction) {
        Button("New Agent", systemImage: "square.and.pencil") { showNewAgent = true }
      }
    }
    .alert("Rename Agent", isPresented: renamingBinding) {
      TextField("Name", text: $newName)
      Button("Cancel", role: .cancel) {}
      Button("Rename") { rename() }
    }
    .alert("Something went wrong", isPresented: errorBinding) {
      Button("OK", role: .cancel) {}
    } message: {
      Text(actionError ?? "")
    }
    .sensoryFeedback(.impact(weight: .light), trigger: feedback)
  }

  private var footer: some View {
    HStack(spacing: 6) {
      Circle()
        .fill(agents.connected ? Color.green : Color.secondary)
        .frame(width: 7, height: 7)
      if let version = app.health?.version {
        Text("Smith \(version)")
      } else {
        Text("Smith")
      }
      Text("·")
      Text(app.client?.base.host() ?? "")
        .lineLimit(1)
    }
    .font(.footnote)
    .foregroundStyle(.secondary)
    .accessibilityElement(children: .combine)
  }

  @ViewBuilder
  private func menu(_ agent: AgentSummary) -> some View {
    Button("Rename", systemImage: "pencil") {
      newName = agent.displayTitle
      renaming = agent
    }
    pinButton(agent)
    readButton(agent)
    Divider()
    Button("Archive", systemImage: "archivebox", role: .destructive) { archive(agent) }
  }

  private func pinButton(_ agent: AgentSummary) -> some View {
    let pinned = agents.isPinned(agent)
    return Button(pinned ? "Unpin" : "Pin", systemImage: pinned ? "pin.slash" : "pin") {
      feedback += 1
      Task { await agents.togglePin(agent) }
    }
  }

  private func readButton(_ agent: AgentSummary) -> some View {
    let unread = agent.isUnread
    return Button(
      unread ? "Mark as Read" : "Mark as Unread",
      systemImage: unread ? "envelope.open" : "envelope.badge"
    ) {
      feedback += 1
      Task { await agents.setUnread(agent, !unread) }
    }
  }

  private func archive(_ agent: AgentSummary) {
    feedback += 1
    if selection == agent.path { selection = nil }
    Task {
      do { try await agents.archive(agent) } catch { actionError = error.localizedDescription }
    }
  }

  private func rename() {
    guard let agent = renaming else { return }
    let name = newName.trimmingCharacters(in: .whitespacesAndNewlines)
    renaming = nil
    guard !name.isEmpty else { return }
    Task {
      do { try await agents.rename(agent, to: name) } catch { actionError = error.localizedDescription }
    }
  }

  private var renamingBinding: Binding<Bool> {
    Binding(get: { renaming != nil }, set: { if !$0 { renaming = nil } })
  }

  private var errorBinding: Binding<Bool> {
    Binding(get: { actionError != nil }, set: { if !$0 { actionError = nil } })
  }
}

struct AgentRow: View {
  let agent: AgentSummary
  var showProject = false

  var body: some View {
    let status = AgentStatus(agent)
    HStack(alignment: .firstTextBaseline, spacing: 10) {
      StatusIndicator(status: status)
        .frame(width: 14)
      VStack(alignment: .leading, spacing: 3) {
        HStack(alignment: .firstTextBaseline) {
          Text(agent.displayTitle)
            .font(.body.weight(status == .done ? .semibold : .regular))
            .lineLimit(1)
          Spacer(minLength: 4)
          TimelineView(.periodic(from: .now, by: 60)) { context in
            Text(Format.relative(agent.activity, now: context.date))
              .font(.footnote)
              .foregroundStyle(.secondary)
              .monospacedDigit()
          }
        }
        if let subtitle {
          Text(subtitle)
            .font(.subheadline)
            .foregroundStyle(status == .waiting ? AnyShapeStyle(.orange) : AnyShapeStyle(.secondary))
            .lineLimit(2)
        }
      }
    }
    .padding(.vertical, 2)
    .accessibilityElement(children: .combine)
    .accessibilityValue(statusLabel(status))
  }

  private var subtitle: String? {
    var parts: [String] = []
    if showProject, let cwd = agent.cwd { parts.append(Format.projectName(cwd)) }
    switch AgentStatus(agent) {
    case .waiting: parts.append("Waits for your answer")
    case .pending: parts.append(agent.waiting ?? "Waiting")
    default:
      if let preview = agent.lastMessagePreview, !preview.isEmpty { parts.append(Format.plainText(preview)) }
    }
    return parts.isEmpty ? nil : parts.joined(separator: " · ")
  }

  private func statusLabel(_ status: AgentStatus) -> String {
    switch status {
    case .waiting: "Waiting for you"
    case .working: "Working"
    case .pending: "Pending"
    case .done: "Unread"
    case .idle: ""
    }
  }
}

struct StatusIndicator: View {
  let status: AgentStatus

  var body: some View {
    switch status {
    case .working:
      ProgressView()
        .controlSize(.mini)
    case .waiting:
      Image(systemName: "questionmark.circle.fill")
        .foregroundStyle(.orange)
        .font(.footnote)
    case .pending:
      Image(systemName: "clock")
        .foregroundStyle(.secondary)
        .font(.footnote)
    case .done:
      Circle()
        .fill(.tint)
        .frame(width: 9, height: 9)
    case .idle:
      Color.clear.frame(width: 9, height: 9)
    }
  }
}
