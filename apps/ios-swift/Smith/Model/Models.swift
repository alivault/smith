import Foundation

// The parts of the Smith API that the app uses. They follow the server
// (`apps/smith/server/src/core/items.ts`) and the web client
// (`apps/smith/src/lib/smith/index.ts`).

nonisolated struct Health: Decodable, Sendable, Equatable {
  var ok: Bool
  var version: String
  var phase: String?
  var serverProtocolVersion: Int?
  var apiContractVersion: Int?
}

/// A job in an agent summary (the agent list).
nonisolated struct AgentSummaryJob: Codable, Sendable, Hashable {
  var id: String?
  var name: String?
  var label: String?
  var state: String?
}

nonisolated struct AgentSummary: Codable, Sendable, Hashable, Identifiable {
  var path: String
  var id: String
  var cwd: String?
  var name: String?
  var title: String?
  var modified: String?
  var lastUserMessageAt: String?
  var lastMessageAt: String?
  var lastMessagePreview: String?
  var messageCount: Int?
  var streaming: Bool?
  var unread: Bool?
  var parent: String?
  var worktreeBranch: String?
  var needsInput: Bool?
  var waiting: String?
  var jobs: [AgentSummaryJob]?
  /// Only in `/api/agents/archived`.
  var project: String?
  var archivedAt: String?

  var isStreaming: Bool { streaming ?? false }
  var isUnread: Bool { unread ?? false }
  var needsAnswer: Bool { needsInput ?? false }

  var displayTitle: String {
    let title = (title ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
    if !title.isEmpty { return title }
    let name = (name ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
    return name.isEmpty ? "New Agent" : name
  }

  /// The key of the agent in the shared sidebar state (pins).
  var pinKey: String { path.isEmpty ? "id:\(id)" : "path:\(path)" }

  /// The time of the last activity, for the list.
  var activity: Date? {
    SmithDate.parse(lastMessageAt ?? lastUserMessageAt ?? modified)
  }
}

nonisolated struct ProjectIndex: Codable, Sendable, Hashable {
  var project: String
  var totalCount: Int?
  var revision: String
  var agents: [AgentSummary]
}

nonisolated struct ProjectState: Codable, Sendable, Hashable {
  var path: String
  var totalCount: Int?
  var revision: String
}

nonisolated struct AgentsEvent: Decodable, Sendable {
  var projects: [String]?
  var projectStates: [ProjectState]?
}

nonisolated struct SidebarState: Codable, Sendable, Equatable {
  var projects: [String] = []
  var pinnedAgentKeys: [String] = []
  var initialized: Bool = false
  /// Each change on the server increases it; -1 when unknown.
  var revision: Int = -1

  init() {}

  init(from decoder: Decoder) throws {
    let container = try decoder.container(keyedBy: CodingKeys.self)
    projects = try container.decodeIfPresent([String].self, forKey: .projects) ?? []
    pinnedAgentKeys = try container.decodeIfPresent([String].self, forKey: .pinnedAgentKeys) ?? []
    initialized = try container.decodeIfPresent(Bool.self, forKey: .initialized) ?? false
    revision = (try? container.decodeIfPresent(Int.self, forKey: .revision)) ?? -1
  }
}

nonisolated struct ModelOption: Codable, Sendable, Hashable {
  var id: String
  var provider: String?
  var name: String?
  var reasoning: Bool?

  var label: String { name?.isEmpty == false ? name! : id }
  /// The provider's name for grouping, as on the web.
  var group: String { provider?.isEmpty == false ? provider! : "Models" }

  /// The first word and its space (as "Claude ") when every name starts
  /// with it and is longer, or "". One name alone keeps its full text.
  /// The same as `sharedFirstWord` in the web's `model-label.ts`.
  static func sharedFirstWord(_ names: [String]) -> String {
    guard names.count > 1, let first = names[0].split(separator: " ", omittingEmptySubsequences: false).first
    else { return "" }
    let prefix = "\(first) "
    return names.allSatisfy { $0.hasPrefix(prefix) && $0.count > prefix.count } ? prefix : ""
  }

  /// For each provider, the family word that all its model names share.
  static func familyPrefixes(_ models: [ModelOption]) -> [String: String] {
    var names: [String: [String]] = [:]
    for model in models { names[model.group, default: []].append(model.label) }
    return names.mapValues(sharedFirstWord)
  }

  static func withoutPrefix(_ name: String, _ prefix: String) -> String {
    !prefix.isEmpty && name.hasPrefix(prefix) ? String(name.dropFirst(prefix.count)) : name
  }

  /// The name without the family word, as "Opus 5.5" (the web's
  /// `shortModelLabel`). The catalog's name wins when the model has none.
  static func shortLabel(_ model: ModelOption?, in models: [ModelOption]) -> String {
    guard let model else { return "Select model" }
    let catalog = models.first { $0.id == model.id && $0.provider == model.provider }
    let name = [model.name, catalog?.name].compactMap { $0 }.first { !$0.isEmpty } ?? model.id
    return withoutPrefix(name, familyPrefixes(models)[model.group] ?? "")
  }
}

extension ModelOption {
  /// The server can change a model's name or capabilities between visits.
  var choiceKey: String { (provider ?? "") + "\n" + id }

  var providerName: String {
    let brands = ["openai": "OpenAI", "openrouter": "OpenRouter", "ai": "AI", "xai": "xAI",
                  "deepseek": "DeepSeek", "github": "GitHub", "aws": "AWS", "huggingface": "Hugging Face"]
    return group.split { $0 == "-" || $0 == "_" }.map {
      brands[$0.lowercased()] ?? ($0 == $0.lowercased() ? $0.capitalized : String($0))
    }.joined(separator: " ")
  }

  /// Alphabetical families, then numeric descending versions (5.10 before 5.9).
  private var family: String {
    label.lowercased().split { !$0.isLetter && !$0.isNumber }.flatMap { word in
      word.split(whereSeparator: \.isNumber)
    }.joined(separator: " ")
  }

  static func pickerOrder(_ a: Self, _ b: Self) -> Bool {
    let left = a.family, right = b.family
    if left != right { return left < right }
    let order = a.label.localizedStandardCompare(b.label)
    if order != .orderedSame { return order == .orderedDescending }
    return a.id.localizedStandardCompare(b.id) == .orderedDescending
  }

  /// Only show the differing part of duplicate names' IDs, not a second label.
  func pickerName(in models: [Self]) -> String {
    let duplicates = models.filter { $0.label == label }
    let siblings = duplicates.filter { $0.group == group }
    var parts = [label]
    if siblings.count > 1 {
      let ids = siblings.map { $0.id.split(separator: "-", omittingEmptySubsequences: false) }
      var common = 0
      while ids.allSatisfy({ $0.count > common && $0[common] == ids[0][common] }) { common += 1 }
      let variant = id.split(separator: "-", omittingEmptySubsequences: false).dropFirst(common).joined(separator: "-")
      if variant.count == 8 && variant.hasPrefix("20") && variant.allSatisfy(\.isNumber) {
        parts.append("\(variant.prefix(4))-\(variant.dropFirst(4).prefix(2))-\(variant.suffix(2))")
      } else {
        parts.append(variant.isEmpty ? "Default" : variant)
      }
    }
    if siblings.count < duplicates.count { parts.append(providerName) }
    return parts.joined(separator: " · ")
  }
}

nonisolated struct ConversationImage: Codable, Sendable, Hashable {
  var mimeType: String?
  var url: String
}

// MARK: - Conversation items

nonisolated struct TextBlock: Codable, Sendable, Hashable {
  var blockKey: String?
  var text: String
  var isError: Bool?
  /// Text that Claude wrote between tool calls, which the API sent as a
  /// summarized thinking block ("narration"). While it streams, the server
  /// replaces the thinking block with this one under the same `blockKey`.
  var narration: Bool?
}

nonisolated struct ThinkingBlock: Codable, Sendable, Hashable {
  var blockKey: String?
  var text: String
  var summaryLabel: String?
  /// When it started and ended to stream, in epoch ms (newer servers).
  var startedAt: Double?
  var endedAt: Double?
}

nonisolated struct ToolBlock: Codable, Sendable, Hashable {
  var blockKey: String?
  var callId: String?
  var name: String?
  var args: JSONValue?
  var output: String
  var details: JSONValue?
  var images: [ConversationImage]?
  var isError: Bool
  var running: Bool
  /// When the call started and when its result came, in epoch ms (newer
  /// servers; old conversations have neither).
  var startedAt: Double?
  var endedAt: Double?
  /// When the model started to write the call (its arguments), in epoch ms.
  var callStartedAt: Double?

  init(
    blockKey: String? = nil, callId: String? = nil, name: String? = nil, args: JSONValue? = nil,
    output: String = "", details: JSONValue? = nil, images: [ConversationImage]? = nil,
    isError: Bool = false, running: Bool = false, startedAt: Double? = nil, endedAt: Double? = nil
  ) {
    self.startedAt = startedAt
    self.endedAt = endedAt
    self.blockKey = blockKey
    self.callId = callId
    self.name = name
    self.args = args
    self.output = output
    self.details = details
    self.images = images
    self.isError = isError
    self.running = running
  }

  init(from decoder: Decoder) throws {
    let container = try decoder.container(keyedBy: CodingKeys.self)
    blockKey = try container.decodeIfPresent(String.self, forKey: .blockKey)
    callId = try container.decodeIfPresent(String.self, forKey: .callId)
    name = try container.decodeIfPresent(String.self, forKey: .name)
    args = try container.decodeIfPresent(JSONValue.self, forKey: .args)
    output = try container.decodeIfPresent(String.self, forKey: .output) ?? ""
    details = try container.decodeIfPresent(JSONValue.self, forKey: .details)
    images = try container.decodeIfPresent([ConversationImage].self, forKey: .images)
    isError = try container.decodeIfPresent(Bool.self, forKey: .isError) ?? false
    running = try container.decodeIfPresent(Bool.self, forKey: .running) ?? false
    startedAt = try container.decodeIfPresent(Double.self, forKey: .startedAt)
    endedAt = try container.decodeIfPresent(Double.self, forKey: .endedAt)
    callStartedAt = try container.decodeIfPresent(Double.self, forKey: .callStartedAt)
  }
}

nonisolated struct CompactionBlock: Codable, Sendable, Hashable {
  var blockKey: String?
  var summary: String
  var tokensBefore: Double?
  /// When the compaction ran, in epoch ms (newer servers).
  var startedAt: Double?
  var endedAt: Double?
}

nonisolated enum AssistantBlock: Sendable, Hashable, Codable {
  case text(TextBlock)
  case thinking(ThinkingBlock)
  case tool(ToolBlock)
  case compaction(CompactionBlock)
  /// A block type that this app does not know; kept so patches still fit.
  case other(type: String, blockKey: String?)

  private enum Keys: String, CodingKey { case type, blockKey }

  init(from decoder: Decoder) throws {
    let container = try decoder.container(keyedBy: Keys.self)
    let type = try container.decodeIfPresent(String.self, forKey: .type) ?? ""
    switch type {
    case "text": self = .text(try TextBlock(from: decoder))
    case "thinking": self = .thinking(try ThinkingBlock(from: decoder))
    case "tool": self = .tool(try ToolBlock(from: decoder))
    case "compaction": self = .compaction(try CompactionBlock(from: decoder))
    default:
      self = .other(type: type, blockKey: try container.decodeIfPresent(String.self, forKey: .blockKey))
    }
  }

  func encode(to encoder: Encoder) throws {
    var container = encoder.container(keyedBy: Keys.self)
    switch self {
    case .text(let block):
      try container.encode("text", forKey: .type)
      try block.encode(to: encoder)
    case .thinking(let block):
      try container.encode("thinking", forKey: .type)
      try block.encode(to: encoder)
    case .tool(let block):
      try container.encode("tool", forKey: .type)
      try block.encode(to: encoder)
    case .compaction(let block):
      try container.encode("compaction", forKey: .type)
      try block.encode(to: encoder)
    case .other(let type, let blockKey):
      try container.encode(type, forKey: .type)
      try container.encodeIfPresent(blockKey, forKey: .blockKey)
    }
  }

  var blockKey: String? {
    switch self {
    case .text(let block): block.blockKey
    case .thinking(let block): block.blockKey
    case .tool(let block): block.blockKey
    case .compaction(let block): block.blockKey
    case .other(_, let blockKey): blockKey
    }
  }
}

nonisolated struct UserItem: Codable, Sendable, Hashable {
  var itemKey: String?
  var renderKey: String?
  var text: String
  var images: [ConversationImage]?
  var queued: Bool?
  /// The entry to go back to for an edit (`POST /api/agent/tree`).
  var forkEntryId: String?
}

nonisolated struct AssistantItem: Codable, Sendable, Hashable {
  var itemKey: String?
  var renderKey: String?
  var blocks: [AssistantBlock]
  var streaming: Bool?
  var done: Bool?
  var model: ModelOption?
  var startedAt: Double?
  var endedAt: Double?

  var isStreaming: Bool { streaming ?? false }
}

nonisolated enum ConversationItem: Sendable, Hashable, Codable {
  case user(UserItem)
  case assistant(AssistantItem)
  /// An item kind that this app does not know.
  case other(kind: String, itemKey: String?)

  private enum Keys: String, CodingKey { case kind, itemKey }

  init(from decoder: Decoder) throws {
    let container = try decoder.container(keyedBy: Keys.self)
    let kind = try container.decodeIfPresent(String.self, forKey: .kind) ?? ""
    switch kind {
    case "user": self = .user(try UserItem(from: decoder))
    case "assistant": self = .assistant(try AssistantItem(from: decoder))
    default:
      self = .other(kind: kind, itemKey: try container.decodeIfPresent(String.self, forKey: .itemKey))
    }
  }

  func encode(to encoder: Encoder) throws {
    var container = encoder.container(keyedBy: Keys.self)
    switch self {
    case .user(let item):
      try container.encode("user", forKey: .kind)
      try item.encode(to: encoder)
    case .assistant(let item):
      try container.encode("assistant", forKey: .kind)
      try item.encode(to: encoder)
    case .other(let kind, let itemKey):
      try container.encode(kind, forKey: .kind)
      try container.encodeIfPresent(itemKey, forKey: .itemKey)
    }
  }

  var key: String? {
    switch self {
    case .user(let item): item.renderKey ?? item.itemKey
    case .assistant(let item): item.renderKey ?? item.itemKey
    case .other(_, let itemKey): itemKey
    }
  }
}

nonisolated struct ItemsPatch: Codable, Sendable, Hashable {
  var previousLength: Int
  var start: Int
  var deleteCount: Int
  var items: [ConversationItem]
}

nonisolated enum DeltaOperation: Sendable, Hashable, Decodable {
  case replaceItem(AssistantItem)
  case appendBlock(contentIndex: Int, blockKey: String, blockType: String, delta: String)
  case replaceBlock(contentIndex: Int, block: AssistantBlock)
  case updateTool(callId: String, output: String?, details: JSONValue??, isError: Bool?, running: Bool)
  case unknown(String)

  private enum Keys: String, CodingKey {
    case op, item, contentIndex, blockKey, blockType, delta, block, callId, output, details, isError,
      running
  }

  init(from decoder: Decoder) throws {
    let container = try decoder.container(keyedBy: Keys.self)
    let op = try container.decode(String.self, forKey: .op)
    switch op {
    case "replaceItem":
      self = .replaceItem(try container.decode(AssistantItem.self, forKey: .item))
    case "appendBlock":
      self = .appendBlock(
        contentIndex: try container.decodeIfPresent(Int.self, forKey: .contentIndex) ?? 0,
        blockKey: try container.decode(String.self, forKey: .blockKey),
        blockType: try container.decode(String.self, forKey: .blockType),
        delta: try container.decode(String.self, forKey: .delta))
    case "replaceBlock":
      self = .replaceBlock(
        contentIndex: try container.decodeIfPresent(Int.self, forKey: .contentIndex) ?? 0,
        block: try container.decode(AssistantBlock.self, forKey: .block))
    case "updateTool":
      // `details` present (also as null) replaces the details; absent keeps them.
      let details: JSONValue?? =
        container.contains(.details)
        ? .some(try container.decodeIfPresent(JSONValue.self, forKey: .details) ?? .null) : .none
      self = .updateTool(
        callId: try container.decode(String.self, forKey: .callId),
        output: try container.decodeIfPresent(String.self, forKey: .output),
        details: details,
        isError: try container.decodeIfPresent(Bool.self, forKey: .isError),
        running: try container.decodeIfPresent(Bool.self, forKey: .running) ?? false)
    default:
      self = .unknown(op)
    }
  }
}

nonisolated struct PendingImage: Codable, Sendable, Hashable {
  var mimeType: String?
  /// Base64 without a `data:` prefix.
  var data: String?
  var url: String?
}

nonisolated struct PendingUserMessage: Codable, Sendable, Hashable {
  var pendingId: String?
  var text: String?
  var images: [PendingImage]?
  var queued: Bool?
  var streamingBehavior: String?
}

nonisolated struct UIStateInfo: Codable, Sendable, Hashable {
  var title: String?
  var workingMessage: String?
  /// Images to put back in the composer, sent one time (after an edit).
  var editorImages: [EditorImage]?
  var editorText: String?
}

nonisolated struct EditorImage: Codable, Sendable, Hashable {
  var mimeType: String
  var data: String
}

/// The agent's context usage, as the server sends it. The whole object
/// stays, because `Usage` reads quota fields by several keys, as the web does.
nonisolated struct ContextUsage: Codable, Sendable, Hashable {
  var raw: [String: JSONValue]

  init(raw: [String: JSONValue]) { self.raw = raw }

  init(from decoder: Decoder) throws {
    raw = try decoder.singleValueContainer().decode([String: JSONValue].self)
  }

  func encode(to encoder: Encoder) throws {
    var container = encoder.singleValueContainer()
    try container.encode(raw)
  }

  var tokens: Double? { raw["tokens"]?.number }
  var contextWindow: Double? { raw["contextWindow"]?.number }
  var percent: Double? { raw["percent"]?.number }
}

nonisolated struct StateSync: Decodable, Sendable {
  var agentId: String?
  var replaces: String?
  var agentFile: String?
  var agentName: String?
  var archived: Bool?
  var firstMessage: String?
  var cwd: String?
  var project: String?
  var draft: Bool?
  var streaming: Bool?
  var compacting: Bool?
  /// When the running compaction started (epoch ms), with `compacting`.
  var compactionStartedAt: Double?
  var items: [ConversationItem]?
  var itemsPatch: ItemsPatch?
  var historyOffset: Int?
  var historyTotalCount: Int?
  var pendingUserMessages: [PendingUserMessage]?
  var model: ModelOption?
  var thinkingLevel: String?
  var availableThinkingLevels: [String]?
  var availableModels: [ModelOption]?
  var hideThinkingBlock: Bool?
  var availableSkills: [ComposerSkill]?
  var contextUsage: ContextUsage?
  var uiState: UIStateInfo?
}

nonisolated struct ConversationDelta: Decodable, Sendable {
  var agentId: String?
  var operations: [DeltaOperation]
}

/// One event of a Smith event stream (`/events`).
nonisolated enum ServerEvent: Sendable {
  case stateSync(StateSync)
  case delta(ConversationDelta)
  case agents(AgentsEvent)
  case sidebarState(clientId: String?)
  /// The Agent panel state of an agent changed.
  case agentExtensions(agentId: String?)
  case extensionUI(ExtensionRequest)
  /// A Git work tree or its refs changed (the server's git watcher).
  case gitChanged(cwd: String, root: String?)
  case githubChanged(GitHubChange)
  /// The hub's machines (`/api/machines/events`).
  case machines(MachinesSnapshot)
  /// A setup job after a change (`/api/machines/setup/<job>/events`).
  case machineSetup(SetupJob)
  /// Show an agent or a project (`ui_show`, from `smith open` or the
  /// `sidebar` tool's `show`; `/api/machines/events`).
  case uiShow(UIShow)
  /// An agent called `open_file` (its own event stream).
  case openFile(OpenFileEvent)
  case other(String)

  private struct Head: Decodable {
    var type: String?
    var clientId: String?
    var agentId: String?
  }

  /// Decode an event's `data`; nil for data that is not a JSON object with a type.
  static func decode(_ data: Data) -> ServerEvent? {
    let decoder = JSONDecoder()
    guard let head = try? decoder.decode(Head.self, from: data), let type = head.type else {
      return nil
    }
    do {
      switch type {
      case "state_sync": return .stateSync(try decoder.decode(StateSync.self, from: data))
      case "conversation_delta": return .delta(try decoder.decode(ConversationDelta.self, from: data))
      case "agents": return .agents(try decoder.decode(AgentsEvent.self, from: data))
      case "sidebar_state": return .sidebarState(clientId: head.clientId)
      case "agent_extensions": return .agentExtensions(agentId: head.agentId)
      case "extension_ui_request", "extension_ui_dismiss":
        return .extensionUI(try decoder.decode(ExtensionRequest.self, from: data))
      case "github_changed": return .githubChanged(try decoder.decode(GitHubChange.self, from: data))
      case "git_changed":
        struct Changed: Decodable {
          var cwd: String
          var repositoryRoot: String?
        }
        let changed = try decoder.decode(Changed.self, from: data)
        return .gitChanged(cwd: changed.cwd, root: changed.repositoryRoot)
      case "machines": return .machines(try decoder.decode(MachinesSnapshot.self, from: data))
      case "ui_show": return .uiShow(try decoder.decode(UIShow.self, from: data))
      case "open_file": return .openFile(try decoder.decode(OpenFileEvent.self, from: data))
      case "machine_setup":
        struct Wrapper: Decodable { var job: SetupJob }
        return .machineSetup(try decoder.decode(Wrapper.self, from: data).job)
      default: return .other(type)
      }
    } catch {
      return .other(type)
    }
  }
}

/// A `ui_show` event (`docs/sidebar-protocol.md`): open the agent, or
/// with only `project`, show that project's section in the list.
nonisolated struct UIShow: Decodable, Sendable, Equatable {
  var id: String
  var machineId: String
  var project: String?
  var agentId: String?
}

// MARK: - Dates

nonisolated enum SmithDate {
  static func parse(_ value: String?) -> Date? {
    guard let value, !value.isEmpty else { return nil }
    if let date = try? Date(value, strategy: Date.ISO8601FormatStyle(includingFractionalSeconds: true)) {
      return date
    }
    return try? Date(value, strategy: Date.ISO8601FormatStyle())
  }
}
