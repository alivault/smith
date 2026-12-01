import SwiftUI

/// The agent list and the open conversation: a sidebar on iPad, a stack on
/// iPhone.
struct MainView: View {
  @Environment(AppModel.self) private var app
  @Environment(\.scenePhase) private var scenePhase
  @State private var agents: AgentsStore
  @State private var selection: String?
  @State private var columns = NavigationSplitViewVisibility.all
  @State private var showNewAgent = false
  /// The project that New Agent starts in (a project header's button).
  @State private var newAgentProject: String?
  /// The open New Agent sheet, with its project.
  @State private var newAgentRequest: NewAgentRequest?

  struct NewAgentRequest: Identifiable {
    let id = UUID()
    var project: String?
  }
  @State private var showSettings = false
  @State private var showArchived = false

  init(client: SmithClient, listContext: String) {
    _agents = State(initialValue: AgentsStore(client: client, context: listContext))
  }

  var body: some View {
    NavigationSplitView(columnVisibility: $columns) {
      AgentListView(
        selection: $selection, showNewAgent: $showNewAgent, newAgentProject: $newAgentProject,
        showSettings: $showSettings, showArchived: $showArchived)
    } detail: {
      if let selection {
        // A stack, so that the conversation can push (a job's output).
        NavigationStack {
          ConversationView(
            agentPath: selection, onArchived: { self.selection = nil }, onOpen: { self.selection = $0 })
        }
        .id(selection)
      } else {
        ContentUnavailableView(
          "No Agent Selected", systemImage: "bubble.left.and.text.bubble.right",
          description: Text("Choose an agent, or start a new one."))
      }
    }
    .environment(agents)
    // An item, so that the sheet gets the project of this tap.
    .onChange(of: showNewAgent) { _, show in
      guard show else { return }
      newAgentRequest = NewAgentRequest(project: newAgentProject)
      showNewAgent = false
    }
    .sheet(item: $newAgentRequest) { request in
      NewAgentView(initialProject: request.project) { path in selection = path }
        .environment(agents)
    }
    .sheet(isPresented: $showSettings) {
      SettingsView()
        .environment(agents)
    }
    .sheet(isPresented: $showArchived) {
      ArchivedView { path in selection = path }
        .environment(agents)
    }
    .task {
      Notifier.shared.setUp()
      agents.onChange = { agent, status in Notifier.shared.notify(agent, status: status) }
      Notifier.shared.onOpen = { path in selection = path }
      agents.start()
      await app.refreshHealth()
      applyLaunchArguments()
    }
    .onChange(of: selection) { _, path in
      Notifier.shared.visibleAgentPath = path
      // An agent you open brings its removed project back, as on the web.
      if let path { agents.showProject(ofAgent: path) }
    }
    .onChange(of: scenePhase) { _, phase in
      if phase == .active { agents.restart() }
    }
  }

  /// For screenshots and checks: `-openAgent smith:s2`, `-openSheet new|settings|archived`.
  private func applyLaunchArguments() {
    let defaults = UserDefaults.standard
    #if DEBUG
      // Checks of the place at open: `-openCycle smith:s2,smith:s50,…`
      // opens the agents in turn (rounds of `-openRounds`, default 4), with
      // a step in each before Back: none, the Agent tab, the keyboard, a
      // send, a scroll up.
      if let cycle = defaults.string(forKey: "openCycle") {
        let paths = cycle.split(separator: ",").map(String.init)
        let rounds = max(1, defaults.integer(forKey: "openRounds"))
        Task {
          try? await Task.sleep(for: .seconds(2))
          var step = 0
          for _ in 0..<(defaults.object(forKey: "openRounds") == nil ? 4 : rounds) {
            for path in paths {
              selection = path
              try? await Task.sleep(for: .seconds(3))
              let action = ["", "agentTab", "keyboard", "send", "scrollUp"][step % 5]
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
    #endif
    if let path = defaults.string(forKey: "openAgent") { selection = path }
    switch defaults.string(forKey: "openSheet") {
    case "new": showNewAgent = true
    case "settings": showSettings = true
    case "archived": showArchived = true
    default: break
    }
  }
}
