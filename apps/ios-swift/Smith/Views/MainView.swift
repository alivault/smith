import SwiftUI

struct MainView: View {
  @Environment(AppModel.self) private var app
  @Environment(\.scenePhase) private var scenePhase
  @State private var wasInBackground = false
  @Environment(\.openURL) private var openURL
  let machines: MachinesStore
  @State private var linear = LinearReferences()
  @State private var selection: AgentRef?
  @State private var replacement: (original: AgentRef, current: AgentRef)?
  @State private var openRequest = 0
  @State private var columns = NavigationSplitViewVisibility.all
  @State private var newAgentRequest: NewAgentRequest?

  struct NewAgentRequest: Identifiable {
    let id = UUID()
    var project: ProjectRef?
    var prompt: String?
  }
  @State private var showSettings = false
  @State private var settingsPath: [String] = []
  @State private var settingsRequest: SettingsRequest?

  struct SettingsRequest: Identifiable {
    let id = UUID()
    var path: [String]
  }

  @State private var newAgentAfterSettings: String?
  @State private var showArchived = false
  @State private var showInbox = false

  private var agents: AgentsStore { machines.local }

  var body: some View {
    NavigationSplitView(columnVisibility: $columns) {
      AgentListView(
        selection: $selection,
        actions: .init(
          newAgent: { newAgentRequest = NewAgentRequest() },
          inbox: { showInbox = true },
          archived: { showArchived = true },
          settings: { showSettings = true },
          machines: { id in
            settingsPath = ["machines"] + (id.map { ["machine:" + $0] } ?? [])
            showSettings = true
          }))
        .navigationSplitViewColumnWidth(min: 300, ideal: 340, max: 420)
    } detail: {
      if let selection, !machines.hasStore(selection.machine) {
        SmithLoader()
      } else if let selection {
        let route = replacement.flatMap { $0.current == selection ? $0.original : nil } ?? selection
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
    .sheet(item: $newAgentRequest) { request in
      NewAgentView(initial: request.project, initialPrompt: request.prompt) { ref in open(ref) }
        .environment(machines)
    }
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
    .sheet(isPresented: $showInbox) {
      InboxView(shown: selection) { ref in open(ref) }
        .environment(machines)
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
      machines.onNotice = { ref, notice in Notifier.shared.notify(ref, notice) }
      Notifier.shared.onOpen = { ref in open(ref) }
      machines.start()
      await app.refreshHealth()
      applyLaunchArguments()
    }
    .onChange(of: machines.showRequest) { _, show in
      guard let show else { return }
      if let agent = show.agentId {
        open(AgentRef(show.machineId, "smith:\(agent)"))
      } else if let project = show.project {
        newAgentRequest = NewAgentRequest(project: ProjectRef(show.machineId, project))
      }
    }
    .onChange(of: selection) { _, ref in
      if replacement?.current != ref { replacement = nil }
      Notifier.shared.visibleAgent = ref
      if let ref { machines.store(ref.machine).showProject(ofAgent: ref.path) }
    }
    .onChange(of: scenePhase) { _, phase in
      if phase == .background { wasInBackground = true }
      if phase == .active && wasInBackground {
        wasInBackground = false
        machines.restart()
        Task { await PushManager.shared.resume() }
      }
    }
  }

  private func open(_ ref: AgentRef) {
    openRequest += 1
    selection = ref
  }

  private func applyLaunchArguments() {
    #if DEBUG
      let defaults = UserDefaults.standard
      if let cycle = defaults.string(forKey: "openCycle") {
        var paths = cycle.split(separator: ",").map(String.init)
        let rounds = max(1, defaults.integer(forKey: "openRounds"))
        Task {
          try? await Task.sleep(for: .seconds(2))
          if cycle.hasPrefix("list:") {
            for _ in 0..<40 where agents.allAgents.isEmpty { try? await Task.sleep(for: .milliseconds(250)) }
            paths = Array(agents.allAgents.prefix(Int(cycle.dropFirst(5)) ?? 20).map(\.path))
          }
          var step = 0
          for _ in 0..<(defaults.object(forKey: "openRounds") == nil ? 4 : rounds) {
            for path in paths {
              selection = AgentRef(SmithClient.localMachine, path)
              try? await Task.sleep(for: .seconds(3))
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
      if let path = defaults.string(forKey: "openAgent") {
        selection = AgentRef(defaults.string(forKey: "openMachine") ?? SmithClient.localMachine, path)
      }
      switch defaults.string(forKey: "openSheet") {
      case "new": newAgentRequest = NewAgentRequest()
      case "inbox": showInbox = true
      case "settings":
        settingsPath = defaults.string(forKey: "settingsPath")?.split(separator: ",").map(String.init) ?? []
        showSettings = true
      case "archived": showArchived = true
      default: break
      }
    #endif
  }
}
