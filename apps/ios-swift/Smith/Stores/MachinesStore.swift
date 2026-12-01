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
    collapsed = Set(UserDefaults.standard.stringArray(forKey: collapsedKey) ?? [])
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

  // MARK: - Folded machines

  /// Folded machine headings, per server, on this device (as the
  /// projects' folds).
  private(set) var collapsed: Set<String>
  @ObservationIgnored private let collapsedKey: String

  func setCollapsed(_ id: String, _ value: Bool) {
    if value { collapsed.insert(id) } else { collapsed.remove(id) }
    UserDefaults.standard.set(collapsed.sorted(), forKey: collapsedKey)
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
        self?.apply(snapshot.machines)
      } catch let error as APIError where error.status == 404 {
        self?.supported = false
        return
      } catch {
        // Offline: the stream below tries again.
      }
      for await message in EventStream.open(url: hub.url("/api/machines/events"), resume: false) {
        guard let self else { return }
        if case .event(.machines(let snapshot)) = message { self.apply(snapshot.machines) }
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

  private func apply(_ list: [MachineInfo]) {
    supported = true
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
