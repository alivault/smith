import Foundation
import Observation

@MainActor
@Observable
final class AgentsStore {
  func subagents(of agent: AgentSummary) -> [AgentSummary] {
    allAgents.filter { $0.parent == agent.id && $0.id != agent.id }.sorted { $0.promptTime > $1.promptTime }
  }

  func descendants(of agent: AgentSummary) -> [AgentSummary] {
    let children = Dictionary(grouping: allAgents.filter { $0.parent != nil }, by: { $0.parent ?? "" })
    var found: [AgentSummary] = []
    var seen: Set<String> = [agent.id]
    var next = children[agent.id] ?? []
    while let child = next.popLast() {
      guard seen.insert(child.id).inserted else { continue }
      found.append(child)
      next += children[child.id] ?? []
    }
    return found
  }

  func parent(of agent: AgentSummary) -> AgentSummary? {
    guard let parent = agent.parent, parent != agent.id else { return nil }
    return allAgents.first { $0.id == parent }
  }

  @ObservationIgnored var editorSeeds = [String: AgentEditorSeed]()

  func takeEditor(path: String) -> AgentEditorSeed? { editorSeeds.removeValue(forKey: path) }

  private(set) var indexes: [String: ProjectIndex] = [:]
  private(set) var sidebar = SidebarState()
  private(set) var serverProjects: [String] = []
  private(set) var tree = AgentTree()
  private(set) var pinnedKeys: [String]
  private(set) var loaded = false
  private(set) var connected = false
  var error: String?

  @ObservationIgnored var onQuestion: ((AgentSummary) -> Void)?
  @ObservationIgnored var onDone: ((AgentDone) -> Void)?
  @ObservationIgnored var onUnpin: ((AgentSummary) -> Void)?

  @ObservationIgnored let client: SmithClient
  var machine: String { client.machine }
  @ObservationIgnored private let context: String
  @ObservationIgnored private let clientId = "iosn-\(UUID().uuidString.prefix(8).lowercased())"
  @ObservationIgnored private var streamTask: Task<Void, Never>?
  @ObservationIgnored private var revisions: [String: String] = [:]
  @ObservationIgnored private var lastStatus: [String: AgentStatus] = [:]

  @ObservationIgnored private let defaults: UserDefaults
  @ObservationIgnored private let pinsKey: String
  @ObservationIgnored private var sidebarShared = false
  @ObservationIgnored private var sidebarLoaded = false
  @ObservationIgnored private var sidebarSends = 0
  @ObservationIgnored private var sidebarTail: Task<Void, Never>?
  @ObservationIgnored private var deferredRead = false
  @ObservationIgnored private var fetchTail: Task<Void, Never>?
  @ObservationIgnored private var readChanges: [String: Bool] = [:]
  @ObservationIgnored private var seenDone = Set<String>()
  @ObservationIgnored private var hasOnlySnapshot = false

  @discardableResult
  private func change(_ edit: (inout SidebarState) -> Void) -> Task<Void, Never> {
    let previous = sidebar
    var next = previous
    next.projects = projects
    edit(&next)
    next.initialized = true
    guard next != previous else { return Task {} }
    var body: [String: JSONValue] = ["clientId": .string(clientId), "base": .object(previous.lists)]
    for (field, value) in next.lists where value != previous.lists[field] { body[field] = value }
    sidebar = next
    sidebarChanged()
    sidebarSends += 1
    let prior = sidebarTail
    let task = Task {
      await prior?.value
      do {
        let answer = try await client.post("/api/sidebar-state", body, as: SidebarState.self)
        if sidebarSends == 1 { apply(answer) }
      } catch {
        deferredRead = true
        if sidebarSends == 1 {
          sidebar = previous
          sidebarChanged()
        }
        self.error = "Could not save the change: \(error.localizedDescription)"
      }
      sidebarSends -= 1
      if sidebarSends == 0 {
        sidebarTail = nil
        if deferredRead { deferredRead = false; await loadSidebar() }
      }
    }
    sidebarTail = task
    return task
  }

  private func apply(_ state: SidebarState) {
    guard state.revision >= sidebar.revision || state.revision < 0 || !state.initialized else { return }
    guard state != sidebar else { return }
    sidebar = state
    sidebarChanged()
  }

  private func sidebarChanged() {
    if pinnedKeys != sidebar.pinnedAgentKeys {
      pinnedKeys = sidebar.pinnedAgentKeys
      defaults.set(pinnedKeys, forKey: pinsKey)
    }
    rebuildTree()
  }

  private func rebuildTree() {
    let next = AgentTree(projects.flatMap { indexes[$0]?.agents ?? [] })
    if next != tree { tree = next }
  }

  var canChangeProjects: Bool { sidebarShared }

  var unlistedProjects: [String] {
    let listed = Set(projects)
    return serverProjects.filter { !listed.contains($0) }
  }

  var projectsByLastUse: [String] {
    let used = lastUse
    return projects.enumerated().sorted {
      let (left, right) = (used[$0.element] ?? 0, used[$1.element] ?? 0)
      return left != right ? left > right : $0.offset < $1.offset
    }.map(\.element)
  }

  var lastUse: [String: Double] {
    indexes.mapValues { $0.agents.map(\.promptTime).max() ?? 0 }
  }

  func removeProject(_ project: String) {
    change { $0.projects.removeAll { $0 == project } }
  }

  func showProject(ofAgent path: String) {
    for (project, index) in indexes where index.agents.contains(where: { $0.path == path }) {
      Task { await ensureProject(project) }
    }
  }

  struct Favicon: Equatable {
    var url: URL?
    var darkURL: URL?
    var fetched: Date
  }

  private(set) var favicons: [String: Favicon] = [:]
  @ObservationIgnored private var faviconLoads: Set<String> = []

  func loadFavicon(_ project: String) async {
    if let known = favicons[project], Date.now.timeIntervalSince(known.fetched) < 300 { return }
    guard faviconLoads.insert(project).inserted else { return }
    defer { faviconLoads.remove(project) }
    guard let answer: FaviconAnswer = try? await client.get("/api/files/favicon", [("cwd", project), ("context", context)])
    else {
      favicons[project] = Favicon(url: favicons[project]?.url, darkURL: favicons[project]?.darkURL, fetched: .now)
      return
    }
    func file(_ icon: FaviconAnswer.File?) -> URL? {
      guard let icon else { return nil }
      var query = [("cwd", project), ("path", icon.path)]
      if let version = icon.version { query.append(("v", version)) }
      query.append(("context", context))
      return client.url("/api/files/raw", query)
    }
    let icon = answer.favicon?.value
    favicons[project] = Favicon(
      url: file(icon.map { .init(path: $0.path, version: $0.version) }), darkURL: file(icon?.dark), fetched: .now)
  }

  init(client: SmithClient, context: String) {
    self.client = client
    self.context = context
    let server = client.base.absoluteString + (client.isRemote ? "#" + client.machine : "")
    defaults = AppDefaults.for(client)
    pinsKey = "smith.pinnedAgents." + server
    pinnedKeys = defaults.stringArray(forKey: pinsKey) ?? []
  }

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
    pinnedKeys.contains(agent.pinKey)
  }

  func showSnapshot(_ summary: MachineInfo.Summary) {
    guard !loaded, indexes.isEmpty, let agents = summary.agents else { return }
    hasOnlySnapshot = true
    serverProjects = summary.projects ?? []
    indexes = Dictionary(grouping: agents.map(\.summary), by: { $0.cwd ?? "" }).reduce(into: [:]) {
      $0[$1.key] = ProjectIndex(project: $1.key, revision: "", agents: $1.value)
    }
    rebuildTree()
  }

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
          self.sidebarLoaded = false
          self.loaded = true
        case .connecting: break
        case .event(.agents(let event)): await self.onAgents(event)
        case .event(.agentDone(let done)): self.onAgentDone(done)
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

  func restart() {
    stop()
    start()
  }

  private func onAgents(_ event: AgentsEvent) async {
    let states = event.projectStates ?? []
    let all = event.projects ?? states.map(\.path)
    serverProjects = all
    if !sidebarLoaded { await loadSidebar() }
    let shown = Set(projects + all)
    indexes = indexes.filter { shown.contains($0.key) }
    revisions = revisions.filter { shown.contains($0.key) }
    let changed = shown.filter { project in
      guard let state = states.first(where: { $0.path == project }) else {
        return revisions[project] == nil || indexes[project]?.agents.isEmpty == false
      }
      return state.revision != revisions[project]
    }
    await fetch(Array(changed))
  }

  private func onAgentDone(_ done: AgentDone) {
    guard done.parent == nil, done.waiting == nil, done.id.map({ seenDone.insert($0).inserted }) != false else { return }
    onDone?(done)
  }

  private func loadSidebar() async {
    do {
      let state: SidebarState = try await client.get("/api/sidebar-state")
      sidebarShared = true
      sidebarLoaded = true
      guard sidebarSends == 0 else { deferredRead = true; return }
      apply(state)
    } catch let error as APIError where error.status == 404 {
      sidebarShared = false
      sidebarLoaded = true
    } catch {
    }
  }

  private func fetch(_ projects: [String], settling path: String? = nil) async {
    let prior = fetchTail
    let task = Task {
      await prior?.value
      await load(projects, settling: path)
    }
    fetchTail = task
    await task.value
  }

  private func load(_ projects: [String], settling path: String?) async {
    defer { loaded = true }
    guard !projects.isEmpty else { rebuildTree(); return }
    do {
      let result = try await client.projectIndexes(projects)
      if hasOnlySnapshot {
        hasOnlySnapshot = false
        indexes = [:]
      }
      if let path { readChanges[path] = nil }
      for (project, index) in result {
        revisions[project] = index.revision
        if indexes[project] != index { indexes[project] = withReadChanges(index) }
      }
      error = nil
      rebuildTree()
      noticeQuestions()
    } catch {
      if let path { readChanges[path] = nil }
      self.error = error.localizedDescription
    }
  }

  private func withReadChanges(_ index: ProjectIndex) -> ProjectIndex {
    guard !readChanges.isEmpty else { return index }
    var index = index
    for (offset, agent) in index.agents.enumerated() {
      if let unread = readChanges[agent.path] { index.agents[offset].unread = unread }
    }
    return index
  }

  private func noticeQuestions() {
    let known = !lastStatus.isEmpty
    let agents = allAgents
    for agent in agents where known && agent.parent == nil && agent.needsAnswer && lastStatus[agent.id] != .waiting {
      onQuestion?(agent)
    }
    lastStatus = Dictionary(agents.map { ($0.id, AgentStatus($0)) }, uniquingKeysWith: { first, _ in first })
  }

  func refresh() async {
    await loadSidebar()
    await fetch(Array(Set(projects + serverProjects)))
  }

  func togglePin(_ agent: AgentSummary) async {
    let key = agent.pinKey
    if isPinned(agent) { onUnpin?(agent) }
    await change {
      if $0.pinnedAgentKeys.contains(key) {
        $0.pinnedAgentKeys.removeAll { $0 == key }
      } else {
        $0.pinnedAgentKeys.insert(key, at: 0)
      }
    }.value
  }

  func movePin(_ key: String, before: String?) {
    change { $0.pinnedAgentKeys = PinOrder.moving(key, before: before, in: $0.pinnedAgentKeys) }
  }

  func setPinOrder(_ order: [String]) {
    change { $0.pinOrder = order }
  }

  func ensureProject(_ project: String) async {
    guard sidebarShared, !projects.contains(project) else { return }
    await change { $0.projects = [project] + $0.projects.filter { $0 != project } }.value
  }

  func addProject(_ path: String) async throws {
    guard sidebarShared else { throw APIError(status: 0, message: "Shared projects are unavailable.") }
    await ensureProject(path)
    guard projects.contains(path) else { throw APIError(status: 0, message: error ?? "Could not add project.") }
    await fetch([path])
  }

  func rename(_ agent: AgentSummary, to name: String) async throws {
    try await client.post("/api/agent/rename", ["path": .string(agent.path), "name": .string(name)])
    await refresh()
  }

  func archive(_ agent: AgentSummary) async throws {
    try await archive([agent], removeWorktree: false)
  }

  func archive(_ agents: [AgentSummary], removeWorktree: Bool) async throws {
    let ids = Set(agents.map(\.id))
    try await client.post("/api/agents/delete", ["paths": .array(agents.map { .string($0.path) }), "removeWorktree": .bool(removeWorktree)])
    for (project, var index) in indexes {
      index.agents.removeAll { ids.contains($0.id) }
      indexes[project] = index
    }
    rebuildTree()
  }

  func restore(_ agent: AgentSummary) async throws {
    try await restore(path: agent.path)
  }

  func restore(path: String) async throws {
    struct Result: Decodable {
      var path: String
      var project: String?
    }
    let result = try await client.post("/api/agent/restore", ["path": .string(path)], as: Result.self)
    if let project = result.project { await ensureProject(project) }
    await refresh()
  }

  func setUnread(_ agent: AgentSummary, _ unread: Bool) async {
    readChanges[agent.path] = unread
    indexes = indexes.mapValues(withReadChanges)
    rebuildTree()
    var failure: String?
    do {
      try await client.post("/api/agent/read-state", ["path": .string(agent.path), "unread": .bool(unread)])
    } catch { failure = error.localizedDescription }
    await fetch(indexes.filter { $0.value.agents.contains { $0.path == agent.path } }.map(\.key), settling: agent.path)
    if let failure { error = failure }
  }
}

private extension SidebarState {
  var lists: [String: JSONValue] {
    [
      "projects": .array(projects.map(JSONValue.string)),
      "pinnedAgentKeys": .array(pinnedAgentKeys.map(JSONValue.string)),
      "pinOrder": .array(pinOrder.map(JSONValue.string)),
    ]
  }
}

nonisolated struct FaviconAnswer: Decodable, Sendable {
  nonisolated struct File: Decodable, Sendable {
    var path: String
    var version: String?
  }
  nonisolated struct Icon: Decodable, Sendable {
    var path: String
    var version: String?
    var dark: File?
  }
  var favicon: Lenient<Icon>?
}
