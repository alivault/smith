import Foundation

nonisolated struct ConversationState: Sendable, Equatable {
  var items: [ConversationItem] = [] {
    didSet {
      keepLiveKeys(from: oldValue)
      reconcileOptimistic()
    }
  }
  var optimistic: [OptimisticMessage] = []
  var adoptedKeys: [String: String] = [:]

  nonisolated struct OptimisticMessage: Sendable, Hashable {
    var item: UserItem
    var afterKey: String?
  }
  var loaded = false
  var agentId: String?
  var title: String?
  var firstMessage: String?
  var cwd: String?
  var project: String?
  var streaming = false
  var compacting = false
  var compactionStartedAt: Double?
  var archived = false
  var model: ModelOption?
  var thinkingLevel: String?
  var availableThinkingLevels: [String] = []
  var availableModels: [ModelOption] = []
  var hideThinkingBlock = false
  var pending: [PendingUserMessage] = [] { didSet { reconcileOptimisticPending() } }
  var optimisticPending: [PendingUserMessage] = []
  var historyOffset = 0
  var historyTotalCount = 0
  var older: [ConversationItem] = []

  var head: [ConversationItem] = []
  private(set) var headOffset = 0
  var headEnd: Int { head.isEmpty ? 0 : headOffset + head.count }

  var shown: [ConversationItem] { head + tail }
  var tail: [ConversationItem] { older + items + optimistic.map { .user($0.item) } }
  var firstLoadedIndex: Int { max(0, historyOffset - older.count) }
  var atStart: Bool { firstLoadedIndex == 0 || (!head.isEmpty && headOffset == 0) }
  var hasGap: Bool { !head.isEmpty && headEnd < firstLoadedIndex }
  var olderToLoad: Int { max(0, firstLoadedIndex - headEnd) }
  var waitsForAnswer: Bool { openQuestion != nil }
  var openQuestion: Question? {
    guard streaming else { return nil }
    for item in items.reversed() {
      guard case .assistant(let assistant) = item else { continue }
      for case .tool(let tool) in assistant.blocks.reversed() where tool.name == "ask_user" {
        let question = Question(tool)
        if question.status == .waiting { return question }
      }
    }
    return nil
  }
  var workingMessage: String?
  var specialWorkingMessage: String? {
    guard let message = workingMessage?.trimmingCharacters(in: .whitespaces), !message.isEmpty,
      message != "Working…", message != "Working..."
    else { return nil }
    return message
  }
  var contextUsage: ContextUsage?

  enum Outcome: Equatable {
    case applied
    case resync
  }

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

  mutating func addOptimistic(id: String, text: String, images: [ConversationImage]) {
    let key = "pending:\(id)"
    let item = UserItem(itemKey: key, renderKey: key, text: text, images: images.isEmpty ? nil : images)
    optimistic.append(OptimisticMessage(item: item, afterKey: items.last.flatMap(Self.serverKey)))
  }

  mutating func removeOptimistic(id: String) {
    optimistic.removeAll { $0.item.itemKey == "pending:\(id)" }
    optimisticPending.removeAll { $0.pendingId == "optimistic:\(id)" }
  }

  mutating func addOptimisticPending(id: String, text: String, images: [PendingImage], lane: QueueLane) {
    optimisticPending.append(
      PendingUserMessage(
        pendingId: "optimistic:\(id)", text: text, images: images.isEmpty ? nil : images,
        streamingBehavior: lane.rawValue))
  }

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

  private static let liveKey = "streaming"
  private var liveCount = 0

  private mutating func keepLiveKeys(from before: [ConversationItem]) {
    let liveIndex = items.lastIndex { Self.serverKey($0) == Self.liveKey }
    let liveBefore = before.lastIndex { Self.serverKey($0) == Self.liveKey }
    if let liveBefore, liveIndex != liveBefore, before.indices.contains(liveBefore), let shown = before[liveBefore].key,
      case .assistant(let saved)? = items.indices.contains(liveBefore) ? items[liveBefore] : nil,
      let key = saved.itemKey, key != Self.liveKey, adoptedKeys[key] == nil
    {
      adoptedKeys[key] = shown
    }
    if let liveIndex, case .assistant(var live) = items[liveIndex] {
      if liveBefore != liveIndex { liveCount += 1 }
      let key = "live:\(liveCount)"
      if live.renderKey != key {
        live.renderKey = key
        items[liveIndex] = .assistant(live)
      }
    }
  }

  private mutating func reconcileOptimistic() {
    if !adoptedKeys.isEmpty {
      for index in items.indices {
        if case .assistant(var assistant) = items[index], let key = assistant.itemKey, let row = adoptedKeys[key],
          assistant.renderKey != row
        {
          assistant.renderKey = row
          items[index] = .assistant(assistant)
        }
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

  mutating func prepend(offset: Int, items page: [ConversationItem]) -> Bool {
    let first = firstLoadedIndex
    guard offset < first, offset + page.count >= first else { return false }
    let skip = max(0, headEnd - offset)
    older = Array(page.prefix(first - offset).dropFirst(skip)) + older
    reconcileHead()
    return true
  }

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

  mutating func appendHead(offset: Int, items page: [ConversationItem]) -> Bool {
    guard !head.isEmpty, offset == headEnd else { return false }
    head += page.prefix(max(0, firstLoadedIndex - offset))
    reconcileHead()
    return true
  }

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

  static func keepOlder(_ older: [ConversationItem], window: [ConversationItem], from before: Int, to after: Int)
    -> [ConversationItem]
  {
    if after > before {
      let left = after - before
      guard left <= window.count else { return [] }
      return older + window.prefix(left)
    }
    if after < before {
      return Array(older.dropLast(min(older.count, before - after)))
    }
    return older
  }

  static func applyPatch(_ items: [ConversationItem], _ patch: ItemsPatch) -> [ConversationItem] {
    let start = max(0, min(patch.start, items.count))
    let deleteCount = max(0, min(patch.deleteCount, items.count - start))
    var next = items
    next.replaceSubrange(start..<(start + deleteCount), with: patch.items)
    return next
  }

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
