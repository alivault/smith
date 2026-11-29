import Foundation
import Observation

/// One agent's conversation, live. The stream of the conversation's own
/// viewer context, pinned to the agent (`/events?agent=`), starts with a
/// `state_sync` with all items; `ConversationState` applies the rest.
@MainActor
@Observable
final class ConversationStore {
  private(set) var state = ConversationState()
  private(set) var connected = false
  var error: String?

  let api: AgentAPI
  @ObservationIgnored private var streamTask: Task<Void, Never>?

  init(client: SmithClient, context: String, agentPath: String) {
    api = AgentAPI(client: client, context: context, agentPath: agentPath)
  }

  var client: SmithClient { api.client }

  func start() {
    guard streamTask == nil else { return }
    let url = api.client.eventsURL(context: api.context, agent: api.agentPath)
    streamTask = Task { [weak self] in
      for await message in EventStream.open(url: url, resume: false) {
        guard let self else { return }
        switch message {
        case .open: self.connected = true
        case .closed: self.connected = false
        case .connecting: break
        case .event(.stateSync(let sync)):
          if self.state.apply(sync) == .resync { self.restart() }
        case .event(.delta(let delta)):
          if self.state.apply(delta) == .resync { self.restart() }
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

  /// Connect again for all items.
  func restart() {
    stop()
    start()
  }

  // MARK: - Actions

  func send(_ text: String, images: [PromptImage], behavior: AgentAPI.StreamingBehavior?) async throws {
    try await api.prompt(text, images: images, behavior: state.streaming ? (behavior ?? .followUp) : nil)
  }

  func abort() async {
    do { try await api.abort() } catch { self.error = error.localizedDescription }
  }

  func setModel(_ model: ModelOption) async {
    do {
      try await api.setModel(model)
      state.model = model
    } catch { self.error = error.localizedDescription }
  }

  func setThinking(_ level: String) async {
    do {
      try await api.setThinking(level)
      state.thinkingLevel = level
    } catch { self.error = error.localizedDescription }
  }

  // MARK: - Queue

  /// The queue in delivery order.
  var queue: [QueueRow] { Queue.rows(state.pending) }

  func resumeQueue() async {
    do { try await api.startQueue() } catch { self.error = error.localizedDescription }
  }

  func removePending(id: String) async {
    guard let row = queue.first(where: { $0.id == id }) else { return }
    let before = state.pending
    state.pending.removeAll { $0.pendingId.map(Queue.identity) == id }
    do {
      try await api.removePending(row.pendingId)
    } catch {
      state.pending = before
      self.error = error.localizedDescription
    }
  }

  /// Remove every queued prompt (a paused queue's Clear).
  func clearQueue() async {
    let rows = queue
    guard !rows.isEmpty else { return }
    let before = state.pending
    state.pending = []
    do {
      try await api.reorderQueue([], removed: rows.map(\.pendingId), resume: false)
    } catch {
      state.pending = before
      self.error = error.localizedDescription
    }
  }

  func setLane(id: String, lane: QueueLane) async {
    await rewriteQueue { Queue.setLane($0, id: id, lane: lane) }
  }

  func editPending(id: String, text: String) async {
    await rewriteQueue(edited: [id]) { Queue.edit($0, id: id, text: text) }
  }

  /// A drag in the queue drawer (offsets of `Queue.items`).
  func moveQueueItems(from source: IndexSet, to destination: Int) async {
    await rewriteQueue { Queue.moveItems($0, from: source, to: destination) }
  }

  /// Change the queue as the web does: hold it, write it again, and resume
  /// it when it was not paused. The rows change here at once; the server's
  /// next state confirms them.
  private func rewriteQueue(edited: Set<String> = [], _ change: ([QueueRow]) -> [QueueRow]) async {
    let before = state.pending
    let rows = change(queue)
    guard rows != queue else { return }
    state.pending = rows.map {
      PendingUserMessage(pendingId: $0.pendingId, text: $0.text, images: $0.images, streamingBehavior: $0.lane.rawValue)
    }
    do {
      let wasPaused = try await api.holdQueue()
      // The server finds a held prompt by its number, also with the
      // `pending:` ID from before the hold.
      try await api.reorderQueue(Queue.reorderBody(rows, edited: edited), resume: !wasPaused)
    } catch {
      state.pending = before
      self.error = error.localizedDescription
    }
  }

  func answer(questionId: String, value: JSONValue) async throws {
    try await api.answer(questionId: questionId, value: value)
  }
}
