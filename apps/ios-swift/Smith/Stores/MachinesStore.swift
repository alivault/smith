import Foundation
import Observation

@MainActor
@Observable
final class MachinesStore {
  private(set) var machines: [MachineInfo]
  private(set) var supported = false
  private(set) var forwardsRevision = 0
  private(set) var stores: [String: AgentsStore] = [:]

  @ObservationIgnored var onNotice: ((AgentRef, NoticeText) -> Void)?

  @ObservationIgnored let hub: SmithClient
  @ObservationIgnored private let listContext: String
  @ObservationIgnored private var streamTask: Task<Void, Never>?

  init(client: SmithClient, listContext: String) {
    hub = client.on(SmithClient.localMachine)
    self.listContext = listContext
    machines = [MachineInfo(id: SmithClient.localMachine, label: "")]
    let local = AgentsStore(client: hub, context: listContext)
    stores[SmithClient.localMachine] = local
    wire(local)
  }

  var local: AgentsStore { stores[SmithClient.localMachine]! }

  func store(_ machine: String) -> AgentsStore { stores[machine] ?? local }

  func hasStore(_ machine: String) -> Bool { stores[machine] != nil }

  func machine(_ id: String) -> MachineInfo? { machines.first { $0.id == id } }

  var multiple: Bool { machines.count > 1 }

  var reachable: [MachineInfo] { machines.filter(\.reachable) }

  private(set) var fileError: String?

  struct Notice: Identifiable {
    let id = UUID()
    var title: String
    var message: String
    var url: URL?
    var urlTitle = "Open"
  }

  var notice: Notice?

  var hubVersion: String? { machine(SmithClient.localMachine)?.shownVersion }

  var behind: [MachineInfo] { machines.filter { $0.canUpdate(hub: hubVersion) && !$0.updating } }

  func act(_ id: String, _ action: String, _ body: [String: JSONValue] = [:]) async throws {
    let id = id.addingPercentEncoding(withAllowedCharacters: .urlPathAllowed) ?? id
    let snapshot: MachinesSnapshot = try await hub.post("/api/machines/\(id)/\(action)", body, as: MachinesSnapshot.self)
    apply(snapshot.machines, fileError: snapshot.fileError)
  }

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
    reportEndedUpdates()
    let skipped = plan.filter { $0.action == "skip" }
    if !skipped.isEmpty {
      notice = Notice(
        title: "Not Updated",
        message: skipped.map { "\($0.label ?? $0.id): \($0.reason ?? "skipped")" }.joined(separator: "\n"))
    }
  }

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

  var showRequest: UIShow?
  @ObservationIgnored private var followedShows = Set<String>()

  private var listed: [(machine: MachineInfo, store: AgentsStore)] {
    machines.filter { $0.isLocal || $0.enabled }.map { ($0, store($0.id)) }
  }

  func lists(older: Int) -> AgentLists {
    AgentLists(
      listed.map { .init(machine: $0.machine.id, tree: $0.store.tree, pinnedKeys: $0.store.pinnedKeys) },
      older: older, pinOrder: local.sidebar.pinOrder)
  }

  func rowRef(_ ref: AgentRef) -> AgentRef {
    let store = store(ref.machine)
    guard let agent = store.agent(path: ref.path) else { return ref }
    let key = store.tree.rowKey(agent.pinKey, pinned: Set(store.pinnedKeys))
    return store.tree.byKey[key].map { AgentRef(ref.machine, $0.path) } ?? ref
  }

  func machineName(_ id: String) -> String? {
    id == SmithClient.localMachine ? nil : machine(id)?.name
  }

  func movePin(_ row: AgentRow, to gap: Int, in pinned: [AgentRow]) {
    let drop = PinOrder.drop(row, at: gap, in: pinned, order: local.sidebar.pinOrder)
    if machine(row.machine)?.reachable == true { store(row.machine).movePin(row.agent.pinKey, before: drop.before) }
    local.setPinOrder(drop.order)
  }

  private func forgetPinPlace(_ machine: String, _ agent: AgentSummary) {
    let id = PinOrder.id(machine, agent.pinKey)
    guard local.sidebar.pinOrder.contains(id) else { return }
    local.setPinOrder(local.sidebar.pinOrder.filter { $0 != id })
  }

  func inbox(shown: AgentRef?) -> [InboxItem] {
    listed.filter(\.machine.reachable).flatMap { machine, store in
      store.tree.entries.compactMap { InboxItem(machine: machine.id, agent: $0.agent) }
    }.filter { $0.id != shown }.sorted(by: InboxItem.precedes)
  }

  var needingAttention: [MachineInfo] {
    machines.filter { !$0.isLocal && $0.needsAttention(hasPins: !store($0.id).pinnedKeys.isEmpty) }
  }

  var firstError: String? { listed.filter(\.machine.reachable).compactMap(\.store.error).first }

  var lastUsedProject: ProjectRef? {
    listed.filter(\.machine.reachable).flatMap { machine, store in
      let used = store.lastUse
      return store.projects.map { (ref: ProjectRef(machine.id, $0), time: used[$0] ?? 0) }
    }.max { $0.time < $1.time }?.ref
  }

  func start() {
    local.start()
    guard streamTask == nil else { return }
    let hub = hub
    streamTask = Task { [weak self] in
      do {
        let snapshot: MachinesSnapshot = try await hub.get("/api/machines")
        self?.apply(snapshot.machines, fileError: snapshot.fileError)
      } catch let error as APIError where error.status == 404 {
        self?.supported = false
        return
      } catch {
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
    let summaries = Dictionary(list.map { ($0.id, $0.summary) }, uniquingKeysWith: { first, _ in first })
    let list = list.map { machine in
      var machine = machine
      machine.summary?.projects = nil
      machine.summary?.agents = nil
      return machine
    }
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
      if let summary = summaries[machine.id] ?? nil { store.showSnapshot(summary) }
      if machine.reachable { store.start() } else { store.stop() }
    }
    let ids = Set(next.map(\.id))
    for (id, store) in stores where !ids.contains(id) {
      store.stop()
      stores[id] = nil
    }
  }

  private func wire(_ store: AgentsStore) {
    let machine = store.machine
    store.onQuestion = { [weak self] agent in
      self?.onNotice?(AgentRef(machine, agent.path), .question(agent))
    }
    store.onDone = { [weak self] done in
      guard let path = done.agentPath ?? done.agentId.map({ "smith:" + $0 }) else { return }
      self?.onNotice?(AgentRef(machine, path), .done(done))
    }
    store.onUnpin = { [weak self] agent in self?.forgetPinPlace(machine, agent) }
  }
}
