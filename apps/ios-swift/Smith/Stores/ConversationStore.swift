import Foundation
import Observation

@MainActor
@Observable
final class ConversationStore {
  private(set) var state = ConversationState()
  private(set) var connected = false
  var error: String?
  private(set) var panel: AgentPanelState?
  var browserRequest: BrowserRequest?
  private(set) var loadingOlder = false
  private(set) var providerUsage: [ProviderUsageWindow] = []
  @ObservationIgnored private var usageTask: Task<Void, Never>?
  private(set) var composerFill: ComposerFill? {
    didSet {
      guard let fill = composerFill else { return }
      if let text = fill.text { composerDraft.restore(text) }
      if !fill.images.isEmpty { composerDraft.images = fill.images }
    }
  }
  let composerDraft: ComposerDraft
  private(set) var composerSkills: [ComposerSkill] = []
  var slashAction: SlashAction?
  var hideToolBlocks = false
  var linearReferences: LinearReferences?

  func addSourceComment(_ comment: SourceComment) {
    composerDraft.addSourceComment(comment)
  }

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
  private(set) var chatAnswers: [String: String] = [:]
  var questionDrafts: [String: QuestionDraft] = [:]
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
  private(set) var startedAgentPath: String?
  private(set) var chosenModel: ModelOption?
  private(set) var chosenThinking: String?

  init(client: SmithClient, context: String, agentPath: String) {
    let api = AgentAPI(client: client, context: context, agentPath: agentPath)
    self.api = api
    composerDraft = ComposerDraft.open(api)
  }

  var client: SmithClient { api.client }

  func refreshProviderUsage() {
    #if DEBUG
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
          streamLog.debug("missing \(self.api.agentPath, privacy: .public)")
          self.missing = true
          self.stop()
        case .event(.stateSync(let sync)):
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
          self.previewChange += 1
        case .event: break
        }
      }
    }
  }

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

  func restart() {
    stop()
    start()
  }

  static let pageSize = 50

  var searchMatch: ConversationMatch?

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

  private(set) var loadingForward = false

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

  private func historyDelay() async {
    #if DEBUG
      let delay = UserDefaults.standard.double(forKey: "historyDelay")
      if delay > 0 { try? await Task.sleep(for: .seconds(delay)) }
    #endif
  }

  var gitChange = 0
  private(set) var githubChange = 0
  private(set) var githubWakeChange = 0

  var agentOpenedFile: OpenedFile?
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

  var previewChange = 0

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

  var revealJob: String?

  static var pendingReveal: (agentPath: String, jobId: String)?

  private(set) var resourceJobs: [String: ResourceJob] = [:]
  @ObservationIgnored private var resourcesLoadedAt: Date?

  nonisolated struct ResourceJob: Decodable, Sendable, Equatable {
    var id: String
    var name: String?
    var agentId: String?
  }

  var waits: [RunningTerminalWait] { RunningTerminalWait.find(in: state.shown) }

  func job(_ id: String) -> (name: String, agentId: String?)? {
    if let job = panel?.jobs.first(where: { $0.id == id }) { return (job.name, nil) }
    guard let job = resourceJobs[id], let name = job.name else { return nil }
    let own = job.agentId.map { $0 == state.agentId || "smith:\($0)" == api.agentPath } ?? true
    return (name, own ? nil : job.agentId)
  }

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

  func changeTodo(_ change: TodoChange) async throws {
    panelTask?.cancel()
    let before = panel?.todo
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

  var lastSendAt: Date?
  private(set) var missing = false

  struct Outgoing {
    var requestId: String
    var optimistic: Bool
  }

  func beginSend(_ text: String, images: [PromptImage], behavior: AgentAPI.StreamingBehavior?) -> Outgoing {
    guard !editingMessage else { return Outgoing(requestId: "", optimistic: false) }
    lastSendAt = .now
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

  func edit(_ item: UserItem, replacingDraft: Bool = false) {
    guard !api.isDraft, state.loaded, !state.streaming, !state.compacting,
      let entry = item.forkEntryId, state.agentId != nil else { return }
    guard !composerDraft.sending, composerDraft.importing == 0, state.optimistic.isEmpty,
      state.pending.isEmpty, state.optimisticPending.isEmpty, !changingQueue else {
      error = "Finish sending or clear the queue before editing a message."
      return
    }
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
      if streamTask != nil { restart() }
    }
    while let entry = edits.first?.entry {
      do {
        let result: AgentAPI.EditResult
        do { result = try await api.editFrom(entryId: entry) }
        catch {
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
      let keys = [model.choiceKey] + recentModelKeys.filter { $0 != model.choiceKey }
      AppDefaults.for(api.client).set(Array(keys.prefix(6)), forKey: recentModelsKey)
      state.model = model
      if api.isDraft {
        chosenModel = model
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

  var queue: [QueueRow] { Queue.rows(state.pending + state.optimisticPending) }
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

  var openQuestion: Question? {
    guard let question = state.openQuestion, chatAnswers[question.id] == nil else { return nil }
    return question
  }

  func answerable(_ rows: [QueueRow]) -> [QueueRow] {
    guard !editingMessage, !changingQueue, state.archived != true, openQuestion != nil else { return [] }
    return rows.filter { $0.notice == nil && !$0.pendingId.hasPrefix("optimistic:") }
  }

  func answerWithPending(id: String) async {
    guard !changingQueue, let question = openQuestion, let row = serverQueue.first(where: { $0.id == id }) else {
      return
    }
    changingQueue = true
    defer { changingQueue = false }
    let before = state.pending
    chatAnswers[question.id] = row.text
    state.pending.removeAll { $0.pendingId == row.pendingId }
    do {
      try await api.answerWithPending(row.pendingId, questionId: question.id)
    } catch {
      chatAnswers[question.id] = nil
      state.pending = before
      self.error = error.localizedDescription
    }
  }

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

  func moveQueueItems(from source: IndexSet, to destination: Int) async {
    await rewriteQueue { Queue.moveItems($0, from: source, to: destination) }
  }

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
