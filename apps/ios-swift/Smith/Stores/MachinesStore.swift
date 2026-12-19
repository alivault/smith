import Foundation
import Observation

/// The hub's machines and an agent list for each, as the web's window
/// sidebar: a heading for each machine, with its projects under it.
///
/// - `GET /api/machines`, then `/api/machines/events` (a `machines` event
///   with the whole list at each change: states, labels, versions).
/// - One `AgentsStore` per enabled machine, each with its own event stream
///   (`/m/<id>/events` for a remote machine, through the hub's proxy). The
///   web draws the machines it does not show from hub summaries; this app
///   shows all machines at once, so each gets the full list: the same rows,
///   projects, pins, and favicons as the local machine. The stream of a
///   machine that is not online is closed until it comes back.
/// - A hub without machines (404, an older Smith) has only `local`.
@MainActor
@Observable
final class MachinesStore {
  /// The machines in the hub's order: the local machine first.
  private(set) var machines: [MachineInfo]
  /// The hub lists machines (`/api/machines` answered).
  private(set) var supported = false
  private(set) var forwardsRevision = 0
  private(set) var stores: [String: AgentsStore] = [:]

  /// Called when an agent of any machine finishes or starts to wait.
  @ObservationIgnored var onChange: ((AgentRef, AgentSummary, AgentStatus) -> Void)?

  @ObservationIgnored let hub: SmithClient
  @ObservationIgnored private let listContext: String
  @ObservationIgnored private var streamTask: Task<Void, Never>?

  init(client: SmithClient, listContext: String) {
    hub = client.on(SmithClient.localMachine)
    self.listContext = listContext
    machines = [MachineInfo(id: SmithClient.localMachine, label: "")]
    collapsedKey = "smith.collapsedMachines." + client.base.absoluteString
    collapsed = Set(AppDefaults.for(hub).stringArray(forKey: collapsedKey) ?? [])
    let local = AgentsStore(client: hub, context: listContext)
    stores[SmithClient.localMachine] = local
    wire(local)
  }

  var local: AgentsStore { stores[SmithClient.localMachine]! }

  /// The list of a machine; the local one for an unknown machine.
  func store(_ machine: String) -> AgentsStore { stores[machine] ?? local }

  /// The machine has a list now (a remote one after the machines load).
  func hasStore(_ machine: String) -> Bool { stores[machine] != nil }

  func machine(_ id: String) -> MachineInfo? { machines.first { $0.id == id } }

  /// The list shows machine headings only when there is more than one.
  var multiple: Bool { machines.count > 1 }

  /// Machines that take new agents: online and on.
  var reachable: [MachineInfo] { machines.filter(\.reachable) }

  /// The error of the hub's `machines.json`, if it has one.
  private(set) var fileError: String?

  // MARK: - Actions (on the hub)

  /// A message for the user: the result of an update, or skipped machines
  /// (the web shows these as toasts).
  struct Notice: Identifiable {
    let id = UUID()
    var title: String
    var message: String
    /// A link to open from the alert (Approve in Tailscale), with its title.
    var url: URL?
    var urlTitle = "Open"
  }

  var notice: Notice?

  /// The version of the hub: the version of its own machine.
  var hubVersion: String? { machine(SmithClient.localMachine)?.shownVersion }

  /// The machines that Update All updates: behind, and not updating now.
  var behind: [MachineInfo] { machines.filter { $0.canUpdate(hub: hubVersion) && !$0.updating } }

  /// `POST /api/machines/<id>/<action>` (retry, rename, enable, disable,
  /// remove). The answer has the new list. Throws with the server's text.
  func act(_ id: String, _ action: String, _ body: [String: JSONValue] = [:]) async throws {
    let id = id.addingPercentEncoding(withAllowedCharacters: .urlPathAllowed) ?? id
    let snapshot: MachinesSnapshot = try await hub.post("/api/machines/\(id)/\(action)", body, as: MachinesSnapshot.self)
    apply(snapshot.machines, fileError: snapshot.fileError)
  }

  /// Update Smith on machines to the hub's version. The hub answers at
  /// once; the machine events show the progress, and `notice` the result.
  func update(_ ids: [String]) async throws {
    struct Entry: Decodable {
      var id: String
      var label: String?
      var action: String
      var reason: String?
    }
    struct Answer: Decodable {
      var plan: [Entry]?
      var machines: [MachineInfo]?
    }
    let answer = try await hub.post(
      "/api/machines/update", ["ids": .array(ids.map { .string($0) })], as: Answer.self)
    if let list = answer.machines { apply(list) }
    let plan = answer.plan ?? []
    for entry in plan where entry.action == "update" {
      if let started = answer.machines?.first(where: { $0.id == entry.id })?.update?.startedAt {
        updatesStartedHere[entry.id] = started
      }
    }
    // An update can end before this answer comes.
    reportEndedUpdates()
    let skipped = plan.filter { $0.action == "skip" }
    if !skipped.isEmpty {
      notice = Notice(
        title: "Not Updated",
        message: skipped.map { "\($0.label ?? $0.id): \($0.reason ?? "skipped")" }.joined(separator: "\n"))
    }
  }

  /// The updates that this app started: machine ID → the `startedAt` of
  /// the update.
  @ObservationIgnored private var updatesStartedHere: [String: Double] = [:]

  private func reportEndedUpdates() {
    for machine in machines {
      guard let update = machine.update, update.state != "updating",
        updatesStartedHere[machine.id] == update.startedAt
      else { continue }
      updatesStartedHere[machine.id] = nil
      if update.state == "done" {
        let version = update.version ?? machine.shownVersion ?? ""
        notice = Notice(title: "Updated", message: "\(machine.name) runs Smith \(version)".trimmingCharacters(in: .whitespaces))
      } else {
        notice = Notice(
          title: "Update Failed", message: "Could not update \(machine.name): \(update.message ?? "unknown error")",
          url: update.url.flatMap(URL.init(string:)),
          urlTitle: update.reason == TailscaleCheck.reason ? "Approve in Tailscale" : "Open")
      }
    }
  }

  // MARK: - ui_show

  /// The latest `ui_show` to follow (the list and the main view follow it).
  var showRequest: UIShow?
  /// The IDs already followed: each one only once.
  @ObservationIgnored private var followedShows = Set<String>()

  // MARK: - Folded machines

  /// Folded machine headings, per server, on this device (as the
  /// projects' folds).
  private(set) var collapsed: Set<String>
  @ObservationIgnored private let collapsedKey: String

  func setCollapsed(_ id: String, _ value: Bool) {
    if value { collapsed.insert(id) } else { collapsed.remove(id) }
    AppDefaults.for(hub).set(collapsed.sorted(), forKey: collapsedKey)
  }

  // MARK: - Stream

  func start() {
    local.start()
    guard streamTask == nil else { return }
    let hub = hub
    streamTask = Task { [weak self] in
      // An older hub has no machines: only the local list.
      do {
        let snapshot: MachinesSnapshot = try await hub.get("/api/machines")
        self?.apply(snapshot.machines, fileError: snapshot.fileError)
      } catch let error as APIError where error.status == 404 {
        self?.supported = false
        return
      } catch {
        // Offline: the stream below tries again.
      }
      for await message in EventStream.open(url: hub.url("/api/machines/events"), resume: false) {
        guard let self else { return }
        if case .event(.other("preview_forwards")) = message { self.forwardsRevision += 1 }
        if case .event(.machines(let snapshot)) = message {
          self.forwardsRevision += 1
          self.apply(snapshot.machines, fileError: snapshot.fileError)
        }
        if case .event(.uiShow(let show)) = message, self.followedShows.insert(show.id).inserted {
          self.showRequest = show
        }
      }
    }
  }

  func stop() {
    streamTask?.cancel()
    streamTask = nil
    for store in stores.values { store.stop() }
  }

  /// Connect again (the app came back to the foreground).
  func restart() {
    stop()
    start()
    for machine in machines where machine.reachable { store(machine.id).start() }
  }

  func refresh() async {
    await withTaskGroup(of: Void.self) { group in
      for machine in machines where machine.reachable {
        let store = store(machine.id)
        group.addTask { await store.refresh() }
      }
    }
  }

  private func apply(_ list: [MachineInfo], fileError: String? = nil) {
    supported = true
    if self.fileError != fileError { self.fileError = fileError }
    defer { reportEndedUpdates() }
    var next = list.filter { $0.isLocal } + list.filter { !$0.isLocal }
    if next.first?.isLocal != true { next.insert(MachineInfo(id: SmithClient.localMachine, label: ""), at: 0) }
    if next != machines { machines = next }
    for machine in next where !machine.isLocal {
      let store: AgentsStore
      if let known = stores[machine.id] {
        store = known
      } else {
        store = AgentsStore(client: hub.on(machine.id), context: listContext)
        wire(store)
        stores[machine.id] = store
      }
      if machine.reachable { store.start() } else { store.stop() }
    }
    // Machines that the hub removed.
    let ids = Set(next.map(\.id))
    for (id, store) in stores where !ids.contains(id) {
      store.stop()
      stores[id] = nil
    }
  }

  private func wire(_ store: AgentsStore) {
    let machine = store.machine
    store.onChange = { [weak self] agent, status in
      self?.onChange?(AgentRef(machine, agent.path), agent, status)
    }
  }
}
