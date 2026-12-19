import SwiftUI

/// The agent list: a heading for each machine of the hub (when there is
/// more than one), and under it the machine's projects with their agents.
/// With `project`, the "Show All" page of one project.
struct AgentListView: View {
  @Environment(MachinesStore.self) private var machines
  @Environment(AppModel.self) private var app
  /// The "Show All" page of one project: all its agents, without the
  /// Pinned section or the More menu.
  var project: ProjectRef? = nil
  @Binding var selection: AgentRef?
  @Binding var showNewAgent: Bool
  @Binding var newAgentProject: ProjectRef?
  @Binding var showSettings: Bool
  @Binding var showArchived: Bool
  @State private var search = ""
  /// The project that a `ui_show` asked for: highlighted for a moment
  /// (`machine|folder`).
  @State private var highlighted: String?
  @State private var renaming: AgentRefSummary?
  @State private var newName = ""
  @State private var actionError: String?
  @State private var feedback = 0
  @State private var projectAction: ProjectManagement?
  @State private var agentAction: ManagedAgent?

  private struct ManagedAgent: Identifiable {
    let agents: AgentsStore
    let target: AgentManagement
    var id: UUID { target.id }
  }

  private var searchMessages: Bool { !app.isDemo && search.trimmingCharacters(in: .whitespacesAndNewlines).count >= 3 }
  /// The project whose "Show All" page is open.
  @State private var projectPage: ProjectRef?
  /// The machines whose projects the Reorder Projects sheet orders.
  @State private var reordering: ReorderTarget?
  /// Opens Settings at a machine's page.
  var openMachine: (String) -> Void = { _ in }

  private static let isPad = UIDevice.current.userInterfaceIdiom == .pad

  /// The "Demo" label; `-hideDemoBadge YES` hides it, for the store
  /// screenshots.
  private static var showsDemoBadge: Bool {
    #if DEBUG
      !UserDefaults.standard.bool(forKey: "hideDemoBadge")
    #else
      true
    #endif
  }

  private var demoLabel: some View {
    Text("Demo")
      .font(.subheadline.weight(.semibold))
      .foregroundStyle(.tint)
      .padding(.horizontal, 10)
      .padding(.vertical, 4)
      .background(Color.accentColor.opacity(0.15), in: .capsule)
  }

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
    ScrollViewReader { proxy in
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
              // A Tailscale SSH check: approve it here.
              if machine.approval?.url != nil {
                MachineApprovalButtons(machine: machine, hub: machines.hubVersion)
              }
            }
          } header: {
            MachineHeader(
              machine: machine, store: group.store, folded: folded, hub: machines.hubVersion
            ) {
              withAnimation(.snappy(duration: 0.25)) { machines.setCollapsed(machine.id, !folded) }
            }
            // Remove asks on the heading (the popover points at it).
            .modifier(MachineRemoveAnchor())
          }
        }
        if !folded && (machine.reachable || !headings) {
          if let error = group.store.error {
            Label(error, icon: .warning)
              .foregroundStyle(.orange)
              .font(.footnote)
          }
          if group.store.filters.values.contains(where: { !$0.isEmpty }) {
            Button("Clear Status Filters", systemImage: "line.3.horizontal.decrease.circle.fill") { group.store.filters = [:] }
          }
          MachineSections(
            sections: group.sections, search: search, projectPage: project?.project, selection: $selection,
            feedback: $feedback, highlighted: highlighted,
            actions: .init(
              newAgent: { newAgent(machine.id, $0) },
              showAll: { projectPage = ProjectRef(machine.id, $0) },
              // Confirmed on the header (its own confirmation, so it points there).
              remove: { project in
                withAnimation { group.store.removeFromList(project) }
              },
              moveToTop: { project in
                withAnimation { group.store.moveToTop(project) }
              },
              reorder: { reordering = ReorderTarget(machines: [machine.id]) },
              rename: { agent in
                newName = agent.displayTitle
                renaming = AgentRefSummary(machine: machine.id, agent: agent)
              },
              manage: { action, agent in
                agentAction = ManagedAgent(agents: group.store, target: AgentManagement(action: action, agent: agent))
              },
              project: { projectAction = $0 },
              failed: { actionError = $0 })
          )
          .environment(group.store)
          if searchMessages && machine.reachable {
            SidebarMessageSearch(agents: group.store, machineName: machine.name, search: search, project: project?.project,
              hasTitles: !group.sections.isEmpty, selection: $selection)
          }
        }
      }
      if !searchMessages && !search.isEmpty && groups.allSatisfy({ $0.sections.allSatisfy(\.rows.isEmpty) }) {
        ContentUnavailableView.search(text: search)
      }
    }
    // `ui_show` with only a project (`smith open <project>`): unfold its
    // machine and section, scroll to it, and highlight it for a moment, as
    // the web's sidebar does.
    .onChange(of: machines.showRequest) { _, show in
      guard project == nil, let show, show.agentId == nil, let folder = show.project else { return }
      let key = "\(show.machineId)|\(folder)"
      search = ""
      withAnimation(.snappy(duration: 0.25)) {
        machines.setCollapsed(show.machineId, false)
        machines.store(show.machineId).setCollapsed(folder, false)
      }
      Task { @MainActor in
        // After the list has the unfolded rows (and the conversation went
        // back to the list on iPhone).
        try? await Task.sleep(for: .milliseconds(450))
        withAnimation { proxy.scrollTo(key, anchor: .top) }
        withAnimation(.easeIn(duration: 0.2)) { highlighted = key }
        try? await Task.sleep(for: .seconds(1.6))
        withAnimation(.easeOut(duration: 0.4)) { if highlighted == key { highlighted = nil } }
      }
    }
    }
    .listStyle(.sidebar)
    .scrollEdgeEffectStyle(.soft, for: .all)
    .navigationTitle(project?.project.map(Format.projectName) ?? "Agents")
    .navigationSubtitle(
      app.isDemo && Self.showsDemoBadge && project == nil && Self.isPad ? String(localized: "Demo · sample data") : "")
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
      } else if app.isDemo && Self.showsDemoBadge && !Self.isPad {
        // The demo's data is made up: say so next to the title (on iPad,
        // where the sidebar's title is inline, as its subtitle).
        ToolbarItem(placement: .largeTitle) {
          HStack(spacing: 10) {
            Text("Agents")
              .font(.largeTitle.bold())
            demoLabel
          }
          .frame(maxWidth: .infinity, alignment: .leading)
          .accessibilityElement(children: .combine)
          .accessibilityLabel("Agents, demo with sample data")
          .accessibilityAddTraits(.isHeader)
          .accessibilityIdentifier("demo-label")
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
    .searchable(text: $search, prompt: "Search Agents and Messages")
    .refreshable { await machines.refresh() }
    .overlay {
      if !machines.local.loaded {
        SmithLoader(text: "Loading agents…")
      } else if !machines.multiple && groups.allSatisfy(\.sections.isEmpty) && search.isEmpty && project == nil && machines.local.filters.values.allSatisfy(\.isEmpty) && machines.local.grouping == .project {
        ContentUnavailableView {
          Label("No Agents", icon: .agent)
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
            if machines.multiple {
              ForEach(groups) { group in
                if group.machine.reachable {
                  Menu(group.machine.name) { machineOptions(group.store) }
                }
              }
            } else { machineOptions(machines.local) }
            if !reorderableMachines.isEmpty {
              Button("Reorder Projects", icon: .reorder) {
                reordering = ReorderTarget(machines: reorderableMachines)
              }
            }
            Button("Archived Agents", icon: .archive) { showArchived = true }
            Button("Settings", icon: .settings) { showSettings = true }
          } label: {
            Label("More", icon: .more)
          }
        }
      }
      ToolbarItem(placement: .primaryAction) {
        // On a project's page, in that project.
        Button("New Agent", icon: .newAgent) {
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
    .modifier(MachineActionHost(newAgent: { newAgent($0, nil) }, manage: openMachine))
    .alert("Something went wrong", isPresented: errorBinding) {
      Button("OK", role: .cancel) {}
    } message: {
      Text(actionError ?? "")
    }
    .sensoryFeedback(.impact(weight: .light), trigger: feedback)
    .sheet(item: $agentAction) { item in
      AgentManagementView(target: item.target, agents: item.agents, onOpen: { selection = AgentRef(item.agents.machine, $0) }, onArchived: {
        if selection == AgentRef(item.agents.machine, item.target.agent.path) { selection = nil }
      })
    }
    .sheet(item: $projectAction) { target in
      ProjectManagementView(target: target) { paths in
        if let selected = selection, selected.machine == target.agents.machine, paths.contains(selected.path) { selection = nil }
      }
    }
    .sheet(item: $reordering) { target in
      ReorderProjectsView(machineIDs: target.machines)
    }
  }

  @ViewBuilder private func machineOptions(_ store: AgentsStore) -> some View {
    SidebarOptions(agents: store)
    if store.canReorder && !app.isDemo {
      Button("Add Project…", systemImage: "folder.badge.plus") {
        projectAction = ProjectManagement(agents: store, project: "", action: .add)
      }
    }
  }

  /// The machines with projects to order: online, with the shared list.
  private var reorderableMachines: [String] {
    machines.machines.filter { machine in
      let store = machines.store(machine.id)
      return (machine.reachable || !machines.multiple) && store.canReorder && store.orderedProjects.count > 1
    }.map(\.id)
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

/// A machine's heading: its icon, name, and state dot; folded, what works
/// or waits on it. A tap folds the machine; a long press opens its menu
/// (the web's machine context menu).
private struct MachineHeader: View {
  let machine: MachineInfo
  let store: AgentsStore
  let folded: Bool
  /// The hub's version, for Update.
  let hub: String?
  let toggle: () -> Void
  @Environment(\.machineCommand) private var command
  @State private var lastToggle = Date.distantPast

  /// A tap runs both the menu's primary action and the tap gesture: the
  /// second is dropped.
  private func toggleOnce() {
    guard Date.now.timeIntervalSince(lastToggle) > 0.4 else { return }
    lastToggle = .now
    toggle()
  }

  var body: some View {
    let statuses = machine.reachable ? store.allAgents.map(AgentStatus.init) : []
    let working = statuses.filter { $0 == .working }.count
    let waiting = statuses.filter { $0 == .waiting }.count
    let actions = MachineActions(machine: machine, hub: hub)
    Menu {
      if machine.reachable { SidebarOptions(agents: store) }
      MachineMenuContent(actions: actions) { command($0, machine) }
    } label: {
      HStack(spacing: 8) {
        Image(icon: machine.isLocal ? .laptop : .server)
          .font(.headline)
          .foregroundStyle(.secondary)
        Text(machine.name)
          .font(.title3.bold())
          .foregroundStyle(Color(.label))
          .lineLimit(1)
        MachineStateDot(machine: machine)
        if machine.updating {
          HStack(spacing: 4) {
            SmithSpinner(size: .xs, label: "Updating")
            Text(machine.updateStepText)
          }
          .font(.caption)
          .foregroundStyle(.secondary)
        }
        if folded && (working > 0 || waiting > 0) {
          FoldedActivity(working: working, waiting: waiting)
        }
        Spacer(minLength: 8)
        Image(icon: .chevronDown)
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
    .accessibilityAction { toggle() }
    .accessibilityActions {
      ForEach(actions.accessibilityItems(manage: true)) { item in
        Button(item.spokenTitle) { command(item.command, machine) }
      }
    }
    .accessibilityIdentifier("machine-header")
  }
}

/// A machine's state as a dot: green online, orange needs attention, gray
/// offline or turned off.
struct MachineStateDot: View {
  let machine: MachineInfo
  var size: CGFloat = 8

  var body: some View {
    Circle()
      .fill(color)
      .frame(width: size, height: size)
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
  /// The project that a `ui_show` highlights (`machine|folder`).
  var highlighted: String? = nil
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
    var moveToTop: (String) -> Void
    var reorder: () -> Void
    var rename: (AgentSummary) -> Void
    var manage: (AgentManagement.Action, AgentSummary) -> Void
    var project: (ProjectManagement) -> Void
    var failed: (String) -> Void
  }

  private var project: String? { projectPage }

  var body: some View {
    ForEach(sections) { section in
      if section.id.hasPrefix("state:") {
        Section(section.title) { sectionRows(section) }
      } else if project == nil {
        // A tap on the header folds the section (the chevron turns). Our
        // own header, not `Section(isExpanded:)`: the system header took
        // a long press as a tap, so it had no context menu.
        let folded = search.isEmpty && agents.collapsed.contains(section.id)
        let key = "\(agents.machine)|\(section.id)"
        Section {
          if !folded { sectionRows(section) }
        } header: {
          header(section, folded: folded)
            .padding(.vertical, 4)
            .padding(.horizontal, 8)
            .background(
              Color.accentColor.opacity(highlighted == key ? 0.18 : 0), in: .rect(cornerRadius: 8)
            )
            .padding(.vertical, -4)
            .padding(.horizontal, -8)
            .id(key)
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
      AgentRow(row: row, showProject: section.id == "pinned" || section.id.hasPrefix("state:"), showPreview: showPreviews) { expanded in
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
            Label("Archive", icon: .archive)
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
          Image(icon: .chevronRight)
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
        Image(icon: .pin)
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
        agents: agents, group: section.id, manage: actions.project,
        mode: project != nil ? .none : section.id == "pinned" ? .fold : .foldAndMenu,
        toggle: { toggle(section.id) }, newAgent: { newAgent(in: section.id) },
        projectName: section.title, remove: { actions.remove(section.id) },
        moveToTop: canMoveToTop(section.id) ? { actions.moveToTop(section.id) } : nil,
        reorder: agents.canReorder && agents.orderedProjects.count > 1 ? actions.reorder : nil))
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
              Image(icon: .addInProject)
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
          Image(icon: .chevronDown)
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

  /// Move to Top: not for the first project.
  private func canMoveToTop(_ project: String) -> Bool {
    agents.canReorder && agents.orderedProjects.first != project && agents.orderedProjects.contains(project)
  }

  @ViewBuilder
  private func menu(_ agent: AgentSummary) -> some View {
    Button("Rename", icon: .rename) { actions.rename(agent) }
    Button("Copy Agent ID", systemImage: "doc.on.doc") {
      UIPasteboard.general.string = agent.id
      feedback += 1
    }
    pinButton(agent)
    readButton(agent)
    if !DemoServer.isDemo(agents.client) { AgentManagementButtons { actions.manage($0, agent) } }
    Divider()
    Button("Archive", icon: .archive, role: .destructive) { archive(agent) }
  }

  private func pinButton(_ agent: AgentSummary) -> some View {
    let pinned = agents.isPinned(agent)
    return Button(pinned ? "Unpin" : "Pin", icon: pinned ? .unpin : .pin) {
      feedback += 1
      Task { await agents.togglePin(agent) }
    }
  }

  private func readButton(_ agent: AgentSummary) -> some View {
    let unread = agent.isUnread
    return Button(
      unread ? "Mark as Read" : "Mark as Unread",
      icon: unread ? .markRead : .markUnread
    ) {
      feedback += 1
      Task { await agents.setUnread(agent, !unread) }
    }
  }

  private func archive(_ agent: AgentSummary) {
    feedback += 1
    if !DemoServer.isDemo(agents.client) {
      actions.manage(.archive, agent)
      return
    }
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
            Image(icon: .subagentArrow)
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
    if let branch = agent.worktreeBranch { parts.append(branch) }
    if let jobs = agent.jobs, !jobs.isEmpty {
      let live = jobs.filter { $0.state != "failed" }.count
      if live > 0 { parts.append(live == 1 ? "1 live job" : "\(live) live jobs") }
      if live < jobs.count { parts.append("\(jobs.count - live) failed") }
    }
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
    if let jobs = agent.jobs, !jobs.isEmpty { parts.append("\(jobs.count) jobs") }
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
          SmithSpinner(size: .xs, label: "Working")
        }
        Text("\(row.descendantCount)")
          .monospacedDigit()
        Image(icon: .chevronRight)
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
      SmithSpinner(size: .xs, label: "Working")
    case .waiting:
      Image(icon: .waitingForYou)
        .foregroundStyle(.orange)
        .font(.footnote)
    case .pending:
      Image(icon: .pending)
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
          SmithSpinner(size: .xs, label: "Working")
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

/// The machines that the Reorder Projects sheet shows.
struct ReorderTarget: Identifiable {
  var machines: [String]
  var id: String { machines.joined(separator: ",") }
}

/// Reorder Projects: the shown projects of each machine (a section each
/// with more than one; a project stays on its machine), with drag
/// handles. Done saves the shared order (the web's too); Cancel drops it.
struct ReorderProjectsView: View {
  @Environment(MachinesStore.self) private var machines
  @Environment(\.dismiss) private var dismiss
  let machineIDs: [String]
  @State private var drafts: [String: [String]] = [:]

  var body: some View {
    NavigationStack {
      List {
        ForEach(machineIDs, id: \.self) { id in
          let store = machines.store(id)
          let order = drafts[id] ?? store.orderedProjects
          Section {
            ForEach(order, id: \.self) { project in
              row(project, index: order.firstIndex(of: project) ?? 0, count: order.count, machine: id)
            }
            .onMove { from, to in move(id, from: from, to: to) }
          } header: {
            if machineIDs.count > 1 {
              Text(machines.machines.first { $0.id == id }?.name ?? id)
            }
          }
          .environment(store)
        }
      }
      .environment(\.editMode, .constant(.active))
      .navigationTitle("Reorder Projects")
      .navigationBarTitleDisplayMode(.inline)
      .toolbar {
        ToolbarItem(placement: .cancellationAction) {
          Button("Cancel") { dismiss() }
        }
        ToolbarItem(placement: .confirmationAction) {
          Button("Done") {
            for (id, order) in drafts { machines.store(id).reorderProjects(order) }
            dismiss()
          }
          .accessibilityIdentifier("reorder-done")
        }
      }
    }
  }

  private func row(_ project: String, index: Int, count: Int, machine: String) -> some View {
    HStack(spacing: 12) {
      ProjectIcon(project: project, size: 20)
      VStack(alignment: .leading, spacing: 2) {
        Text(Format.projectName(project))
          .lineLimit(1)
        Text(Format.shortPath(project))
          .font(.footnote)
          .foregroundStyle(.secondary)
          .lineLimit(1)
          .truncationMode(.middle)
      }
    }
    .accessibilityElement(children: .combine)
    .accessibilityValue("\(index + 1) of \(count)")
    .accessibilityActions {
      if index > 0 {
        Button("Move Up") { move(machine, from: IndexSet(integer: index), to: index - 1) }
        Button("Move to Top") { move(machine, from: IndexSet(integer: index), to: 0) }
      }
      if index < count - 1 {
        Button("Move Down") { move(machine, from: IndexSet(integer: index), to: index + 2) }
      }
    }
    .accessibilityIdentifier("reorder-\(Format.projectName(project))")
  }

  private func move(_ machine: String, from: IndexSet, to: Int) {
    var order = drafts[machine] ?? machines.store(machine).orderedProjects
    withAnimation { order.move(fromOffsets: from, toOffset: to) }
    drafts[machine] = order
  }
}

/// The confirmation of Remove from List on a project header. Each header
/// has its own (in `HeaderActions`): iOS shows it as a popover with an
/// arrow to the view it is on, and one on the list pointed at another
/// project.
private struct RemoveProjectDialog: ViewModifier {
  let projectName: String
  @Binding var isPresented: Bool
  let remove: () -> Void

  func body(content: Content) -> some View {
    content.confirmationDialog(
      "Remove \(projectName) from the list?", isPresented: $isPresented, titleVisibility: .visible
    ) {
      Button("Remove from List", role: .destructive, action: remove)
    } message: {
      Text("Its agents are not deleted.")
    }
  }
}

/// A section header that folds on a tap. A project header also has a
/// menu on a long press (New Agent, Remove from List): a `Menu` with a
/// primary action, because a `.contextMenu` on a List section header did
/// not open.
private struct HeaderActions: ViewModifier {
  enum Mode { case none, fold, foldAndMenu }
  let agents: AgentsStore
  let group: String
  let manage: (ProjectManagement) -> Void
  let mode: Mode
  let toggle: () -> Void
  let newAgent: () -> Void
  var projectName = ""
  /// Remove from List, after the header's confirmation.
  let remove: () -> Void
  var moveToTop: (() -> Void)? = nil
  var reorder: (() -> Void)? = nil
  @State private var lastToggle = Date.distantPast
  @State private var confirmRemove = false

  @ViewBuilder private var options: some View {
    SidebarOptions(agents: agents, group: group)
    if !DemoServer.isDemo(agents.client) {
      Section {
        ForEach([ProjectManagement.Action.bulk, .cleanup, .move], id: \.self) { action in
          Button(action.rawValue + "…") { manage(ProjectManagement(agents: agents, project: group, action: action)) }
        }
      }
    }
  }

  private func toggleOnce() {
    guard Date.now.timeIntervalSince(lastToggle) > 0.4 else { return }
    lastToggle = .now
    toggle()
  }

  func body(content: Content) -> some View {
    switch mode {
    case .none:
      content.contextMenu { options }
    case .fold:
      content
        .contextMenu { SidebarOptions(agents: agents, group: group) }
        .onTapGesture(perform: toggle)
        .accessibilityAddTraits(.isButton)
        .accessibilityAction { toggle() }
    case .foldAndMenu:
      Menu {
        Button("New Agent", icon: .newAgent, action: newAgent)
        options
        if moveToTop != nil || reorder != nil {
          Section {
            if let moveToTop {
              Button("Move to Top", icon: .moveToTop, action: moveToTop)
            }
            if let reorder {
              Button("Reorder Projects…", icon: .reorder, action: reorder)
            }
          }
        }
        Button("Remove from List", icon: .removeFromList, role: .destructive) { confirmRemove = true }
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
      .accessibilityActions {
        Button("New Agent", action: newAgent)
        if let moveToTop { Button("Move to Top", action: moveToTop) }
        if let reorder { Button("Reorder Projects", action: reorder) }
        Button("Remove from List") { confirmRemove = true }
      }
      .modifier(RemoveProjectDialog(projectName: projectName, isPresented: $confirmRemove, remove: remove))
    }
  }
}
