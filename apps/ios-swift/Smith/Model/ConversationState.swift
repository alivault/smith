import Foundation

/// The state of one agent's conversation, kept up to date from its event
/// stream. The stream starts with a `state_sync` with all items. Then
/// `conversation_delta` events stream the answer, and each `state_sync`
/// brings a patch (`itemsPatch`) against the items the app has. The server
/// keeps a copy of what each client holds
/// (`apps/smith/server/src/core/client-items.ts`), so the operations here must
/// do exactly what that copy does, or the next patch does not fit.
nonisolated struct ConversationState: Sendable, Equatable {
  var items: [ConversationItem] = [] { didSet { reconcileOptimistic() } }
  /// Messages of yours that show at once, before the server has them (as
  /// the web's optimistic user items). They come after the window, and go
  /// when the server's item comes (`reconcileOptimistic`).
  var optimistic: [OptimisticMessage] = []
  /// The server's item key of a message that was optimistic → the row key
  /// it had, so the row keeps its identity (no new row, no flicker).
  var adoptedKeys: [String: String] = [:]

  nonisolated struct OptimisticMessage: Sendable, Hashable {
    var item: UserItem
    /// The server's key of the last item when it was sent: its item comes
    /// after this one.
    var afterKey: String?
  }
  /// True after the first full `state_sync`.
  var loaded = false
  var agentId: String?
  var title: String?
  var firstMessage: String?
  var cwd: String?
  var project: String?
  var streaming = false
  var compacting = false
  /// When the running compaction started (epoch ms).
  var compactionStartedAt: Double?
  var archived = false
  var model: ModelOption?
  var thinkingLevel: String?
  var availableThinkingLevels: [String] = []
  var availableModels: [ModelOption] = []
  var hideThinkingBlock = false
  var pending: [PendingUserMessage] = [] { didSet { reconcileOptimisticPending() } }
  /// Messages of yours that go into the queue (you sent them while a reply
  /// streams), shown at once until the server's queue has them (as the
  /// web's optimistic pending messages). Their ID starts with
  /// `optimistic:`.
  var optimisticPending: [PendingUserMessage] = []
  /// The index of the first item of the server's window (`items`).
  var historyOffset = 0
  var historyTotalCount = 0
  /// Items before the window: older pages (`/api/agent/history`), and items
  /// that the window left behind when it moved on. They end where the
  /// window starts.
  var older: [ConversationItem] = []

  /// An earlier window, starting at zero for Jump to First Message, or
  /// around a search result. Between the head and the tail is a gap
  /// of items that are not loaded; when the gap closes, the head goes into
  /// `older` (the rows keep their IDs, so they do not move).
  var head: [ConversationItem] = []
  private(set) var headOffset = 0
  var headEnd: Int { head.isEmpty ? 0 : headOffset + head.count }

  /// What the conversation shows: the head, then the tail.
  var shown: [ConversationItem] { head + tail }
  /// The tail: the older items, then the window.
  var tail: [ConversationItem] { older + items + optimistic.map { .user($0.item) } }
  /// The index of the first item of the tail.
  var firstLoadedIndex: Int { max(0, historyOffset - older.count) }
  /// True when the app has the first item of the conversation.
  var atStart: Bool { firstLoadedIndex == 0 || (!head.isEmpty && headOffset == 0) }
  /// True when items between the head and the tail are not loaded.
  var hasGap: Bool { !head.isEmpty && headEnd < firstLoadedIndex }
  /// How many items before the tail are not loaded (down to the head).
  var olderToLoad: Int { max(0, firstLoadedIndex - headEnd) }
  /// True while an `ask_user` question waits for its answer. Then a
  /// message from the composer answers it (as on the web: the server takes
  /// a steer as the answer, with its images, and does not send it again).
  var waitsForAnswer: Bool {
    guard streaming else { return false }
    for item in items.reversed() {
      guard case .assistant(let assistant) = item else { continue }
      for case .tool(let tool) in assistant.blocks.reversed() where tool.name == "ask_user" {
        if Question(tool).status == .waiting { return true }
      }
    }
    return false
  }
  var workingMessage: String?
  var contextUsage: ContextUsage?

  enum Outcome: Equatable {
    /// The state changed (or the event was not for this agent).
    case applied
    /// The event does not fit the items: connect again for all items.
    case resync
  }

  /// A tree edit cuts the loaded window, not just the visible rows. The
  /// server starts a fresh patch sequence on the replacement's stream.
  mutating func cut(before entry: String) -> UserItem? {
    func matches(_ item: ConversationItem) -> Bool {
      if case .user(let user) = item { return user.forkEntryId == entry }
      return false
    }
    let message: UserItem
    if let i = items.firstIndex(where: matches), case .user(let user) = items[i] {
      message = user
      items.removeSubrange(i...)
    } else if let i = older.firstIndex(where: matches), case .user(let user) = older[i] {
      message = user
      historyOffset = firstLoadedIndex
      items = Array(older.prefix(i))
      older = []
    } else if let i = head.firstIndex(where: matches), case .user(let user) = head[i] {
      message = user
      historyOffset = headOffset
      items = Array(head.prefix(i))
      older = []
      head = []
    } else {
      return nil
    }
    historyTotalCount = historyOffset + items.count
    reconcileHead()
    return message
  }

  // MARK: - Optimistic messages

  /// Show a message of yours at once. `id` is its request ID.
  mutating func addOptimistic(id: String, text: String, images: [ConversationImage]) {
    let key = "pending:\(id)"
    let item = UserItem(itemKey: key, renderKey: key, text: text, images: images.isEmpty ? nil : images)
    optimistic.append(OptimisticMessage(item: item, afterKey: items.last.flatMap(Self.serverKey)))
  }

  /// The send failed: the message goes.
  mutating func removeOptimistic(id: String) {
    optimistic.removeAll { $0.item.itemKey == "pending:\(id)" }
    optimisticPending.removeAll { $0.pendingId == "optimistic:\(id)" }
  }

  /// Show a message that goes into the queue at once.
  mutating func addOptimisticPending(id: String, text: String, images: [PendingImage], lane: QueueLane) {
    optimisticPending.append(
      PendingUserMessage(
        pendingId: "optimistic:\(id)", text: text, images: images.isEmpty ? nil : images,
        streamingBehavior: lane.rawValue))
  }

  /// The server's queue has a message that was optimistic: the same text,
  /// lane, and number of images.
  private mutating func reconcileOptimisticPending() {
    guard !optimisticPending.isEmpty else { return }
    var unmatched = pending
    optimisticPending.removeAll { message in
      guard
        let index = unmatched.firstIndex(where: {
          $0.text == message.text && ($0.streamingBehavior ?? "followUp") == message.streamingBehavior
            && ($0.images?.count ?? 0) == (message.images?.count ?? 0)
        })
      else { return false }
      unmatched.remove(at: index)
      return true
    }
  }

  private static func serverKey(_ item: ConversationItem) -> String? {
    switch item {
    case .user(let user): user.itemKey
    case .assistant(let assistant): assistant.itemKey
    case .other(_, let key): key
    }
  }

  /// The server's item of an optimistic message came: the same text and
  /// number of images (the server can resize an image), after the item that
  /// was last when it was sent. It takes the optimistic row's key.
  private mutating func reconcileOptimistic() {
    if !adoptedKeys.isEmpty {
      for index in items.indices {
        if case .user(var user) = items[index], let key = user.itemKey, let row = adoptedKeys[key],
          user.renderKey != row
        {
          user.renderKey = row
          items[index] = .user(user)
        }
      }
    }
    guard !optimistic.isEmpty else { return }
    var waiting: [OptimisticMessage] = []
    for message in optimistic {
      let start =
        message.afterKey.flatMap { key in items.firstIndex { Self.serverKey($0) == key }.map { $0 + 1 } } ?? 0
      let match = items.indices.reversed().first { index in
        guard index >= start, case .user(let user) = items[index], let key = user.itemKey,
          !key.hasPrefix("pending:"), adoptedKeys[key] == nil, user.queued != true
        else { return false }
        return user.text == message.item.text && (user.images?.count ?? 0) == (message.item.images?.count ?? 0)
      }
      if let match, case .user(var user) = items[match], let key = user.itemKey {
        adoptedKeys[key] = message.item.renderKey
        user.renderKey = message.item.renderKey
        items[match] = .user(user)
      } else {
        waiting.append(message)
      }
    }
    optimistic = waiting
  }

  mutating func apply(_ sync: StateSync) -> Outcome {
    if sync.draft == true { return .applied }
    let windowBefore = items
    let offsetBefore = historyOffset
    if let items = sync.items {
      if let id = sync.agentId, id != agentId {
        older = []
        head = []
        agentId = id
      }
      self.items = items
      loaded = true
      archived = sync.archived ?? false
    } else if let id = sync.agentId, let current = agentId, id != current {
      return .applied
    } else if let patch = sync.itemsPatch {
      guard patch.previousLength == items.count else { return .resync }
      items = Self.applyPatch(items, patch)
    }
    if let value = sync.archived { archived = value }
    if let value = sync.streaming { streaming = value }
    if let value = sync.compacting {
      compacting = value
      // A sync that says whether it compacts also says when it started.
      compactionStartedAt = value ? sync.compactionStartedAt : nil
    }
    if let value = sync.agentName { title = value }
    if let value = sync.firstMessage { firstMessage = value }
    if let value = sync.cwd { cwd = value }
    if let value = sync.project { project = value }
    if let value = sync.model { model = value }
    if let value = sync.thinkingLevel { thinkingLevel = value }
    if let value = sync.availableThinkingLevels { availableThinkingLevels = value }
    if let value = sync.availableModels { availableModels = value }
    if let value = sync.hideThinkingBlock { hideThinkingBlock = value }
    if let value = sync.pendingUserMessages { pending = value }
    if let value = sync.historyOffset {
      historyOffset = value
      older = Self.keepOlder(older, window: windowBefore, from: offsetBefore, to: value)
    }
    if let value = sync.historyTotalCount { historyTotalCount = value }
    if let value = sync.contextUsage { contextUsage = value }
    if let ui = sync.uiState { workingMessage = ui.workingMessage }
    if items.isEmpty, older.isEmpty { head = [] }
    reconcileHead()
    return .applied
  }

  /// The state of a new agent's draft (the New Agent composer): its
  /// folder, model, and effort, and the models to choose from.
  mutating func applyDraft(_ sync: StateSync) {
    guard sync.draft == true else { return }
    loaded = true
    if let value = sync.cwd { cwd = value }
    if let value = sync.model { model = value }
    if let value = sync.thinkingLevel { thinkingLevel = value }
    if let value = sync.availableThinkingLevels { availableThinkingLevels = value }
    if let value = sync.availableModels { availableModels = value }
    if let value = sync.hideThinkingBlock { hideThinkingBlock = value }
  }

  mutating func apply(_ delta: ConversationDelta) -> Outcome {
    if let id = delta.agentId, let current = agentId, id != current { return .applied }
    guard let next = Self.applyDelta(items, delta.operations) else { return .resync }
    items = next
    return .applied
  }

  /// Add an older page (`/api/agent/history` before `firstLoadedIndex`).
  /// A page that does not reach the first loaded item does nothing; the
  /// part of a page that the app has already is left out.
  mutating func prepend(offset: Int, items page: [ConversationItem]) -> Bool {
    let first = firstLoadedIndex
    guard offset < first, offset + page.count >= first else { return false }
    // Not the items that the head has.
    let skip = max(0, headEnd - offset)
    older = Array(page.prefix(first - offset).dropFirst(skip)) + older
    reconcileHead()
    return true
  }

  /// Replace the earlier window without disturbing the live tail.
  mutating func setHead(offset: Int, items page: [ConversationItem]) {
    guard offset >= 0, offset < firstLoadedIndex else { return }
    headOffset = offset
    head = Array(page.prefix(firstLoadedIndex - offset))
    reconcileHead()
  }

  mutating func prependHead(offset: Int, items page: [ConversationItem]) {
    guard !head.isEmpty, offset + page.count == headOffset else { return }
    headOffset = offset
    head = page + head
  }

  /// A forward page after the head. A page that does not start at the end
  /// of the head (it changed meanwhile) does nothing.
  mutating func appendHead(offset: Int, items page: [ConversationItem]) -> Bool {
    guard !head.isEmpty, offset == headEnd else { return false }
    head += page.prefix(max(0, firstLoadedIndex - offset))
    reconcileHead()
    return true
  }

  /// The head fits the tail: it goes when the conversation got shorter
  /// than it or the tail starts at the first item; it ends where the tail
  /// starts; and when the gap closes, it joins the tail.
  private mutating func reconcileHead() {
    guard !head.isEmpty else { return }
    if firstLoadedIndex <= headOffset || historyTotalCount < headEnd {
      head = []
      return
    }
    if headEnd >= firstLoadedIndex {
      older = Array(head.prefix(firstLoadedIndex - headOffset)) + older
      head = []
    }
  }

  // MARK: - Pure operations

  /// The older items after the window moved from `before` to `after`. When
  /// it moves on, the items it leaves go to the end of the older items, so
  /// the view keeps them; when it starts earlier, the older items it now
  /// holds go.
  static func keepOlder(_ older: [ConversationItem], window: [ConversationItem], from before: Int, to after: Int)
    -> [ConversationItem]
  {
    if after > before {
      let left = after - before
      // A gap: the app did not have all items in between.
      guard left <= window.count else { return [] }
      return older + window.prefix(left)
    }
    if after < before {
      return Array(older.dropLast(min(older.count, before - after)))
    }
    return older
  }

  /// Splice a state sync patch into the items.
  static func applyPatch(_ items: [ConversationItem], _ patch: ItemsPatch) -> [ConversationItem] {
    let start = max(0, min(patch.start, items.count))
    let deleteCount = max(0, min(patch.deleteCount, items.count - start))
    var next = items
    next.replaceSubrange(start..<(start + deleteCount), with: patch.items)
    return next
  }

  /// The items after the delta operations; nil for an unknown operation.
  static func applyDelta(_ items: [ConversationItem], _ operations: [DeltaOperation])
    -> [ConversationItem]?
  {
    var streamingIndex: Int?
    for index in items.indices.reversed() {
      if case .assistant(let item) = items[index], item.isStreaming {
        streamingIndex = index
        break
      }
    }
    var assistant: AssistantItem
    if let streamingIndex, case .assistant(let item) = items[streamingIndex] {
      assistant = item
    } else {
      assistant = AssistantItem(
        itemKey: "streaming", renderKey: "streaming", blocks: [], streaming: true, done: false)
    }
    var touched = false
    var next = items

    for operation in operations {
      switch operation {
      case .updateTool(let callId, let output, let details, let isError, let running):
        if streamingIndex != nil || touched,
          let blocks = updateTool(
            assistant.blocks, callId: callId, output: output, details: details, isError: isError,
            running: running)
        {
          assistant.blocks = blocks
          touched = true
          continue
        }
        for index in next.indices.reversed() where index != streamingIndex {
          guard case .assistant(var item) = next[index],
            let blocks = updateTool(
              item.blocks, callId: callId, output: output, details: details, isError: isError,
              running: running)
          else { continue }
          item.blocks = blocks
          next[index] = .assistant(item)
          break
        }
      case .replaceItem(let item):
        touched = true
        assistant = item
      case .appendBlock(let contentIndex, let blockKey, let blockType, let delta):
        touched = true
        let before = assistant.blocks.first { $0.blockKey == blockKey }
        var text = ""
        switch (before, blockType) {
        case (.text(let block)?, "text"): text = block.text
        case (.thinking(let block)?, "thinking"): text = block.text
        default: break
        }
        text += delta
        // As the server's copy (`client-items.ts`): the block keeps its
        // other fields (times, label); a new block has only these.
        let block: AssistantBlock
        switch (before, blockType) {
        case (.text(var kept)?, "text"):
          kept.text = text
          block = .text(kept)
        case (.thinking(var kept)?, "thinking"):
          kept.text = text
          block = .thinking(kept)
        default:
          block =
            blockType == "text"
            ? .text(TextBlock(blockKey: blockKey, text: text))
            : .thinking(ThinkingBlock(blockKey: blockKey, text: text))
        }
        assistant.blocks = place(assistant.blocks, block: block, at: contentIndex)
      case .replaceBlock(let contentIndex, let block):
        touched = true
        assistant.blocks = place(assistant.blocks, block: block, at: contentIndex)
      case .unknown:
        return nil
      }
    }

    if touched {
      assistant.streaming = true
      assistant.done = false
      if let streamingIndex {
        next[streamingIndex] = .assistant(assistant)
      } else {
        next.append(.assistant(assistant))
      }
    }
    return next
  }

  private static func updateTool(
    _ blocks: [AssistantBlock], callId: String, output: String?, details: JSONValue??,
    isError: Bool?, running: Bool
  ) -> [AssistantBlock]? {
    guard
      let index = blocks.firstIndex(where: {
        if case .tool(let tool) = $0 { return tool.callId == callId }
        return false
      }), case .tool(var tool) = blocks[index]
    else { return nil }
    if let output { tool.output = output }
    if case .some(let value) = details { tool.details = value == .null ? nil : value }
    if let isError { tool.isError = isError }
    tool.running = running
    var next = blocks
    next[index] = .tool(tool)
    return next
  }

  private static func place(_ blocks: [AssistantBlock], block: AssistantBlock, at contentIndex: Int)
    -> [AssistantBlock]
  {
    var next = blocks
    if let index = blocks.firstIndex(where: { $0.blockKey == block.blockKey }) {
      next[index] = block
    } else {
      next.insert(block, at: max(0, min(contentIndex, next.count)))
    }
    return next
  }
}
