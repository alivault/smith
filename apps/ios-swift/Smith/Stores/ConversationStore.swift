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

  func removePending(_ message: PendingUserMessage) async {
    guard let id = message.pendingId else { return }
    do { try await api.removePending(id) } catch { self.error = error.localizedDescription }
  }

  func resumeQueue() async {
    do { try await api.startQueue() } catch { self.error = error.localizedDescription }
  }

  func answer(questionId: String, value: JSONValue) async throws {
    try await api.answer(questionId: questionId, value: value)
  }
}
