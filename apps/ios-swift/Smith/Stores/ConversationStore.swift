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
  /// The Agent panel state; nil until it loads.
  private(set) var panel: AgentPanelState?
  /// Show the agent's browser live (the Agent tab, a handoff, a tool row).
  var browserRequest: BrowserRequest?
  /// True while an older page loads.
  private(set) var loadingOlder = false
  /// The 5h and weekly usage of the model's provider (empty when the
  /// provider has none).
  private(set) var providerUsage: [ProviderUsageWindow] = []
  @ObservationIgnored private var usageTask: Task<Void, Never>?
  /// Text and images for the composer, from an edit of a message; the
  /// composer takes them (and focuses) when `id` changes.
  private(set) var composerFill: ComposerFill? {
    didSet {
      guard let fill = composerFill else { return }
      if let text = fill.text { composerDraft.restore(text) }
      if !fill.images.isEmpty { composerDraft.images = fill.images }
    }
  }
  let composerDraft: ComposerDraft
  private(set) var composerSkills: [ComposerSkill] = []
  /// The host presents the native action or sheet and clears this request.
  var slashAction: SlashAction?
  var hideToolBlocks = false
  var linearReferences: LinearReferences?

  func addSourceComment(_ comment: SourceComment) {
    composerDraft.addSourceComment(comment)
  }

  /// A server-side hide also suppresses thinking when the local switch is off.
  func showThinking() async {
    do {
      try await client.post("/api/settings/hide-thinking", ["hide": .bool(false)],
        query: [("context", api.context), (api.isDraft ? "agentKey" : "agent", api.agentPath)])
      state.hideThinkingBlock = false
    } catch { self.error = error.localizedDescription }
  }

  func applyEditor(_ seed: AgentEditorSeed) {
    let images = seed.images.compactMap { image in
      Data(base64Encoded: image.data).map { PromptImage(mimeType: image.mimeType, data: $0) }
    }
    composerDraft.images = images
    composerFill = ComposerFill(text: seed.text, images: images)
  }

  /// Keep existing text, skill and attachments when adding a GitHub reference.
  func insertPrompt(_ text: String) {
    composerDraft.append(path: text)
    composerFill = ComposerFill()
  }

  struct ComposerFill: Equatable {
    let id = UUID()
    var text: String?
    var images: [PromptImage] = []
  }
  @ObservationIgnored private var panelTask: Task<Void, Never>?

  private(set) var api: AgentAPI
  var extensionRequests: [ExtensionRequest] = []
  var extensionNotice: ExtensionRequest?
  var childQuestions: [String: ToolBlock] = [:]
  var childQuestionErrors: [String: String] = [:]
  private(set) var questionTasks: [String: Task<Void, Never>] = [:]

  func childAPI(_ child: Subagent) -> AgentAPI {
    AgentAPI(client: client, context: api.context, agentPath: child.path)
  }

  func refreshQuestion(_ child: Subagent) {
    let target = childAPI(child)
    questionTasks[child.id]?.cancel()
    childQuestionErrors[child.id] = nil
    questionTasks[child.id] = Task { [weak self] in
      do {
        let block = try await target.waitingQuestion()
        guard !Task.isCancelled else { return }
        self?.childQuestions[child.id] = block
      } catch {
        guard !Task.isCancelled else { return }
        self?.childQuestionErrors[child.id] = error.localizedDescription
      }
      self?.questionTasks[child.id] = nil
    }
  }

  private func updateQuestions(_ children: [Subagent]) {
    let waiting = children.filter(\.needsInput)
    let ids = Set(waiting.map(\.id))
    for (id, task) in questionTasks where !ids.contains(id) {
      task.cancel()
      questionTasks[id] = nil
    }
    childQuestions = childQuestions.filter { ids.contains($0.key) }
    childQuestionErrors = childQuestionErrors.filter { ids.contains($0.key) }
    for child in waiting where questionTasks[child.id] == nil {
      refreshQuestion(child)
    }
  }
  @ObservationIgnored private var streamTask: Task<Void, Never>?
  /// A draft (the New Agent composer): the agent its first prompt started.
  private(set) var startedAgentPath: String?
  /// A draft: the model and the effort chosen in it (they go to the next
  /// draft when the folder changes).
  private(set) var chosenModel: ModelOption?
  private(set) var chosenThinking: String?

  init(client: SmithClient, context: String, agentPath: String) {
    let api = AgentAPI(client: client, context: context, agentPath: agentPath)
    self.api = api
    composerDraft = ComposerDraft.open(api)
  }

  var client: SmithClient { api.client }

  /// Get the provider usage again, as the web does when its usage menu
  /// opens and when a turn ends (each request changes it).
  func refreshProviderUsage() {
    #if DEBUG
      // Checks of the usage gauges: `-fakeUsage YES` shows a 5h and a
      // weekly window.
      if UserDefaults.standard.bool(forKey: "fakeUsage") {
        providerUsage = [
          ProviderUsageWindow(label: "5h", usedPercent: 19, resetsIn: "2h 10m", elapsedPercent: 55),
          ProviderUsageWindow(label: "Week", usedPercent: 32, resetsIn: "3d", elapsedPercent: 40),
        ]
        return
      }
    #endif
    guard let provider = state.model?.provider, !provider.isEmpty else {
      providerUsage = []
      return
    }
    usageTask?.cancel()
    usageTask = Task { [api] in
      let response: ProviderUsageResponse? = try? await api.client.get(
        "/api/provider-usage", [("context", api.context), ("agent", api.agentPath), ("provider", provider)])
      guard !Task.isCancelled, let response else { return }
      let windows = response.windows ?? []
      if windows != self.providerUsage { self.providerUsage = windows }
    }
  }

  func start() {
    guard streamTask == nil else { return }
    let url = api.client.eventsURL(context: api.context, agent: api.agentPath)
    streamTask = Task { [weak self] in
      for await message in EventStream.open(url: url, resume: false) {
        guard let self, !Task.isCancelled else { return }
        #if DEBUG
          let wasStreaming = self.state.streaming
          defer { if wasStreaming && !self.state.streaming { Perf.report(self.api.agentPath) } }
        #endif
        switch message {
        case .open:
          self.connected = true
          if !self.api.isDraft { self.refreshPanel() }
        case .event(.stateSync(let sync)) where self.editingMessage:
          // A move can reach the stream before its HTTP answer. Do not
          // apply old patches to a cut window or undo a later cut.
          if let previous = self.state.agentId, sync.replaces == previous {
            self.earlyReplacement = sync
          }
        case .event(.delta) where self.editingMessage: break
        case .event(.stateSync(let sync)) where self.api.isDraft:
          self.state.applyDraft(sync)
          if let skills = sync.availableSkills { self.composerSkills = skills }
        case .closed: self.connected = false
        case .connecting: break
        case .event(.stateSync(let sync)) where sync.draft == true:
          // The server does not know this agent (deleted, or a path of
          // another server): it sends its viewer's draft instead. Say so,
          // and do not wait for ever.
          streamLog.debug("missing \(self.api.agentPath, privacy: .public)")
          self.missing = true
          self.stop()
        case .event(.stateSync(let sync)):
          // When HTTP arrived first, a late replacement sync may carry
          // old editor content. The user's field already owns this move.
          let confirmedEdit = sync.replaces != nil && sync.agentId == self.state.agentId
          if let id = sync.agentId, id != self.state.agentId, self.state.loaded {
            guard sync.replaces == self.state.agentId, sync.items != nil else { continue }
            self.followReplacement(id)
            self.restart()
          }
          self.missing = false
          let wasLoaded = self.state.loaded
          if self.state.apply(sync) == .resync { self.restart() }
          if !wasLoaded {
            streamLog.debug("state_sync \(self.api.agentPath, privacy: .public) items=\(self.state.items.count)")
          }
          if let skills = sync.availableSkills { self.composerSkills = skills }
          if !confirmedEdit, let ui = sync.uiState, ui.editorText != nil || ui.editorImages?.isEmpty == false {
            let decoded = (ui.editorImages ?? []).compactMap { image in
              Data(base64Encoded: image.data).map { PromptImage(mimeType: image.mimeType, data: $0) }
            }
            self.composerFill = ComposerFill(text: ui.editorText, images: decoded)
          }
        case .event(.delta(let delta)):
          #if DEBUG
            Perf.delta()
          #endif
          #if DEBUG
            let outcome = Perf.time("apply") { self.state.apply(delta) }
          #else
            let outcome = self.state.apply(delta)
          #endif
          if outcome == .resync { self.restart() }
        case .event(.githubChanged(let change)):
          if let wake = change.wake {
            if wake == self.state.agentId { self.githubWakeChange += 1 }
          } else if let cwd = self.state.cwd, change.includes(cwd) {
            self.githubChange += 1
          }
        case .event(.gitChanged(let cwd, let root)):
          // This agent's folder, or its repository.
          if let mine = self.state.cwd, mine == cwd || root.map({ mine == $0 || mine.hasPrefix($0 + "/") }) == true {
            self.gitChange += 1
          }
        case .event(.extensionUI(let request)):
          if request.type == "extension_ui_dismiss" {
            self.extensionRequests.removeAll { $0.id == request.id }
          } else if request.method == "notify" {
            self.extensionNotice = request
          } else if request.supported && !self.extensionRequests.contains(where: { $0.id == request.id }) {
            self.extensionRequests.append(request)
          }
        case .event(.agentExtensions(let agentId)):
          if let child = self.panel?.subagents.first(where: { $0.id == agentId && $0.needsInput }) {
            self.refreshQuestion(child)
          }
          if agentId == nil || agentId == "*" || agentId == self.state.agentId
            || "smith:\(agentId ?? "")" == self.api.agentPath
          {
            self.refreshPanel()
          }
        case .event(.openFile(let event)):
          self.agentOpened(event)
        case .event(.other("preview_available")):
          // A job or the agent's browser announced a dev server.
          self.previewChange += 1
        case .event: break
        }
      }
    }
  }

  /// The view's state let the store go: end its stream and requests.
  isolated deinit {
    streamLog.debug("store gone \(self.api.agentPath, privacy: .public)")
    streamTask?.cancel()
    panelTask?.cancel()
    usageTask?.cancel()
  }

  func stop() {
    questionTasks.values.forEach { $0.cancel() }
    questionTasks.removeAll()
    if streamTask != nil { streamLog.debug("stop \(self.api.agentPath, privacy: .public)") }
    panelTask?.cancel()
    streamTask?.cancel()
    streamTask = nil
    connected = false
  }

  /// Connect again for all items.
  func restart() {
    stop()
    start()
  }

  // MARK: - History

  /// The size of an older page, as on the web.
  static let pageSize = 50

  var searchMatch: ConversationMatch?

  /// Fetch at most one page, even for a result far from both loaded windows.
  /// The history API uses itemKey, not the list's renderKey.
  func revealMatch(_ match: ConversationMatch) async throws {
    let path = api.agentPath
    let target = match.hit.index
    let stale = APIError(status: 0, message: "The conversation changed. Search again.")
    func contains(_ items: [ConversationItem], from start: Int) -> Bool {
      let i = target - start
      guard items.indices.contains(i) else { return false }
      switch items[i] {
      case .user(let user): return user.itemKey == match.hit.id
      case .assistant(let assistant): return assistant.itemKey == match.hit.id
      case .other: return false
      }
    }
    func loaded() -> Bool {
      contains(state.head, from: state.headOffset) || contains(state.tail, from: state.firstLoadedIndex)
    }
    guard !editingMessage, state.loaded, target >= 0 else { throw stale }
    if !loaded(), target < state.firstLoadedIndex {
      let start = max(0, target - Self.pageSize / 2)
      let page = try await api.history(after: start, limit: Self.pageSize)
      try Task.checkCancellation()
      guard !editingMessage, path == api.agentPath, contains(page.items, from: page.offset) else { throw stale }
      if !loaded() { state.setHead(offset: page.offset, items: page.items) }
    }
    try Task.checkCancellation()
    guard loaded() else { throw stale }
    searchMatch = match
  }

  /// Load the page before the tail (into the gap, when there is a head).
  /// `willInsert` runs just before the page goes in.
  func loadOlder(beforeHead: Bool = false) async {
    let before = beforeHead ? state.headOffset : state.firstLoadedIndex
    let available = beforeHead ? before : state.olderToLoad
    guard !editingMessage, !loadingOlder, state.loaded, available > 0 else { return }
    let path = api.agentPath
    loadingOlder = true
    defer { loadingOlder = false }
    await historyDelay()
    do {
      let page = try await api.history(before: before, limit: min(Self.pageSize, available))
      guard !editingMessage, api.agentPath == path else { return }
      if beforeHead {
        state.prependHead(offset: page.offset, items: page.items)
      } else if state.firstLoadedIndex == before {
        _ = state.prepend(offset: page.offset, items: page.items)
      }
    } catch {
      self.error = "Could not load earlier messages: \(error.localizedDescription)"
    }
  }

  /// True while a forward page of the head loads.
  private(set) var loadingForward = false

  /// Load the first page of the conversation (the head), for Jump to First
  /// Message. True when the first item is there.
  func loadFirst() async -> Bool {
    guard state.loaded, !editingMessage else { return false }
    let path = api.agentPath
    if state.atStart { return true }
    await historyDelay()
    do {
      let page = try await api.history(after: 0, limit: min(Self.pageSize, state.firstLoadedIndex))
      guard !editingMessage, api.agentPath == path else { return false }
      state.setHead(offset: page.offset, items: page.items)
    } catch {
      self.error = "Could not load the first messages: \(error.localizedDescription)"
    }
    return state.atStart
  }

  /// Load the page after the head, into the gap.
  func loadForward() async {
    guard !editingMessage, !loadingForward, state.hasGap else { return }
    let path = api.agentPath
    loadingForward = true
    defer { loadingForward = false }
    let after = state.headEnd
    await historyDelay()
    do {
      let page = try await api.history(after: after, limit: min(Self.pageSize, state.firstLoadedIndex - after))
      guard !editingMessage, api.agentPath == path else { return }
      _ = state.appendHead(offset: page.offset, items: page.items)
    } catch {
      self.error = "Could not load more messages: \(error.localizedDescription)"
    }
  }

  /// For checks: `-historyDelay 1.5` holds each page back, so a test can
  /// see the rows before and after it goes in.
  private func historyDelay() async {
    #if DEBUG
      let delay = UserDefaults.standard.double(forKey: "historyDelay")
      if delay > 0 { try? await Task.sleep(for: .seconds(delay)) }
    #endif
  }

  /// Counts the `git_changed` events of this agent's folder (the Changes
  /// tab loads again on each).
  var gitChange = 0
  private(set) var githubChange = 0
  private(set) var githubWakeChange = 0

  /// A file that the agent opened (`open_file`): the conversation shows a
  /// banner with Open; it does not switch tabs by itself.
  var agentOpenedFile: OpenedFile?
  /// A file to show in the Files tab now (the banner's or a tool card's
  /// Open). The conversation takes it and sets it back to nil.
  var fileToShow: FileTarget?
  @ObservationIgnored private var openedCalls = Set<String>()

  struct OpenedFile: Equatable {
    var target: FileTarget
    var note: String?
  }

  private func agentOpened(_ event: OpenFileEvent) {
    if let agent = event.agentId, agent != state.agentId, "smith:\(agent)" != api.agentPath { return }
    if let call = event.callId, !openedCalls.insert(call).inserted { return }
    let path = FilePaths.target(path: event.path, eventCwd: event.cwd, agentCwd: state.cwd)
    agentOpenedFile = OpenedFile(target: FileTarget(path: path, line: event.line, endLine: event.endLine), note: event.note)
  }

  /// Counts the `preview_available` events of this agent (the Agent tab's
  /// dev servers load again on each).
  var previewChange = 0

  // MARK: - Agent panel

  /// Read the Agent panel state again (coalesced: one request at a time).
  func refreshPanel() {
    panelTask?.cancel()
    panelTask = Task { [weak self] in
      try? await Task.sleep(for: .milliseconds(150))
      guard let self, !Task.isCancelled else { return }
      if let state = try? await self.api.extensions(), !Task.isCancelled {
        self.panel = state
        self.updateQuestions(state.subagents)
      }
    }
  }

  // MARK: - Terminal jobs

  /// A job to show in the Agent tab: a tap on its name in a terminal call.
  /// The Agent tab scrolls to it, marks it, and clears this.
  var revealJob: String?

  /// A job of another agent to reveal when that agent's conversation
  /// opens (`agentPath`, `jobId`).
  static var pendingReveal: (agentPath: String, jobId: String)?

  /// The machine's running jobs (`/api/resources`), for the names of older
  /// terminal calls that have none in their details.
  private(set) var resourceJobs: [String: ResourceJob] = [:]
  @ObservationIgnored private var resourcesLoadedAt: Date?

  nonisolated struct ResourceJob: Decodable, Sendable, Equatable {
    var id: String
    var name: String?
    var agentId: String?
  }

  /// The running waits of the terminal tool in the newest turn.
  var waits: [RunningTerminalWait] { RunningTerminalWait.find(in: state.shown) }

  /// A job's name and, for another agent's job, its agent: the agent's own
  /// jobs first, then the machine's running jobs.
  func job(_ id: String) -> (name: String, agentId: String?)? {
    if let job = panel?.jobs.first(where: { $0.id == id }) { return (job.name, nil) }
    guard let job = resourceJobs[id], let name = job.name else { return nil }
    let own = job.agentId.map { $0 == state.agentId || "smith:\($0)" == api.agentPath } ?? true
    return (name, own ? nil : job.agentId)
  }

  /// Load what `job(_:)` reads, when a call has no name: the Agent panel
  /// state, and the machine's running jobs (at most once a minute).
  func loadJobNames() {
    if panel == nil { refreshPanel() }
    if let loaded = resourcesLoadedAt, Date.now.timeIntervalSince(loaded) < 60 { return }
    resourcesLoadedAt = .now
    Task { [api] in
      struct Resources: Decodable { var jobs: [ResourceJob]? }
      guard let resources: Resources = try? await api.client.get("/api/resources", [("context", api.context)])
      else { return }
      var jobs: [String: ResourceJob] = [:]
      for job in resources.jobs ?? [] { jobs[job.id] = job }
      if jobs != self.resourceJobs { self.resourceJobs = jobs }
    }
  }

  func stopJob(_ id: String) async {
    do {
      try await api.stopJob(id)
      refreshPanel()
    } catch { self.error = error.localizedDescription }
  }

  /// Change the plan: shown at once, then the server's list. A failure
  /// puts the list back, loads it again, and throws.
  func changeTodo(_ change: TodoChange) async throws {
    panelTask?.cancel()
    let before = panel?.todo
    // Read, then write: `panel?.todo = f(panel)` is two accesses at once.
    if var shown = panel {
      shown.todo = change.applied(to: shown.todo)
      panel = shown
    }
    do {
      let items = try await api.todo(change)
      if var shown = panel {
        shown.todo = items
        panel = shown
      }
    } catch {
      if let before, var shown = panel {
        shown.todo = before
        panel = shown
      }
      refreshPanel()
      throw error
    }
  }

  func cancelTimer(_ id: String) async {
    do {
      try await api.cancelTimer(id)
      refreshPanel()
    } catch { self.error = error.localizedDescription }
  }

  // MARK: - Actions

  /// When this app last sent a message (the view puts it at the top).
  var lastSendAt: Date?
  /// The server does not have this agent.
  private(set) var missing = false

  /// A message you send: its request ID, and whether it shows at once.
  struct Outgoing {
    var requestId: String
    var optimistic: Bool
  }

  /// The first step of Send, in the same frame as the tap: the request ID,
  /// and the message as an optimistic row: in the conversation, or in the
  /// queue while a reply streams. Not for an answer to a question, and not
  /// for a new agent's first message (the New Agent sheet closes after the
  /// POST).
  func beginSend(_ text: String, images: [PromptImage], behavior: AgentAPI.StreamingBehavior?) -> Outgoing {
    guard !editingMessage else { return Outgoing(requestId: "", optimistic: false) }
    lastSendAt = .now
    // A Send that failed (a timeout: the server may have the prompt) puts
    // the text back; a second Send of it keeps the request ID, so the
    // server runs it once (it deduplicates `clientRequestId`).
    let requestId =
      unconfirmedSend.flatMap { $0.text == text && $0.images == images.map(\.data) ? $0.requestId : nil }
      ?? UUID().uuidString.lowercased()
    unconfirmedSend = UnconfirmedSend(text: text, images: images.map(\.data), requestId: requestId)
    let optimistic = !api.isDraft && !state.waitsForAnswer
    if optimistic && state.streaming {
      state.addOptimisticPending(
        id: requestId, text: text,
        images: images.map { PendingImage(mimeType: $0.mimeType, data: $0.data.base64EncodedString()) },
        lane: behavior == .steer ? .steer : .followUp)
    } else if optimistic {
      state.addOptimistic(
        id: requestId, text: text,
        images: images.map {
          ConversationImage(mimeType: $0.mimeType, url: "data:\($0.mimeType);base64,\($0.data.base64EncodedString())")
        })
    }
    return Outgoing(requestId: requestId, optimistic: optimistic)
  }

  func send(
    _ text: String, images: [PromptImage], behavior: AgentAPI.StreamingBehavior?, outgoing: Outgoing? = nil
  ) async throws {
    let outgoing = outgoing ?? beginSend(text, images: images, behavior: behavior)
    guard !editingMessage, !outgoing.requestId.isEmpty else {
      throw APIError(status: 0, message: "Wait for the message edit to finish.")
    }
    do {
      let agent = try await api.prompt(
        text, images: images, behavior: state.streaming ? (behavior ?? .followUp) : nil,
        thinkingLevel: api.isDraft ? state.thinkingLevel : nil, requestId: outgoing.requestId)
      unconfirmedSend = nil
      if api.isDraft { startedAgentPath = agent ?? "" }
      // The server has it. A queued message that the server took at once
      // (the reply ended meanwhile) never shows in its queue, and a retry
      // of a message that the server had already shown finds no new item:
      // their optimistic rows go after a while.
      if outgoing.optimistic {
        let id = outgoing.requestId
        Task { [weak self] in
          try? await Task.sleep(for: .seconds(1.5))
          self?.state.optimisticPending.removeAll { $0.pendingId == "optimistic:\(id)" }
          try? await Task.sleep(for: .seconds(8))
          self?.state.removeOptimistic(id: id)
        }
      }
    } catch {
      // The text goes back into the composer; the row goes.
      if outgoing.optimistic { state.removeOptimistic(id: outgoing.requestId) }
      throw error
    }
  }

  private struct UnconfirmedSend {
    var text: String
    var images: [Data]
    var requestId: String
  }
  @ObservationIgnored private var unconfirmedSend: UnconfirmedSend?

  // MARK: - Edit user messages

  private struct Edit {
    let entry: String
    var before: ConversationState
    let draft: String
    let comments: [SourceComment]
    var attachments: [PromptImage]
    let selection: NSRange
    let filled: String
    var previews: [Int: ConversationImage]
  }

  /// A pop and reopen while a request runs must not expose the same
  /// composer in a second, sendable store pinned to the old agent.
  private static var moving: [ConversationStore] = []
  static func open(client: SmithClient, context: String, agentPath: String) -> ConversationStore {
    moving.first { $0.client == client && $0.api.agentPath == agentPath }
      ?? ConversationStore(client: client, context: context, agentPath: agentPath)
  }

  private var edits: [Edit] = []
  var pendingMessageEdit: UserItem?
  @ObservationIgnored private var earlyReplacement: StateSync?
  var editingMessage: Bool { !edits.isEmpty }
  var editPreviews: [Int: ConversationImage] { edits.last?.previews ?? [:] }

  func removeEditPreview(_ index: Int) {
    guard editingMessage else { return }
    edits[edits.count - 1].previews[index] = nil
  }

  /// The tap owns the cut and the field. Only the first tap starts a
  /// worker; subsequent moves must target the previous move's replacement.
  func edit(_ item: UserItem, replacingDraft: Bool = false) {
    guard !api.isDraft, state.loaded, !state.streaming, !state.compacting,
      let entry = item.forkEntryId, state.agentId != nil else { return }
    guard !composerDraft.sending, composerDraft.importing == 0, state.optimistic.isEmpty,
      state.pending.isEmpty, state.optimisticPending.isEmpty, !changingQueue else {
      error = "Finish sending or clear the queue before editing a message."
      return
    }
    // Ask before cutting history or moving the agent. On confirmation run
    // the same guards again: a send or a sync may have started meanwhile.
    if !replacingDraft && (!composerDraft.serialized.isEmpty || !composerDraft.images.isEmpty
      || !composerDraft.sourceComments.isEmpty || !editPreviews.isEmpty) {
      pendingMessageEdit = item
      return
    }
    let before = state
    guard let message = state.cut(before: entry) else { return }
    let comments = composerDraft.takeSourceComments()
    let draft = composerDraft.serialized
    let attachments = composerDraft.images
    let selection = composerDraft.selection
    composerDraft.images = []
    composerFill = ComposerFill(text: message.text)
    let previews = (message.images ?? []).enumerated().map { ($0.offset, $0.element) }
    edits.append(
      Edit(
        entry: entry, before: before, draft: draft, comments: comments, attachments: attachments, selection: selection,
        filled: composerDraft.serialized, previews: Dictionary(uniqueKeysWithValues: previews)))
    guard edits.count == 1 else { return }
    Self.moving.append(self)
    Task { await finishEdits() }
  }

  private func followReplacement(_ id: String) {
    api = AgentAPI(client: client, context: api.context, agentPath: "smith:\(id)")
    composerDraft.move(to: api)
    state.agentId = id
    unconfirmedSend = nil
    panelTask?.cancel()
    panel = nil
  }

  private func finishEdits() async {
    defer {
      Self.moving.removeAll { $0 === self }
      earlyReplacement = nil
      // A pinned stream's reconnect URL still names the original agent.
      // Request a fresh patch base, unless the conversation closed.
      if streamTask != nil { restart() }
    }
    while let entry = edits.first?.entry {
      do {
        let result: AgentAPI.EditResult
        do { result = try await api.editFrom(entryId: entry) }
        catch {
          // A lost HTTP answer after a confirmed move isn't a rollback.
          guard let id = earlyReplacement?.agentId else { throw error }
          result = .init(agentId: id)
        }
        guard let id = result.agentId ?? earlyReplacement?.agentId else {
          throw APIError(status: 0, message: "The server did not confirm the edited conversation.")
        }
        followReplacement(id)
        let images = result.editorImages ?? earlyReplacement?.uiState?.editorImages ?? []
        earlyReplacement = nil
        let move = edits.removeFirst()
        let decoded = move.previews.keys.sorted().compactMap { index -> PromptImage? in
          guard images.indices.contains(index), let data = Data(base64Encoded: images[index].data) else { return nil }
          return PromptImage(mimeType: images[index].mimeType, data: data)
        }
        if edits.isEmpty {
          composerDraft.images = decoded + composerDraft.images
          if decoded.count != move.previews.count {
            error = "Some images could not be restored. Attach them again before sending."
          }
        } else {
          // If the next move fails, return to this confirmed branch.
          edits[0].before.agentId = id
          edits[0].attachments = decoded + edits[0].attachments
        }
      } catch {
        let failed = edits[0]
        state = failed.before
        if composerDraft.serialized == edits.last?.filled && composerDraft.images.isEmpty {
          composerDraft.restore(failed.draft)
          composerDraft.images = failed.attachments
          composerDraft.restoreSourceComments(failed.comments)
          composerDraft.selection = failed.selection
        }
        edits.removeAll()
        self.error = error.localizedDescription
      }
    }
  }

  func abort() async {
    do { try await api.abort() } catch { self.error = error.localizedDescription }
  }

  private var recentModelsKey: String {
    "smith.recentModels.\(api.client.base.absoluteString)#\(api.client.machine)"
  }

  var recentModelKeys: [String] {
    AppDefaults.for(api.client).stringArray(forKey: recentModelsKey) ?? []
  }

  /// Refresh only the catalog. The user can still change model or effort while this runs.
  func refreshModels(force: Bool) async throws -> [String] {
    struct Catalog: Decodable {
      let availableModels: [ModelOption]
      let errors: [String]
    }
    let machine = client
    let catalog = try await machine.post("/api/models/refresh", ["force": .bool(force)], as: Catalog.self)
    try Task.checkCancellation()
    guard client == machine else { return [] }
    state.availableModels = catalog.availableModels
    return catalog.errors
  }

  func setModel(_ model: ModelOption) async {
    do {
      let result = try await api.setModel(model)
      // Leave room for the current choice plus five others.
      let keys = [model.choiceKey] + recentModelKeys.filter { $0 != model.choiceKey }
      AppDefaults.for(api.client).set(Array(keys.prefix(6)), forKey: recentModelsKey)
      state.model = model
      if api.isDraft {
        chosenModel = model
        // A draft gets no new state from the server: the answer has the
        // model's levels, and an effort that the model has not goes to
        // Medium (as the server does for an agent).
        let levels = result.levels ?? state.availableThinkingLevels
        state.availableThinkingLevels = levels
        if let level = state.thinkingLevel, !levels.isEmpty, !levels.contains(level) {
          await setThinking(levels.contains("medium") ? "medium" : levels.last ?? "off")
        }
      }
    } catch { self.error = error.localizedDescription }
  }

  func setThinking(_ level: String) async {
    do {
      try await api.setThinking(level)
      state.thinkingLevel = level
      if api.isDraft { chosenThinking = level }
    } catch { self.error = error.localizedDescription }
  }

  // MARK: - Queue

  /// The queue in delivery order.
  var queue: [QueueRow] { Queue.rows(state.pending + state.optimisticPending) }
  /// The rows the server has (queue changes go only with these).
  private var serverQueue: [QueueRow] { Queue.rows(state.pending) }

  private var changingQueue = false

  func resumeQueue() async {
    guard !editingMessage, !changingQueue else { return }
    changingQueue = true
    defer { changingQueue = false }
    do { try await api.startQueue() } catch { self.error = error.localizedDescription }
  }

  func removePending(id: String) async {
    guard !changingQueue, let row = serverQueue.first(where: { $0.id == id }) else { return }
    changingQueue = true
    defer { changingQueue = false }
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
    let rows = serverQueue
    guard !changingQueue, !rows.isEmpty else { return }
    changingQueue = true
    defer { changingQueue = false }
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
    let rows = change(serverQueue)
    guard !changingQueue, rows != serverQueue else { return }
    changingQueue = true
    defer { changingQueue = false }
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
