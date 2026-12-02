import SwiftUI

/// The agent list: a heading for each machine of the hub (when there is
/// more than one), and under it the machine's projects with their agents.
/// With `project`, the "Show All" page of one project.
struct AgentListView: View {
  @Environment(MachinesStore.self) private var machines
  /// The "Show All" page of one project: all its agents, without the
  /// Pinned section or the More menu.
  var project: ProjectRef? = nil
  @Binding var selection: AgentRef?
  @Binding var showNewAgent: Bool
  @Binding var newAgentProject: ProjectRef?
  @Binding var showSettings: Bool
  @Binding var showArchived: Bool
  @State private var search = ""
  @State private var renaming: AgentRefSummary?
  @State private var newName = ""
  @State private var actionError: String?
  @State private var feedback = 0
  /// The project whose "Show All" page is open.
  @State private var projectPage: ProjectRef?
  /// The project to remove from the list, while the confirmation shows.
  @State private var removing: ProjectRef?
  /// The machine to rename, and the new name.
  @State private var renamingMachine: MachineInfo?
  @State private var machineName = ""
  /// The machine to remove from the hub, while the confirmation shows.
  @State private var removingMachine: MachineInfo?
  /// Add Machine or Repair Connection, while its sheet shows.
  @State private var setupMode: MachineSetupMode?
  /// Opens Settings at a machine's page.
  var openMachine: (String) -> Void = { _ in }

  /// An agent of a machine, for the rename alert.
  struct AgentRefSummary {
    var machine: String
    var agent: AgentSummary
  }

  private struct Group: Identifiable {
    var machine: MachineInfo
    var store: AgentsStore
    var sections: [AgentsStore.Section]
    var id: String { machine.id }
  }

  private var groups: [Group] {
    let shown = project.map { page in machines.machines.filter { $0.id == page.machine } } ?? machines.machines
    return shown.map { machine in
      let store = machines.store(machine.id)
      // A machine that is not online shows no rows (its stream is closed).
      let sections =
        machine.reachable || !machines.multiple ? store.sections(search: search, project: project?.project) : []
      return Group(machine: machine, store: store, sections: sections)
    }
  }

  var body: some View {
    let groups = groups
    let headings = machines.multiple && project == nil
    List(selection: $selection) {
      ForEach(groups) { group in
        let machine = group.machine
        let folded = headings && search.isEmpty && machines.collapsed.contains(machine.id)
        if headings && (search.isEmpty || !group.sections.isEmpty) {
          Section {
            if !folded && !machine.reachable {
              Text(machine.problemText ?? "\(machine.name) is \(machine.stateText.lowercased()).")
                .font(.subheadline)
                .foregroundStyle(.secondary)
            }
          } header: {
            MachineHeader(
              machine: machine, store: group.store, folded: folded, hub: machines.hubVersion,
              actions: .init(
                toggle: {
                  withAnimation(.snappy(duration: 0.25)) { machines.setCollapsed(machine.id, !folded) }
                },
                newAgent: { newAgent(machine.id, nil) },
                details: { openMachine(machine.id) },
                rename: {
                  machineName = machine.label
                  renamingMachine = machine
                },
                remove: { removingMachine = machine },
                repair: { setupMode = .repair(machine.id) },
                addMachine: { setupMode = .add },
                run: { action in runMachineAction(machine, action) }))
          }
        }
        if !folded && (machine.reachable || !headings) {
          if let error = group.store.error {
            Label(error, systemImage: "exclamationmark.triangle.fill")
              .foregroundStyle(.orange)
              .font(.footnote)
          }
          MachineSections(
            sections: group.sections, search: search, projectPage: project?.project, selection: $selection,
            feedback: $feedback,
            actions: .init(
              newAgent: { newAgent(machine.id, $0) },
              showAll: { projectPage = ProjectRef(machine.id, $0) },
              remove: { removing = ProjectRef(machine.id, $0) },
              rename: { agent in
                newName = agent.displayTitle
                renaming = AgentRefSummary(machine: machine.id, agent: agent)
              },
              failed: { actionError = $0 })
          )
          .environment(group.store)
        }
      }
      if !search.isEmpty && groups.allSatisfy({ $0.sections.allSatisfy(\.rows.isEmpty) }) {
        ContentUnavailableView.search(text: search)
      }
    }
    .listStyle(.sidebar)
    .scrollEdgeEffectStyle(.soft, for: .all)
    .navigationTitle(project?.project.map(Format.projectName) ?? "Agents")
    .toolbar {
      // The project's page: its icon before the large title.
      if let folder = project?.project {
        ToolbarItem(placement: .largeTitle) {
          HStack(spacing: 10) {
            ProjectIcon(project: folder, size: 28)
            Text(Format.projectName(folder))
              .font(.largeTitle.bold())
              .lineLimit(1)
          }
          .frame(maxWidth: .infinity, alignment: .leading)
          .accessibilityElement(children: .combine)
          .accessibilityAddTraits(.isHeader)
        }
      }
    }
    #if DEBUG
      // Checks: `-openProject <folder>` opens the project's page (of
      // `-openMachine`, else the local machine).
      .task {
        let defaults = UserDefaults.standard
        guard project == nil, let folder = defaults.string(forKey: "openProject") else { return }
        try? await Task.sleep(for: .seconds(1.5))
        projectPage = ProjectRef(defaults.string(forKey: "openMachine") ?? SmithClient.localMachine, folder)
      }
    #endif
    .navigationDestination(item: $projectPage) { page in
      AgentListView(
        project: page, selection: $selection, showNewAgent: $showNewAgent,
        newAgentProject: $newAgentProject, showSettings: $showSettings, showArchived: $showArchived,
        openMachine: openMachine
      )
      .environment(machines.store(page.machine))
    }
    .searchable(text: $search, prompt: "Search Agents")
    .refreshable { await machines.refresh() }
    .overlay {
      if !machines.local.loaded {
        ProgressView("Loading agents…")
      } else if !machines.multiple && groups.allSatisfy(\.sections.isEmpty) && search.isEmpty && project == nil {
        ContentUnavailableView {
          Label("No Agents", systemImage: "person.crop.circle.badge.questionmark")
        } description: {
          Text("Start an agent in a project folder on your Mac.")
        } actions: {
          Button("New Agent") { newAgent(SmithClient.localMachine, nil) }
            .buttonStyle(.borderedProminent)
        }
      }
    }
    .toolbar {
      if project == nil {
        ToolbarItem(placement: .topBarLeading) {
          Menu {
            Button("Archived Agents", systemImage: "archivebox") { showArchived = true }
            Button("Settings", systemImage: "gear") { showSettings = true }
          } label: {
            Label("More", systemImage: "ellipsis")
          }
        }
      }
      ToolbarItem(placement: .primaryAction) {
        // On a project's page, in that project.
        Button("New Agent", systemImage: "square.and.pencil") {
          newAgent(project?.machine ?? SmithClient.localMachine, project?.project)
        }
        .accessibilityLabel(project?.project.map { "New agent in \(Format.projectName($0))" } ?? "New Agent")
      }
    }
    .alert("Rename Agent", isPresented: renamingBinding) {
      TextField("Name", text: $newName)
      Button("Cancel", role: .cancel) {}
      Button("Rename") { rename() }
    }
    .alert("Rename Machine", isPresented: renamingMachineBinding) {
      TextField("Name", text: $machineName)
      Button("Cancel", role: .cancel) {}
      Button("Rename") { renameMachine() }
    }
    .modifier(RemoveMachineDialog(removing: $removingMachine) { machine in runMachineAction(machine, .remove) })
    .sheet(item: $setupMode) { mode in MachineSetupView(mode: mode) }
    .alert("Something went wrong", isPresented: errorBinding) {
      Button("OK", role: .cancel) {}
    } message: {
      Text(actionError ?? "")
    }
    .sensoryFeedback(.impact(weight: .light), trigger: feedback)
    .modifier(
      RemoveProjectDialog(removing: $removing) { ref in
        if let folder = ref.project { machines.store(ref.machine).removeFromList(folder) }
      })
  }

  private func runMachineAction(_ machine: MachineInfo, _ action: MachineAction) {
    feedback += 1
    Task {
      do {
        switch action {
        case .update: try await machines.update([machine.id])
        case .retry: try await machines.act(machine.id, "retry")
        case .enable: try await machines.act(machine.id, "enable")
        case .disable: try await machines.act(machine.id, "disable")
        case .remove: try await machines.act(machine.id, "remove")
        case .copyTarget: UIPasteboard.general.string = machine.target
        }
      } catch {
        actionError = error.localizedDescription
      }
    }
  }

  private func renameMachine() {
    guard let machine = renamingMachine else { return }
    let name = machineName.trimmingCharacters(in: .whitespacesAndNewlines)
    renamingMachine = nil
    guard !name.isEmpty, name != machine.label else { return }
    Task {
      do { try await machines.act(machine.id, "rename", ["label": .string(name)]) } catch {
        actionError = error.localizedDescription
      }
    }
  }

  private var renamingMachineBinding: Binding<Bool> {
    Binding(get: { renamingMachine != nil }, set: { if !$0 { renamingMachine = nil } })
  }

  private func newAgent(_ machine: String, _ project: String?) {
    newAgentProject = ProjectRef(machine, project)
    showNewAgent = true
  }

  private func rename() {
    guard let target = renaming else { return }
    let name = newName.trimmingCharacters(in: .whitespacesAndNewlines)
    renaming = nil
    guard !name.isEmpty else { return }
    let store = machines.store(target.machine)
    Task {
      do { try await store.rename(target.agent, to: name) } catch { actionError = error.localizedDescription }
    }
  }

  private var renamingBinding: Binding<Bool> {
    Binding(get: { renaming != nil }, set: { if !$0 { renaming = nil } })
  }

  private var errorBinding: Binding<Bool> {
    Binding(get: { actionError != nil }, set: { if !$0 { actionError = nil } })
  }
}

/// A machine action of the heading menu and the machine page.
enum MachineAction {
  case update, retry, enable, disable, remove, copyTarget
}

/// A machine's heading: its icon, name, and state dot; folded, what works
/// or waits on it. A tap folds the machine; a long press opens its menu
/// (the web's machine context menu).
private struct MachineHeader: View {
  let machine: MachineInfo
  let store: AgentsStore
  let folded: Bool
  /// The hub's version, for Update.
  let hub: String?
  let actions: Actions
  @State private var lastToggle = Date.distantPast

  struct Actions {
    var toggle: () -> Void
    var newAgent: () -> Void
    var details: () -> Void
    var rename: () -> Void
    var remove: () -> Void
    var repair: () -> Void
    var addMachine: () -> Void
    var run: (MachineAction) -> Void
  }

  /// A tap runs both the menu's primary action and the tap gesture: the
  /// second is dropped.
  private func toggleOnce() {
    guard Date.now.timeIntervalSince(lastToggle) > 0.4 else { return }
    lastToggle = .now
    actions.toggle()
  }

  var body: some View {
    let statuses = machine.reachable ? store.allAgents.map(AgentStatus.init) : []
    let working = statuses.filter { $0 == .working }.count
    let waiting = statuses.filter { $0 == .waiting }.count
    Menu {
      MachineMenu(machine: machine, hub: hub, actions: actions)
    } label: {
      HStack(spacing: 8) {
        Image(systemName: machine.isLocal ? "laptopcomputer" : "server.rack")
          .font(.headline)
          .foregroundStyle(.secondary)
        Text(machine.name)
          .font(.title3.bold())
          .foregroundStyle(Color(.label))
          .lineLimit(1)
        MachineStateDot(machine: machine)
        if machine.updating {
          HStack(spacing: 4) {
            ProgressView().controlSize(.mini)
            Text(machine.updateStepText)
          }
          .font(.caption)
          .foregroundStyle(.secondary)
        }
        if folded && (working > 0 || waiting > 0) {
          FoldedActivity(working: working, waiting: waiting)
        }
        Spacer(minLength: 8)
        Image(systemName: "chevron.down")
          .font(.footnote.weight(.semibold))
          .foregroundStyle(Color(.label))
          .rotationEffect(.degrees(folded ? -90 : 0))
          .frame(minWidth: 28)
          .accessibilityHidden(true)
      }
      .padding(.top, 8)
      .textCase(nil)
      .contentShape(.rect)
    } primaryAction: {
      toggleOnce()
    }
    .buttonStyle(.plain)
    .simultaneousGesture(TapGesture().onEnded { toggleOnce() })
    .accessibilityElement(children: .ignore)
    .accessibilityLabel(machine.name)
    .accessibilityValue(
      [
        machine.stateText,
        folded ? "collapsed" : "expanded",
        working > 0 ? "\(working) working" : nil,
        waiting > 0 ? "\(waiting) waiting for you" : nil,
      ].compactMap { $0 }.joined(separator: ", "))
    .accessibilityAddTraits([.isHeader, .isButton])
    .accessibilityAction { actions.toggle() }
    .accessibilityActions {
      if machine.reachable { Button("New Agent on \(machine.name)", action: actions.newAgent) }
      Button("Manage Machines", action: actions.details)
      Button("Add Machine", action: actions.addMachine)
      if machine.canRepair { Button("Repair Connection", action: actions.repair) }
      if !machine.isLocal {
        Button("Rename", action: actions.rename)
        Button(machine.enabled ? "Disable" : "Enable") { actions.run(machine.enabled ? .disable : .enable) }
        Button("Remove \(machine.name)", action: actions.remove)
      }
    }
    .accessibilityIdentifier("machine-header")
  }
}

/// The menu of a machine heading, in the web's order: the status, new
/// agents, the update, the connection, and the machine's settings.
private struct MachineMenu: View {
  let machine: MachineInfo
  let hub: String?
  let actions: MachineHeader.Actions

  var body: some View {
    Section(machine.name) {
      Text(machine.statusText())
      if let problem = machine.problemText, !problem.isEmpty { Text(problem) }
    }
    if machine.canRepair {
      Button("Repair Connection…", systemImage: "wrench.and.screwdriver", action: actions.repair)
    }
    Section {
      Button("New Agent on \(machine.name)", systemImage: "square.and.pencil", action: actions.newAgent)
        .disabled(machine.state != .online)
      if machine.updating {
        Button(machine.updateStepText, systemImage: "arrow.down.circle") {}
          .disabled(true)
      } else if let hub, machine.canUpdate(hub: hub) {
        Button("Update to \(hub)", systemImage: "arrow.down.circle") { actions.run(.update) }
      }
    }
    if !machine.isLocal {
      Menu("Connection", systemImage: "network") {
        Button("Reconnect", systemImage: "arrow.clockwise") { actions.run(.retry) }
          .disabled(!machine.enabled || machine.state == .connecting)
        Button("Repair Connection…", systemImage: "wrench.and.screwdriver", action: actions.repair)
          .disabled(!machine.enabled)
        Button("Copy SSH Target", systemImage: "doc.on.doc") { actions.run(.copyTarget) }
      }
    }
    Section {
      Button("Manage Machines…", systemImage: "gearshape", action: actions.details)
      Button("Add Machine…", systemImage: "plus", action: actions.addMachine)
      if !machine.isLocal {
        Button("Rename…", systemImage: "pencil", action: actions.rename)
        Button(
          machine.enabled ? "Disable" : "Enable", systemImage: machine.enabled ? "pause.circle" : "play.circle"
        ) { actions.run(machine.enabled ? .disable : .enable) }
      }
    }
    if !machine.isLocal {
      Button("Remove \(machine.name)…", systemImage: "trash", role: .destructive, action: actions.remove)
    }
  }
}

/// The confirmation of Remove for a machine, with the web's text.
struct RemoveMachineDialog: ViewModifier {
  @Binding var removing: MachineInfo?
  let remove: (MachineInfo) -> Void

  func body(content: Content) -> some View {
    content.confirmationDialog(
      removing.map { "Remove \($0.name)?" } ?? "",
      isPresented: Binding(get: { removing != nil }, set: { if !$0 { removing = nil } }),
      titleVisibility: .visible, presenting: removing
    ) { machine in
      Button("Remove", role: .destructive) { remove(machine) }
    } message: { machine in
      Text(
        "This hub stops showing \(machine.name). Smith and its agents keep running on \(machine.name). To add it again, use Add Machine with the SSH target \(machine.target ?? "")."
      )
    }
  }
}

/// A machine's state as a dot: green online, orange needs attention, gray
/// offline or turned off.
struct MachineStateDot: View {
  let machine: MachineInfo

  var body: some View {
    Circle()
      .fill(color)
      .frame(width: 8, height: 8)
      .accessibilityHidden(true)
  }

  private var color: Color {
    if !machine.enabled { return Color(.tertiaryLabel) }
    switch machine.state {
    case .online: return .green
    case .attention: return .orange
    case .connecting: return .yellow
    case .offline, .disabled: return Color(.tertiaryLabel)
    }
  }
}

/// The project sections of one machine (its `AgentsStore` comes from the
/// environment): Pinned, then each project with its first agents.
private struct MachineSections: View {
  @Environment(AgentsStore.self) private var agents
  let sections: [AgentsStore.Section]
  let search: String
  /// The project of a "Show All" page, else nil.
  let projectPage: String?
  @Binding var selection: AgentRef?
  @Binding var feedback: Int
  let actions: Actions
  @AppStorage("showMessagePreviews") private var showPreviews = false
  /// The header's plus and chevron, and the gap between them: they grow
  /// with the text (measured at the default size: 17 and 12 pt wide).
  @ScaledMetric(relativeTo: .title3) private var plusWidth: CGFloat = 17
  @ScaledMetric(relativeTo: .footnote) private var chevronWidth: CGFloat = 12
  @ScaledMetric(relativeTo: .title3) private var plusGap: CGFloat = 16

  /// What the list does for a row or a header (the alerts are the list's).
  struct Actions {
    var newAgent: (String?) -> Void
    var showAll: (String) -> Void
    var remove: (String) -> Void
    var rename: (AgentSummary) -> Void
    var failed: (String) -> Void
  }

  private var project: String? { projectPage }

  var body: some View {
    ForEach(sections) { section in
      if project == nil {
        // A tap on the header folds the section (the chevron turns). Our
        // own header, not `Section(isExpanded:)`: the system header took
        // a long press as a tap, so it had no context menu.
        let folded = search.isEmpty && agents.collapsed.contains(section.id)
        Section {
          if !folded { sectionRows(section) }
        } header: {
          header(section, folded: folded)
        }
      } else {
        Section {
          sectionRows(section)
        } header: {
          header(section, folded: false)
        }
      }
    }
  }

  private func ref(_ agent: AgentSummary) -> AgentRef { AgentRef(agents.machine, agent.path) }

  @ViewBuilder
  private func sectionRows(_ section: AgentsStore.Section) -> some View {
    if section.rows.isEmpty {
      Text("No agents")
        .foregroundStyle(.secondary)
        .font(.subheadline)
    }
    ForEach(section.rows) { row in
      let agent = row.agent
      AgentRow(row: row, showProject: section.id == "pinned", showPreview: showPreviews) { expanded in
        withAnimation(.snappy(duration: 0.25)) { agents.setExpanded(row, expanded) }
      }
        .tag(ref(agent))
        // On a project page (pushed in the sidebar's stack), a tap
        // opens the agent also where the list's selection takes no
        // tap (iPhone).
        .simultaneousGesture(
          TapGesture().onEnded { if project != nil { selection = ref(agent) } }, isEnabled: project != nil)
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
    if project == nil && section.hiddenCount > 0 {
      // A navigation row to the project's page with all its agents.
      Button {
        actions.showAll(section.id)
      } label: {
        HStack {
          Text("Show All")
            .foregroundStyle(.tint)
          Spacer()
          Text("\(section.total)")
            .foregroundStyle(.secondary)
            .monospacedDigit()
          Image(systemName: "chevron.right")
            .font(.footnote.weight(.semibold))
            .foregroundStyle(.tertiary)
        }
        .contentShape(.rect)
      }
      .buttonStyle(.plain)
      .accessibilityLabel("Show All, \(section.total) agents in \(section.title)")
      .accessibilityIdentifier("show-all-agents")
    }
  }

  private func toggle(_ id: String) {
    guard search.isEmpty else { return }
    withAnimation(.snappy(duration: 0.25)) { agents.setCollapsed(id, !agents.collapsed.contains(id)) }
  }

  /// A section's header: the project's icon and name (or Pinned). Folded,
  /// it shows what works or waits, so that it is not missed.
  private func header(_ section: AgentsStore.Section, folded: Bool) -> some View {
    let statuses = section.rows.map { AgentStatus($0.agent) }
    let working = statuses.filter { $0 == .working }.count
    let waiting = statuses.filter { $0 == .waiting }.count
    let count = section.id == "pinned" ? section.rows.count : max(section.total, section.rows.count)
    let title = section.id == "pinned" ? "Pinned" : section.title
    return HStack(spacing: 6) {
      if section.id == "pinned" {
        Image(systemName: "pin.fill")
          .foregroundStyle(.secondary)
        Text("Pinned")
      } else {
        // On the project page the title names it, with the icon; the
        // header tells its folder.
        if project == nil {
          ProjectIcon(project: section.id, size: 15)
        }
        Text(project != nil ? (section.subtitle ?? section.title) : section.title)
          .lineLimit(1)
      }
      if folded && (working > 0 || waiting > 0) {
        FoldedActivity(working: working, waiting: waiting)
      }
    }
    // Room for the plus and the chevron on the right (an overlay), so a
    // long name ends before them.
    .padding(
      .trailing,
      project != nil ? 0 : max(28, chevronWidth) + (section.id == "pinned" ? 0 : plusWidth + plusGap + 8))
    .frame(maxWidth: .infinity, alignment: .leading)
    .contentShape(.rect)
    .accessibilityElement(children: .combine)
    .accessibilityLabel(title)
    .accessibilityValue(
      [
        project == nil ? (folded ? "collapsed" : "expanded") : nil,
        count == 1 ? "1 agent" : "\(count) agents",
        working > 0 ? "\(working) working" : nil,
        waiting > 0 ? "\(waiting) waiting for you" : nil,
      ].compactMap { $0 }.joined(separator: ", "))
    .modifier(
      HeaderActions(
        mode: project != nil ? .none : section.id == "pinned" ? .fold : .foldAndMenu,
        toggle: { toggle(section.id) }, newAgent: { newAgent(in: section.id) }, remove: { actions.remove(section.id) }))
    .accessibilityActions {
      if project == nil && section.id != "pinned" {
        Button("New Agent") { newAgent(in: section.id) }
        Button("Remove from List") { actions.remove(section.id) }
      }
    }
    .overlay(alignment: .trailing) {
      if project == nil {
        // About 16 pt (at the default size) between the plus and the
        // chevron: their frames are wider than they are, so the spacing
        // takes off the empty sides (the hit areas overlap a little).
        HStack(spacing: plusGap - max(0, (44 - plusWidth) / 2) - max(0, (28 - chevronWidth) / 2)) {
          // New Agent in this project, as the web's heading button: a 44 pt
          // target that does not make the header taller.
          if section.id != "pinned" {
            Button {
              newAgent(in: section.id)
            } label: {
              // A circled plus in the header's font (it scales with the
              // text), as in other apps' section headers.
              Image(systemName: "plus.circle")
                .fontWeight(.regular)
                // Not the accent tint of a borderless button.
                .foregroundStyle(Color(.secondaryLabel))
                .frame(minWidth: 44, minHeight: 44)
                .contentShape(.rect)
            }
            .buttonStyle(.borderless)
            .accessibilityLabel("New agent in \(section.title)")
            .accessibilityIdentifier("project-new-agent")
          }
          // The folding chevron, as the system's.
          Image(systemName: "chevron.down")
            .font(.footnote.weight(.semibold))
            .foregroundStyle(Color(.label))
            .rotationEffect(.degrees(folded ? -90 : 0))
            .frame(minWidth: 28, minHeight: 44)
            .allowsHitTesting(false)
            .accessibilityHidden(true)
        }
        .padding(.vertical, -12)
      }
    }
  }

  private func newAgent(in project: String?) { actions.newAgent(project) }

  @ViewBuilder
  private func menu(_ agent: AgentSummary) -> some View {
    Button("Rename", systemImage: "pencil") { actions.rename(agent) }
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
    if selection == ref(agent) { selection = nil }
    Task {
      do { try await agents.archive(agent) } catch { actions.failed(error.localizedDescription) }
    }
  }

}


struct AgentRow: View {
  let row: AgentTreeRow
  var showProject = false
  var showPreview = false
  var onToggle: ((Bool) -> Void)?
  /// The columns of the nesting arrow and the status: fixed, so titles
  /// line up, and as large as the text.
  @ScaledMetric(relativeTo: .body) private var arrowWidth: CGFloat = 14
  @ScaledMetric(relativeTo: .body) private var statusWidth: CGFloat = 16

  private var agent: AgentSummary { row.agent }
  private var nested: Bool { row.depth > 0 }

  var body: some View {
    let status = AgentStatus(agent)
    // A subagent's row has the same text as a top-level row: only the
    // indent and the nesting arrow differ.
    let titleFont = Font.body.weight(status == .done ? .semibold : .regular)
    HStack(alignment: .firstTextBaseline, spacing: 8) {
      // The nesting arrow and the status, each in a fixed column, centered
      // on the title's first line (see `TitleLineIcon`).
      HStack(alignment: .firstTextBaseline, spacing: 4) {
        if nested {
          TitleLineIcon(font: titleFont, width: arrowWidth) {
            Image(systemName: "arrow.turn.down.right")
              .font(.caption2.weight(.semibold))
              .foregroundStyle(.tertiary)
          }
          .accessibilityHidden(true)
        }
        TitleLineIcon(font: titleFont, width: statusWidth) {
          StatusIndicator(status: status)
        }
      }
      VStack(alignment: .leading, spacing: 3) {
        HStack(alignment: .firstTextBaseline, spacing: 6) {
          Text(agent.displayTitle)
            .font(titleFont)
            .lineLimit(1)
          Spacer(minLength: 4)
          TimelineView(.periodic(from: .now, by: 60)) { context in
            Text(Format.relative(agent.activity, now: context.date))
              .font(.footnote)
              .foregroundStyle(.secondary)
              .monospacedDigit()
          }
          .fixedSize()
          if row.hasChildren, let onToggle {
            Disclosure(row: row) { onToggle(!row.expanded) }
          }
        }
        if let subtitle {
          HStack(alignment: .firstTextBaseline, spacing: 4) {
            // The project's icon before its name, as on the web.
            if showProject, let cwd = agent.cwd, !nested {
              ProjectIcon(project: cwd, size: 12)
                .alignmentGuide(.firstTextBaseline) { $0[.bottom] - 1.5 }
            }
            Text(subtitle)
          }
          .font(.subheadline)
          .foregroundStyle(status == .waiting ? AnyShapeStyle(.orange) : AnyShapeStyle(.secondary))
          .lineLimit(2)
        }
      }
      .accessibilityElement(children: .combine)
      .accessibilityLabel(agent.displayTitle)
      .accessibilityValue(accessibilityValue(status))
      .accessibilityIdentifier(nested ? "subagent-row" : "agent-row")
    }
    .padding(.vertical, 2)
    .padding(.leading, CGFloat(max(row.depth - 1, 0)) * 16)
  }

  private var subtitle: String? {
    var parts: [String] = []
    // The project first: its icon goes before the line.
    if showProject, let cwd = agent.cwd, !nested { parts.append(Format.projectName(cwd)) }
    if row.orphan { parts.append("Subagent") }
    if let parent = row.parentTitle { parts.append("in \(parent)") }
    switch AgentStatus(agent) {
    case .waiting: parts.append("Waits for your answer")
    case .pending: parts.append(agent.waiting ?? "Waiting")
    default:
      if showPreview, let preview = agent.lastMessagePreview, !preview.isEmpty {
        parts.append(Format.plainText(preview))
      }
    }
    return parts.isEmpty ? nil : parts.joined(separator: " · ")
  }

  private func accessibilityValue(_ status: AgentStatus) -> String {
    var parts: [String] = []
    switch status {
    case .waiting: parts.append("Waiting for you")
    case .working: parts.append("Working")
    case .pending: parts.append("Pending")
    case .done: parts.append("Unread")
    case .idle: break
    }
    if nested { parts.append("Subagent") }
    if row.orphan { parts.append("Subagent of an archived agent") }
    if let parent = row.parentTitle { parts.append("in \(parent)") }
    if row.hasChildren {
      parts.append(
        "\(row.descendantCount) \(row.descendantCount == 1 ? "subagent" : "subagents"), \(row.expanded ? "shown" : "hidden")")
    }
    return parts.joined(separator: ", ")
  }
}

/// The subagent count of a parent, with a chevron; a collapsed parent also
/// shows when a hidden subagent works or waits.
private struct Disclosure: View {
  let row: AgentTreeRow
  let action: () -> Void

  var body: some View {
    Button(action: action) {
      HStack(spacing: 4) {
        if row.hiddenStatus == .waiting {
          Circle().fill(.orange).frame(width: 7, height: 7)
        } else if row.hiddenStatus == .working {
          ProgressView().controlSize(.mini)
        }
        Text("\(row.descendantCount)")
          .monospacedDigit()
        Image(systemName: "chevron.right")
          .font(.caption.weight(.bold))
          .rotationEffect(.degrees(row.expanded ? 90 : 0))
      }
      // The size of the time beside it.
      .font(.footnote.weight(.semibold))
      // Full contrast: the primary text color, not the accent tint of a
      // borderless button (which looked faded), on a slightly stronger fill.
      .foregroundStyle(Color.primary)
      .padding(.horizontal, 8)
      .padding(.vertical, 3)
      .background(Color(.secondarySystemFill), in: .capsule)
      .contentShape(.capsule)
    }
    .buttonStyle(.borderless)
    .tint(.primary)
    .accessibilityLabel(
      "\(row.expanded ? "Hide" : "Show") \(row.descendantCount) \(row.descendantCount == 1 ? "subagent" : "subagents") of \(row.agent.displayTitle)"
    )
  }
}

/// An icon in a fixed-width column, centered on a line of text in `font`:
/// a hidden line of that font gives the height and the first baseline, so
/// the icon lines up with the title in a `.firstTextBaseline` stack (a
/// spinner or a dot has no baseline of its own, and sat too high or low).
private struct TitleLineIcon<Icon: View>: View {
  let font: Font
  let width: CGFloat
  @ViewBuilder let icon: () -> Icon

  var body: some View {
    Text(verbatim: "X")
      .font(font)
      .hidden()
      .frame(width: width)
      .overlay { icon() }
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

/// What works or waits in a folded section: a spinner and a count, an
/// orange dot and a count.
private struct FoldedActivity: View {
  let working: Int
  let waiting: Int

  var body: some View {
    HStack(spacing: 6) {
      if working > 0 {
        HStack(spacing: 3) {
          ProgressView()
            .controlSize(.mini)
          Text("\(working)")
        }
      }
      if waiting > 0 {
        HStack(spacing: 3) {
          Circle()
            .fill(.orange)
            .frame(width: 7, height: 7)
          Text("\(waiting)")
            .foregroundStyle(.orange)
        }
      }
    }
    .font(.caption.weight(.semibold))
    .monospacedDigit()
  }
}

/// The confirmation of Remove from List on a project header.
private struct RemoveProjectDialog: ViewModifier {
  @Binding var removing: ProjectRef?
  let remove: (ProjectRef) -> Void

  func body(content: Content) -> some View {
    content.confirmationDialog(
      removing.map { "Remove \(Format.projectName($0.project ?? "")) from the list?" } ?? "",
      isPresented: Binding(get: { removing != nil }, set: { if !$0 { removing = nil } }),
      titleVisibility: .visible, presenting: removing
    ) { project in
      Button("Remove from List", role: .destructive) {
        withAnimation { remove(project) }
      }
    } message: { _ in
      Text(
        "The project and its agents leave the list here, on the web, and on your other devices. Nothing is deleted: the agents stay on your Mac and show in search, Pinned, and Archived. The project comes back when you open one of its agents or start a new agent in it."
      )
    }
  }
}

/// A section header that folds on a tap. A project header also has a
/// menu on a long press (New Agent, Remove from List): a `Menu` with a
/// primary action, because a `.contextMenu` on a List section header did
/// not open.
private struct HeaderActions: ViewModifier {
  enum Mode { case none, fold, foldAndMenu }
  let mode: Mode
  let toggle: () -> Void
  let newAgent: () -> Void
  let remove: () -> Void
  @State private var lastToggle = Date.distantPast

  private func toggleOnce() {
    guard Date.now.timeIntervalSince(lastToggle) > 0.4 else { return }
    lastToggle = .now
    toggle()
  }

  func body(content: Content) -> some View {
    switch mode {
    case .none:
      content
    case .fold:
      content
        .onTapGesture(perform: toggle)
        .accessibilityAddTraits(.isButton)
        .accessibilityAction { toggle() }
    case .foldAndMenu:
      Menu {
        Button("New Agent", systemImage: "square.and.pencil", action: newAgent)
        Button("Remove from List", systemImage: "minus.circle", role: .destructive, action: remove)
      } label: {
        content
      } primaryAction: {
        toggleOnce()
      }
      .buttonStyle(.plain)
      // In a List header, a tap did not run the primary action: the tap
      // gesture folds. When both run, the second is dropped.
      .simultaneousGesture(TapGesture().onEnded { toggleOnce() })
      .accessibilityAddTraits(.isButton)
      .accessibilityAction { toggle() }
    }
  }
}
