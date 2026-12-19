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
    var rows: [AgentTreeRow]
    /// Rows that the main list hides; "Show All" opens them all.
    var hiddenCount = 0
    /// All rows of the project, for "Show All".
    var total = 0
  }

  // MARK: - Agents per project

  /// The first agents of a project that the main list shows (the web's
  /// `INITIAL_PROJECT_AGENT_RENDER_COUNT`); busy agents show too.
  static let initialRenderCount = 3

  /// The first `count` rows, and after them each busy row (it works,
  /// waits for a job, or waits for an answer) with the rows of its parents:
  /// the web's `withBusyAgents` with `busyAgentKeys`.
  nonisolated static func limit(_ rows: [AgentTreeRow], count: Int) -> [AgentTreeRow] {
    guard count < rows.count else { return rows }
    let rowIds = Set(rows.map(\.agent.id))
    let byId = Dictionary(rows.map { ($0.agent.id, $0.agent) }, uniquingKeysWith: { first, _ in first })
    var busy = Set<String>()
    for row in rows {
      let status = AgentStatus(row.agent)
      let hiddenBusy = row.hiddenStatus.map { $0 == .waiting || $0 == .working || $0 == .pending } ?? false
      guard status == .working || status == .pending || status == .waiting || hiddenBusy else { continue }
      var id: String? = row.agent.id
      while let current = id, rowIds.contains(current), busy.insert(current).inserted {
        id = byId[current]?.parent
      }
    }
    return rows.enumerated().filter { $0.offset < count || busy.contains($0.element.agent.id) }.map(\.element)
  }

  /// Parents that you opened or closed (agent ID → open); the rest follow
  /// the default (open when a subagent works or waits). Kept on the device.
  private(set) var expandedOverrides: [String: Bool]
  @ObservationIgnored private let expandedKey: String
  @ObservationIgnored private let defaults: UserDefaults

  func setExpanded(_ row: AgentTreeRow, _ expanded: Bool) {
    expandedOverrides[row.agent.id] = expanded
    // Keep the list short: only agents that the server still has.
    let ids = Set(allAgents.map(\.id))
    expandedOverrides = expandedOverrides.filter { ids.contains($0.key) }
    defaults.set(expandedOverrides, forKey: expandedKey)
  }

  /// The direct subagents of an agent.
  func subagents(of agent: AgentSummary) -> [AgentSummary] {
    AgentOrder.sorted(allAgents.filter { $0.parent == agent.id && $0.id != agent.id })
  }

  func parent(of agent: AgentSummary) -> AgentSummary? {
    guard let parent = agent.parent, parent != agent.id else { return nil }
    return allAgents.first { $0.id == parent }
  }

  @ObservationIgnored var editorSeeds = [String: AgentEditorSeed]()

  func takeEditor(path: String) -> AgentEditorSeed? { editorSeeds.removeValue(forKey: path) }

  var filters = [String: Set<SidebarStatus>]()
  var grouping = SidebarGrouping.project
  var flat = false
  private(set) var markingRead = false

  private(set) var indexes: [String: ProjectIndex] = [:]
  private(set) var sidebar = SidebarState()
  private(set) var serverProjects: [String] = []
  private(set) var loaded = false
  private(set) var connected = false
  var error: String?

  /// Called when an agent finishes a turn or starts to wait for an answer.
  @ObservationIgnored var onChange: ((AgentSummary, AgentStatus) -> Void)?

  @ObservationIgnored let client: SmithClient
  /// The machine of this list (`local`, or a remote machine's ID).
  var machine: String { client.machine }
  @ObservationIgnored private let context: String
  @ObservationIgnored private let clientId = "iosn-\(UUID().uuidString.prefix(8).lowercased())"
  @ObservationIgnored private var streamTask: Task<Void, Never>?
  @ObservationIgnored private var revisions: [String: String] = [:]
  @ObservationIgnored private var lastStatus: [String: AgentStatus] = [:]

  // MARK: - Folded sections

  /// The folded sections of the list ("pinned", or a project folder), per
  /// server, kept in UserDefaults.
  private(set) var collapsed: Set<String>
  @ObservationIgnored private let collapsedKey: String

  func setCollapsed(_ id: String, _ value: Bool) {
    setCollapsed([id], value)
  }

  func setCollapsed(_ ids: [String], _ value: Bool) {
    let before = collapsed
    if value { collapsed.formUnion(ids) } else { collapsed.subtract(ids) }
    guard before != collapsed else { return }
    defaults.set(collapsed.sorted(), forKey: collapsedKey)
    guard sharedFolds else { return }
    var body: [String: JSONValue] = [
      "collapsedProjects": SidebarSnapshot.folds(collapsed), "clientId": .string(clientId),
      "base": sidebar.changeBase(folds: before),
    ]
    let previous = sidebar
    if !sidebar.initialized {
      sidebar.projects = projects
      sidebar.initialized = true
      body["projects"] = .array(sidebar.projects.map(JSONValue.string))
    }
    enqueue(body, previous: previous, previousFolds: before)
  }

  // MARK: - Removed projects

  /// Remove from List, as the web's "Remove from sidebar": the project
  /// leaves the shared project list (`POST /api/sidebar-state`), so the
  /// web and other devices drop it too, live (`sidebar_state`). Nothing is
  /// deleted. Its agents still show in search, Pinned, and Archived. As on
  /// the web, a project comes back when you open one of its agents, start
  /// an agent in it, or restore one of its agents (`ensureProject`).
  ///
  /// A server without the shared list (no `/api/sidebar-state`) keeps a
  /// list of removed projects on this device instead.
  private(set) var hiddenProjects: Set<String>
  @ObservationIgnored private let hiddenKey: String
  /// The server keeps the shared sidebar state (its GET answered).
  @ObservationIgnored private var sidebarShared = false
  /// Sends of the shared state in flight: a read meanwhile must not put
  /// back the old list (as the web's `#sending`).
  @ObservationIgnored private var sidebarSends = 0
  @ObservationIgnored private var sharedFolds = false
  @ObservationIgnored private var sidebarTail: Task<Void, Never>?
  @ObservationIgnored private var deferredRead = false

  /// Send in tap order. Two fast toggles must not arrive in the opposite order.
  /// Only the last response can replace our optimistic local state.
  @discardableResult
  private func enqueue(_ body: [String: JSONValue], previous: SidebarState, previousFolds: Set<String>? = nil) -> Task<Void, Never> {
    sidebarSends += 1
    let prior = sidebarTail
    let task = Task {
      await prior?.value
      do {
        let answer = try await client.post("/api/sidebar-state", body, as: SidebarSnapshot.self)
        if sidebarSends == 1 { apply(answer) }
      } catch {
        deferredRead = true
        if sidebarSends == 1 {
          sidebar = previous
          if let previousFolds {
            collapsed = previousFolds
            defaults.set(collapsed.sorted(), forKey: collapsedKey)
          }
        }
        self.error = "Could not update the sidebar: \(error.localizedDescription)"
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

  private func apply(_ snapshot: SidebarSnapshot) {
    let state = snapshot.state
    guard state.revision >= sidebar.revision || state.revision < 0 || !state.initialized else { return }
    sidebar = state
    sharedFolds = snapshot.collapsed != nil
    if let folds = snapshot.collapsed, state.initialized, folds != collapsed {
      collapsed = folds
      defaults.set(folds.sorted(), forKey: collapsedKey)
    }
  }

  func removeFromList(_ project: String) {
    // As on the web, its fold state goes too.
    setCollapsed(project, false)
    guard sidebarShared else {
      hiddenProjects.insert(project)
      defaults.set(hiddenProjects.sorted(), forKey: hiddenKey)
      return
    }
    // The list the list shows now (the agents' projects too while the
    // server has no list yet), without this one.
    saveProjects(projects.filter { $0 != project })
  }

  // MARK: - Project order

  /// The projects as the list shows them, in order (not the removed ones).
  var orderedProjects: [String] { projects.filter { !hiddenProjects.contains($0) } }

  /// The order is the shared list's (as the web's drag, `reorderSidebarProjects`),
  /// so a server without it cannot keep one.
  var canReorder: Bool { sidebarShared }

  /// A new order of the shown projects; the others keep their places after them.
  func reorderProjects(_ order: [String]) {
    let next = order + projects.filter { !order.contains($0) }
    guard sidebarShared, next != projects else { return }
    // At once (in the caller's animation); the send puts it back on a failure.
    saveProjects(next)
  }

  func moveToTop(_ project: String) {
    reorderProjects([project] + orderedProjects.filter { $0 != project })
  }

  /// Send the project list to the server (the web's update: the whole
  /// list, with this client's ID, so its own event is skipped).
  @discardableResult
  private func saveProjects(_ next: [String]) -> Task<Void, Never> {
    let previous = sidebar
    sidebar.projects = next
    sidebar.initialized = true
    return enqueue(["projects": .array(next.map(JSONValue.string)), "clientId": .string(clientId),
      "base": previous.changeBase()], previous: previous)
  }

  /// Show the project of an agent that you open (the web adds the shown
  /// agent's project to its list).
  func showProject(ofAgent path: String) {
    for (project, index) in indexes where index.agents.contains(where: { $0.path == path }) {
      Task { await ensureProject(project) }
    }
  }

  /// The removed projects of an older build (kept on this device): send
  /// them once to the shared list, then forget them.
  private func migrateHiddenProjects() async {
    guard sidebarShared, !hiddenProjects.isEmpty else { return }
    let hidden = hiddenProjects
    hiddenProjects = []
    defaults.removeObject(forKey: hiddenKey)
    let next = projects.filter { !hidden.contains($0) }
    if next != sidebar.projects || !sidebar.initialized { await saveProjects(next).value }
  }

  // MARK: - Project icons

  /// A project's favicon (`/api/files/favicon`): the URL of its bytes, or
  /// nil for none. The answer is kept for 5 minutes, as on the web.
  struct Favicon: Equatable {
    var url: URL?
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
      // No answer (an older server, or offline): the folder, until later.
      favicons[project] = Favicon(url: favicons[project]?.url, fetched: .now)
      return
    }
    let url = answer.favicon?.value.map { icon in
      var query = [("cwd", project), ("path", icon.path)]
      if let version = icon.version { query.append(("v", version)) }
      query.append(("context", context))
      return client.url("/api/files/raw", query)
    }
    favicons[project] = Favicon(url: url, fetched: .now)
  }

  init(client: SmithClient, context: String) {
    self.client = client
    self.context = context
    // The keys of the local machine are the ones from before machines.
    let server = client.base.absoluteString + (client.isRemote ? "#" + client.machine : "")
    // The demo keeps its own (`AppDefaults`).
    defaults = AppDefaults.for(client)
    collapsedKey = "smith.collapsedSections." + server
    collapsed = Set(defaults.stringArray(forKey: collapsedKey) ?? [])
    hiddenKey = "smith.hiddenProjects." + server
    // Per server: agent IDs such as `s2` repeat across servers.
    expandedKey = "smith.agentTreeExpanded." + server
    expandedOverrides = (defaults.dictionary(forKey: expandedKey) as? [String: Bool]) ?? [:]
    hiddenProjects = Set(defaults.stringArray(forKey: hiddenKey) ?? [])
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

  /// The sections of the list. With `project`, only that project, with all
  /// its agents (the "Show All" page); else each project shows its first
  /// agents and the busy ones.
  func sections(search: String, project only: String? = nil) -> [Section] {
    let needle = search.trimmingCharacters(in: .whitespaces).lowercased()
    let all = allAgents
    let byId = Dictionary(all.map { ($0.id, $0) }, uniquingKeysWith: { first, _ in first })
    let overrides = expandedOverrides
    let isExpanded = { (agent: AgentSummary, fallback: Bool) in overrides[agent.id] ?? fallback }
    var byKey: [String: AgentSummary] = [:]
    for agent in all { byKey[agent.pinKey] = agent }
    let pinnedKeys = Set(sidebar.pinnedAgentKeys)

    let global = filters["machine"] ?? []
    let byState = grouping == .status && only == nil && needle.isEmpty
    // Search and filters always show all matching subagents.
    if !needle.isEmpty || flat || byState || !global.isEmpty || filters.values.contains(where: { !$0.isEmpty }) {
      func matches(_ agent: AgentSummary) -> Bool {
        guard global.isEmpty || global.contains(where: { $0.matches(agent) }) else { return false }
        return needle.isEmpty || agent.id.lowercased().contains(needle)
          || agent.displayTitle.lowercased().contains(needle)
          || (agent.lastMessagePreview ?? "").lowercased().contains(needle)
          || Format.projectName(agent.cwd ?? "").lowercased().contains(needle)
      }
      func row(_ agent: AgentSummary) -> AgentTreeRow {
        AgentTreeRow(
          agent: agent, depth: 0, descendantCount: 0, expanded: false, orphan: false, hiddenStatus: nil,
          parentTitle: agent.parent.flatMap { byId[$0]?.displayTitle })
      }
      func included(_ agent: AgentSummary, group: String) -> Bool {
        let filter = filters[group] ?? []
        return matches(agent) && (filter.isEmpty || filter.contains { $0.matches(agent) })
      }
      var result: [Section] = []
      let pinned = sidebar.pinnedAgentKeys.compactMap { byKey[$0] }.filter { included($0, group: "pinned") }
      if only == nil && (!pinned.isEmpty || filters["pinned"]?.isEmpty == false) {
        result.append(Section(id: "pinned", title: "Pinned", rows: pinned.map(row)))
      }
      // Also the agents of projects that are not in the list (removed).
      let searched = needle.isEmpty ? orderedProjects : projects + indexes.keys.sorted().filter { !projects.contains($0) }
      if byState {
        let agents = searched.flatMap { indexes[$0]?.agents ?? [] }.filter { !pinnedKeys.contains($0.pinKey) && matches($0) }
        for state in SidebarStatus.allCases where state != .live {
          let rows = AgentOrder.sorted(agents.filter { state.matches($0) }).map(row)
          if !rows.isEmpty { result.append(Section(id: "state:" + state.rawValue, title: state.rawValue, rows: rows)) }
        }
        return result
      }
      for project in searched where only == nil || project == only {
        let agents = AgentOrder.sorted(
          (indexes[project]?.agents ?? []).filter { (only != nil || !pinnedKeys.contains($0.pinKey)) && included($0, group: project) })
        if agents.isEmpty && (!needle.isEmpty || (!global.isEmpty && filters[project]?.isEmpty != false)) { continue }
        result.append(
          Section(
            id: project, title: Format.projectName(project), subtitle: Format.shortPath(project),
            rows: agents.map(row)))
      }
      return result
    }

    // Pinned: each pinned agent with its subtree. A pinned agent under a
    // pinned parent shows only in that parent's tree.
    let children = AgentTree.children(of: all)
    var pinnedTree = Set<String>()
    let pinned = sidebar.pinnedAgentKeys.compactMap { byKey[$0] }
    let pinnedIds = Set(pinned.map(\.id))
    let pinnedRoots = pinned.filter { agent in
      var seen: Set<String> = [agent.id]
      var parent = agent.parent.flatMap { byId[$0] }
      while let current = parent, seen.insert(current.id).inserted {
        if pinnedIds.contains(current.id) { return false }
        parent = current.parent.flatMap { byId[$0] }
      }
      return true
    }
    for root in pinnedRoots {
      pinnedTree.insert(root.id)
      for agent in AgentTree.descendants(of: root.id, children: children) { pinnedTree.insert(agent.id) }
    }
    var result: [Section] = []
    if only == nil && !pinnedRoots.isEmpty {
      let rows = AgentTree.rows(
        roots: pinnedRoots, members: all, all: all, drawUnreached: false, isExpanded: isExpanded)
      result.append(Section(id: "pinned", title: "Pinned", rows: rows))
    }
    for project in projects where (only == nil && !hiddenProjects.contains(project)) || project == only {
      // The project page lists all its agents, the pinned ones too.
      let members = (indexes[project]?.agents ?? []).filter { only != nil || !pinnedTree.contains($0.id) }
      let rows = AgentTree.rows(
        roots: AgentTree.roots(of: members), members: members, all: all, isExpanded: isExpanded)
      let shown = only == nil ? Self.limit(rows, count: Self.initialRenderCount) : rows
      result.append(
        Section(
          id: project, title: Format.projectName(project), subtitle: Format.shortPath(project), rows: shown,
          hiddenCount: rows.count - shown.count, total: rows.count))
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
    do {
      let snapshot: SidebarSnapshot = try await client.get("/api/sidebar-state")
      sidebarShared = true
      guard sidebarSends == 0 else { deferredRead = true; return }
      apply(snapshot)
      await migrateHiddenProjects()
    } catch let error as APIError where error.status == 404 {
      // An older server: no shared list.
      sidebarShared = false
    } catch {
      // Offline: keep what is known.
    }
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
      "base": previous.changeBase(),
    ]
    // The first change stores the list that this device shows.
    if !sidebar.initialized { body["projects"] = .array(projects.map { .string($0) }) }
    sidebar.projects = projects
    sidebar.pinnedAgentKeys = keys
    sidebar.initialized = true
    await enqueue(body, previous: previous).value
  }

  /// Show the project of an agent that this device made.
  /// Put a project back in the list (first, as the web does for a new
  /// or opened agent's project).
  func ensureProject(_ project: String) async {
    if hiddenProjects.remove(project) != nil {
      defaults.set(hiddenProjects.sorted(), forKey: hiddenKey)
    }
    guard sidebarShared, !projects.contains(project) else { return }
    await saveProjects([project] + projects).value
  }

  func addProject(_ path: String) async throws {
    guard sidebarShared else { throw APIError(status: 0, message: "Shared projects are unavailable.") }
    await ensureProject(path)
    guard projects.contains(path) else { throw APIError(status: 0, message: error ?? "Could not add project.") }
    setCollapsed(path, false)
    await fetch([path])
  }

  func didMoveProject(from: String, to: String) async {
    indexes[from] = nil
    revisions[from] = nil
    serverProjects.removeAll { $0 == from }
    if collapsed.contains(from) { setCollapsed(from, false); setCollapsed(to, true) }
    await refresh()
    await fetch([to])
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
    do {
      try await client.post("/api/agent/read-state", ["path": .string(agent.path), "unread": .bool(unread)])
      await refresh()
    } catch { self.error = error.localizedDescription }
  }

  func markRead(_ group: String) async {
    guard !markingRead else { return }
    markingRead = true
    defer { markingRead = false }
    let members = group == "machine" ? allAgents : group == "pinned" ? allAgents.filter(isPinned) : indexes[group]?.agents ?? []
    var failures = 0
    for agent in members where agent.isUnread {
      do { try await client.post("/api/agent/read-state", ["path": .string(agent.path), "unread": .bool(false)]) }
      catch { failures += 1 }
    }
    await refresh()
    if failures > 0 { error = "Could not mark \(failures) agents as read." }
  }
}

private struct SidebarSnapshot: Decodable {
  static let pinned = "__smith_pinned_sessions__"
  let state: SidebarState
  let collapsed: Set<String>?
  enum CodingKeys: CodingKey { case collapsedProjects }

  init(from decoder: Decoder) throws {
    state = try SidebarState(from: decoder)
    let keys = try decoder.container(keyedBy: CodingKeys.self)
    let flags = try keys.decodeIfPresent([String: Bool].self, forKey: .collapsedProjects)
    collapsed = flags.map { values in Set(values.filter(\.value).keys.map { $0 == Self.pinned ? "pinned" : $0 }) }
  }

  static func folds(_ ids: Set<String>) -> JSONValue {
    .object(Dictionary(ids.map { ($0 == "pinned" ? pinned : $0, JSONValue.bool(true)) }, uniquingKeysWith: { first, _ in first }))
  }
}

private extension SidebarState {
  func changeBase(folds: Set<String>? = nil) -> JSONValue {
    var base: [String: JSONValue] = ["projects": .array(projects.map(JSONValue.string)), "pinnedAgentKeys": .array(pinnedAgentKeys.map(JSONValue.string))]
    if let folds { base["collapsedProjects"] = SidebarSnapshot.folds(folds) }
    return .object(base)
  }
}

/// The answer of `/api/files/favicon`: `{ ok, cwd, favicon: { path, version } | null }`.
nonisolated struct FaviconAnswer: Decodable, Sendable {
  nonisolated struct Icon: Decodable, Sendable {
    var path: String
    var version: String?
  }
  var favicon: Lenient<Icon>?
}
