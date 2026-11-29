import Foundation
import Observation

/// The agent list, grouped by project like the web sidebar, live.
///
/// - The list stream (`/events?context=…-list`) sends an `agents` event with a
///   revision for each project; the store fetches the projects that changed
///   from `/api/project-agents-indexes`.
/// - `/api/sidebar-state` has the projects and the pins that all devices of
///   a Smith share. A `sidebar_state` event tells that another device changed it.
@MainActor
@Observable
final class AgentsStore {
  struct Section: Identifiable, Equatable {
    var id: String
    var title: String
    var subtitle: String?
    var agents: [AgentSummary]
  }

  private(set) var indexes: [String: ProjectIndex] = [:]
  private(set) var sidebar = SidebarState()
  private(set) var serverProjects: [String] = []
  private(set) var loaded = false
  private(set) var connected = false
  var error: String?

  /// Called when an agent finishes a turn or starts to wait for an answer.
  @ObservationIgnored var onChange: ((AgentSummary, AgentStatus) -> Void)?

  @ObservationIgnored private let client: SmithClient
  @ObservationIgnored private let context: String
  @ObservationIgnored private let clientId = "iosn-\(UUID().uuidString.prefix(8).lowercased())"
  @ObservationIgnored private var streamTask: Task<Void, Never>?
  @ObservationIgnored private var revisions: [String: String] = [:]
  @ObservationIgnored private var lastStatus: [String: AgentStatus] = [:]

  init(client: SmithClient, context: String) {
    self.client = client
    self.context = context
  }

  // MARK: - Derived

  /// The projects in sidebar order: the stored list when the server has one,
  /// else the projects of the agents.
  var projects: [String] {
    if sidebar.initialized { return sidebar.projects }
    return sidebar.projects + serverProjects.filter { !sidebar.projects.contains($0) }
  }

  var allAgents: [AgentSummary] {
    var seen = Set<String>()
    var agents: [AgentSummary] = []
    for project in indexes.keys.sorted() {
      for agent in indexes[project]?.agents ?? [] where seen.insert(agent.id).inserted {
        agents.append(agent)
      }
    }
    return agents
  }

  func agent(path: String) -> AgentSummary? {
    for index in indexes.values {
      if let agent = index.agents.first(where: { $0.path == path }) { return agent }
    }
    return nil
  }

  func isPinned(_ agent: AgentSummary) -> Bool {
    sidebar.pinnedAgentKeys.contains(agent.pinKey)
  }

  func sections(search: String) -> [Section] {
    let needle = search.trimmingCharacters(in: .whitespaces).lowercased()
    func matches(_ agent: AgentSummary) -> Bool {
      guard !needle.isEmpty else { return true }
      return agent.displayTitle.lowercased().contains(needle)
        || (agent.lastMessagePreview ?? "").lowercased().contains(needle)
        || Format.projectName(agent.cwd ?? "").lowercased().contains(needle)
    }
    let pinnedKeys = Set(sidebar.pinnedAgentKeys)
    var byKey: [String: AgentSummary] = [:]
    for agent in allAgents { byKey[agent.pinKey] = agent }
    var result: [Section] = []
    let pinned = sidebar.pinnedAgentKeys.compactMap { byKey[$0] }.filter(matches)
    if !pinned.isEmpty {
      result.append(Section(id: "pinned", title: "Pinned", agents: pinned))
    }
    for project in projects {
      let agents = AgentOrder.sorted(
        (indexes[project]?.agents ?? []).filter { !pinnedKeys.contains($0.pinKey) && matches($0) })
      if agents.isEmpty && !needle.isEmpty { continue }
      result.append(
        Section(
          id: project, title: Format.projectName(project), subtitle: Format.shortPath(project),
          agents: agents))
    }
    return result
  }

  // MARK: - Stream

  func start() {
    guard streamTask == nil else { return }
    let url = client.eventsURL(context: context)
    streamTask = Task { [weak self] in
      for await message in EventStream.open(url: url, resume: true) {
        guard let self else { return }
        switch message {
        case .open: self.connected = true
        case .closed:
          self.connected = false
          self.loaded = true
        case .connecting: break
        case .event(.agents(let event)): await self.onAgents(event)
        case .event(.sidebarState(let id)) where id != self.clientId:
          await self.loadSidebar()
        case .event: break
        }
      }
    }
  }

  func stop() {
    streamTask?.cancel()
    streamTask = nil
    connected = false
  }

  /// Connect again (the app came back to the foreground).
  func restart() {
    stop()
    start()
  }

  private func onAgents(_ event: AgentsEvent) async {
    let states = event.projectStates ?? []
    let all = event.projects ?? states.map(\.path)
    serverProjects = all
    await loadSidebar()
    let shown = Set(projects + all)
    let changed = shown.filter { project in
      revisions[project] == nil
        || states.contains { $0.path == project && $0.revision != revisions[project] }
    }
    await fetch(Array(changed))
  }

  private func loadSidebar() async {
    if let state = try? await client.sidebarState() { sidebar = state }
  }

  private func fetch(_ projects: [String]) async {
    defer { loaded = true }
    guard !projects.isEmpty else { return }
    do {
      let result = try await client.projectIndexes(projects)
      for (project, index) in result {
        revisions[project] = index.revision
        indexes[project] = index
      }
      error = nil
      noticeChanges()
    } catch {
      self.error = error.localizedDescription
    }
  }

  /// Tell `onChange` about agents that finished or started to wait.
  private func noticeChanges() {
    let first = lastStatus.isEmpty
    var next: [String: AgentStatus] = [:]
    for agent in allAgents {
      let status = AgentStatus(agent)
      next[agent.id] = status
      guard !first, let before = lastStatus[agent.id], before != status else { continue }
      // A finished turn is unread (.done) until you look; a turn of the
      // agent on screen goes straight to .idle.
      if status == .waiting || status == .done || (before == .working && status == .idle) {
        onChange?(agent, status)
      }
    }
    lastStatus = next
  }

  /// Fetch every project again (pull to refresh).
  func refresh() async {
    await loadSidebar()
    await fetch(Array(Set(projects + serverProjects)))
  }

  // MARK: - Actions

  func togglePin(_ agent: AgentSummary) async {
    var keys = sidebar.pinnedAgentKeys
    if let index = keys.firstIndex(of: agent.pinKey) {
      keys.remove(at: index)
    } else {
      keys.append(agent.pinKey)
    }
    let previous = sidebar
    var body: [String: JSONValue] = [
      "pinnedAgentKeys": .array(keys.map { .string($0) }), "clientId": .string(clientId),
    ]
    // The first change stores the list that this device shows.
    if !sidebar.initialized { body["projects"] = .array(projects.map { .string($0) }) }
    sidebar.projects = projects
    sidebar.pinnedAgentKeys = keys
    sidebar.initialized = true
    do {
      sidebar = try await client.post("/api/sidebar-state", body, as: SidebarState.self)
    } catch {
      sidebar = previous
      self.error = error.localizedDescription
    }
  }

  /// Show the project of an agent that this device made.
  func ensureProject(_ project: String) async {
    guard sidebar.initialized, !sidebar.projects.contains(project) else { return }
    let projects = [project] + sidebar.projects
    sidebar.projects = projects
    _ = try? await client.post(
      "/api/sidebar-state",
      ["projects": .array(projects.map { .string($0) }), "clientId": .string(clientId)],
      as: SidebarState.self)
  }

  func rename(_ agent: AgentSummary, to name: String) async throws {
    try await client.post("/api/agent/rename", ["path": .string(agent.path), "name": .string(name)])
    await refresh()
  }

  func archive(_ agent: AgentSummary) async throws {
    try await client.post("/api/agents/delete", ["paths": .array([.string(agent.path)])])
    for (project, var index) in indexes {
      index.agents.removeAll { $0.id == agent.id }
      indexes[project] = index
    }
  }

  func restore(_ agent: AgentSummary) async throws {
    struct Result: Decodable {
      var path: String
      var project: String?
    }
    let result = try await client.post("/api/agent/restore", ["path": .string(agent.path)], as: Result.self)
    if let project = result.project { await ensureProject(project) }
    await refresh()
  }

  func setUnread(_ agent: AgentSummary, _ unread: Bool) async {
    try? await client.post("/api/agent/read-state", ["path": .string(agent.path), "unread": .bool(unread)])
    await refresh()
  }
}
