import SwiftUI

/// The agent list and the open conversation: a sidebar on iPad, a stack on
/// iPhone. The list shows every machine of the hub; the open agent's views
/// get the list of its machine (`AgentsStore`, with that machine's client).
struct MainView: View {
  @Environment(AppModel.self) private var app
  @Environment(\.scenePhase) private var scenePhase
  @State private var wasInBackground = false
  @Environment(\.openURL) private var openURL
  let machines: MachinesStore
  @State private var linear = LinearReferences()
  @State private var selection: AgentRef?
  /// An edit changes the sidebar selection, not the navigation stack,
  /// scroll position or first responder of the open conversation.
  @State private var replacement: (original: AgentRef, current: AgentRef)?
  /// Grows at each open of an agent: the conversation starts on its
  /// Conversation tab also when that agent already shows.
  @State private var openRequest = 0
  @State private var columns = NavigationSplitViewVisibility.all
  @State private var showNewAgent = false
  /// The machine and project that New Agent starts in (a project
  /// header's button).
  @State private var newAgentProject: ProjectRef?
  /// The open New Agent sheet, with its project.
  @State private var newAgentRequest: NewAgentRequest?

  struct NewAgentRequest: Identifiable {
    let id = UUID()
    var project: ProjectRef?
    var prompt: String?
  }
  @State private var showSettings = false
  /// The page Settings opens at (a machine's page from its heading menu).
  @State private var settingsPath: [String] = []
  @State private var settingsRequest: SettingsRequest?

  struct SettingsRequest: Identifiable {
    let id = UUID()
    var path: [String]
  }

  /// New Agent on a machine, from Settings: it opens when Settings closes.
  @State private var newAgentAfterSettings: String?
  @State private var showArchived = false

  private var agents: AgentsStore { machines.local }

  var body: some View {
    NavigationSplitView(columnVisibility: $columns) {
      AgentListView(
        selection: $selection, showNewAgent: $showNewAgent, newAgentProject: $newAgentProject,
        showSettings: $showSettings, showArchived: $showArchived,
        openMachine: { id in
          settingsPath = ["machines", "machine:" + id]
          showSettings = true
        })
    } detail: {
      if let selection, !machines.hasStore(selection.machine) {
        // A remote agent (a notification, a launch argument) before the
        // machines load: not the local agent with the same path.
        SmithLoader()
      } else if let selection {
        let route = replacement.flatMap { $0.current == selection ? $0.original : nil } ?? selection
        // Diffs and subagents push above both panes. The detail's
        // available width, after the sidebar, decides whether to split.
        NavigationStack {
          ConversationView(
            agentPath: route.path,
            onReplacement: { old, new in
              guard self.selection == AgentRef(selection.machine, old) else { return }
              let next = AgentRef(selection.machine, new)
              replacement = (route, next)
              self.selection = next
            }, onArchived: { self.selection = nil },
            onOpen: { open(AgentRef(selection.machine, $0)) }, openMachineAgent: open,
            newDraft: { project, text in
              newAgentRequest = NewAgentRequest(project: project, prompt: text)
            }, openRequest: openRequest)
        }
        .environment(machines.store(selection.machine))
        .id(route)
      } else {
        ContentUnavailableView(
          "No Agent Selected", icon: .agent,
          description: Text("Choose an agent, or start a new one."))
      }
    }
    .background { BrowserColorSchemeSync() }
    .environment(agents)
    .environment(machines)
    .environment(linear)
    .task(id: settingsRequest?.id) {
      if settingsRequest == nil { await linear.load(machines.hub) }
    }
    // An item, so that the sheet gets the project of this tap.
    .onChange(of: showNewAgent) { _, show in
      guard show else { return }
      newAgentRequest = NewAgentRequest(project: newAgentProject)
      showNewAgent = false
    }
    .sheet(item: $newAgentRequest) { request in
      NewAgentView(initial: request.project, initialPrompt: request.prompt) { ref in open(ref) }
        .environment(machines)
    }
    // An item with the pages to open: a value read only in the sheet's
    // content was stale (Settings opened at its root).
    .onChange(of: showSettings) { _, show in
      if show && settingsRequest == nil { settingsRequest = SettingsRequest(path: settingsPath) }
      if !show { settingsRequest = nil }
    }
    .sheet(
      item: $settingsRequest,
      onDismiss: {
        showSettings = false
        settingsPath = []
        if let machine = newAgentAfterSettings {
          newAgentAfterSettings = nil
          newAgentRequest = NewAgentRequest(project: ProjectRef(machine, nil))
        }
      }
    ) { request in
      SettingsView(initialPath: request.path) { machine in
        newAgentAfterSettings = machine
        settingsRequest = nil
      }
      .environment(agents)
      .environment(machines)
    }
    .alert(
      machines.notice?.title ?? "",
      // Settings shows it while it is open.
      isPresented: Binding(
        get: { machines.notice != nil && settingsRequest == nil }, set: { if !$0 { machines.notice = nil } })
    ) {
      if let notice = machines.notice, let url = notice.url {
        Button(notice.urlTitle) { openURL(url) }
      }
      Button("OK", role: .cancel) {}
    } message: {
      Text(machines.notice?.message ?? "")
    }
    .sheet(isPresented: $showArchived) {
      ArchivedView { ref in open(ref) }
        .environment(machines)
    }
    .task {
      Task {
        await Notifier.shared.setUp()
        await PushManager.shared.start(client: machines.local.client)
      }
      // Weak: the store keeps this closure (`AppModel` stops and clears
      // it when the server changes).
      let store = machines
      store.onChange = { [weak store] ref, agent, status in
        let name = store?.multiple == true ? store?.machine(ref.machine)?.name : nil
        Notifier.shared.notify(ref, agent, status: status, machineName: name)
      }
      Notifier.shared.onOpen = { ref in open(ref) }
      machines.start()
      await app.refreshHealth()
      applyLaunchArguments()
    }
    // `ui_show` (`smith open`, the `sidebar` tool): open the agent as a tap
    // in the list does; with only a project, back to the list, which shows
    // the project (`AgentListView`).
    .onChange(of: machines.showRequest) { _, show in
      guard let show else { return }
      if let agent = show.agentId {
        open(AgentRef(show.machineId, "smith:\(agent)"))
      } else if show.project != nil {
        selection = nil
      }
    }
    .onChange(of: selection) { _, ref in
      if replacement?.current != ref { replacement = nil }
      Notifier.shared.visibleAgent = ref
      // An agent you open brings its removed project back, as on the web.
      if let ref { machines.store(ref.machine).showProject(ofAgent: ref.path) }
    }
    // After the background only (see `ConversationView`).
    .onChange(of: scenePhase) { _, phase in
      if phase == .background { wasInBackground = true }
      if phase == .active && wasInBackground {
        wasInBackground = false
        machines.restart()
        Task { await PushManager.shared.resume() }
      }
    }
  }

  /// Open an agent: on its Conversation tab, also when it already shows.
  private func open(_ ref: AgentRef) {
    openRequest += 1
    selection = ref
  }

  /// For screenshots and checks: `-openAgent smith:s2`, `-openSheet new|settings|archived`.
  private func applyLaunchArguments() {
    #if DEBUG
      let defaults = UserDefaults.standard
      // Checks of the place at open: `-openCycle smith:s2,smith:s50,…`
      // opens the agents in turn (rounds of `-openRounds`, default 4), with
      // a step in each before Back: none, the Agent tab, the keyboard, a
      // send, a scroll up.
      if let cycle = defaults.string(forKey: "openCycle") {
        var paths = cycle.split(separator: ",").map(String.init)
        let rounds = max(1, defaults.integer(forKey: "openRounds"))
        Task {
          try? await Task.sleep(for: .seconds(2))
          // `-openCycle list:20`: the first 20 agents of the list (once it
          // has loaded), for checks on a real hub.
          if cycle.hasPrefix("list:") {
            for _ in 0..<40 where agents.allAgents.isEmpty { try? await Task.sleep(for: .milliseconds(250)) }
            paths = Array(agents.allAgents.prefix(Int(cycle.dropFirst(5)) ?? 20).map(\.path))
          }
          var step = 0
          for _ in 0..<(defaults.object(forKey: "openRounds") == nil ? 4 : rounds) {
            for path in paths {
              selection = AgentRef(SmithClient.localMachine, path)
              try? await Task.sleep(for: .seconds(3))
              // `-openSteps none` (only opens) or a list of steps, as
              // `agentTab,keyboard,scrollUp` (no send: for a real hub).
              let steps =
                defaults.string(forKey: "openSteps").map {
                  $0 == "none" ? [""] : $0.split(separator: ",").map(String.init)
                } ?? ["", "agentTab", "keyboard", "send", "scrollUp"]
              let action = steps[step % steps.count]
              if !action.isEmpty { NotificationCenter.default.post(name: .debugCycleStep, object: action) }
              try? await Task.sleep(for: .seconds(action == "send" ? 0.6 : 1.5))
              selection = nil
              try? await Task.sleep(for: .seconds(1))
              step += 1
            }
          }
        }
        return
      }
      // `-openMachine m_…` for an agent of a remote machine.
      if let path = defaults.string(forKey: "openAgent") {
        selection = AgentRef(defaults.string(forKey: "openMachine") ?? SmithClient.localMachine, path)
      }
      switch defaults.string(forKey: "openSheet") {
      case "new": showNewAgent = true
      case "settings":
        // `-settingsPath machines,machine:m_…` opens these pages.
        settingsPath = defaults.string(forKey: "settingsPath")?.split(separator: ",").map(String.init) ?? []
        showSettings = true
      case "archived": showArchived = true
      default: break
      }
    #endif
  }
}
