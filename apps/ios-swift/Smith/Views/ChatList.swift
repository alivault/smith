import SwiftUI
import UIKit

struct ChatSegment {
  enum Kind {
    case user(ConversationView.Row)
    case steps(StepsGroup)
    case entry(TurnEntry)
    case body(TurnEntry)
    case text(blocks: [MarkdownBlock], isError: Bool)
    case code(ChatPart.Code)
    case table(ChatPart.Table)
    case footer(copyText: String, model: String?, endedAt: Double?)
    case edge(atStart: Bool)
    case gap
    case working(message: String?, startedAt: Double?)
  }

  var id: String
  var rowID: String
  var kind: Kind
  var spacing: CGFloat
  var version: Int
  var match: ConversationMatch?
  var nested = false
  var heightClass: String?

  mutating func highlight(_ match: ConversationMatch) {
    self.match = match
    version ^= match.id.hashValue
    heightClass = nil
  }

  var liveSteps: Bool {
    if case .steps(let group) = kind { group.live } else { false }
  }

  @MainActor var waitingCard: ChatJumpState.WaitingCard? {
    guard case .entry(let entry) = kind, let tool = entry.tool else { return nil }
    if tool.name == "ask_user" { return Question(tool).status == .waiting ? .question : nil }
    return tool.name == "job_start" && JobStartCard.isLive(tool) ? .terminal : nil
  }
}

enum ChatPart: Equatable {
  case blocks([MarkdownBlock])
  case code(Code)
  case table(Table)

  struct Code: Equatable {
    var language: String
    var code: String
    var whole: String
    var first: Bool
    var last: Bool
    var columns: Int
  }

  struct Table: Equatable {
    var header: [String]
    var alignments: [MarkdownBlock.TableAlignment]
    var rows: [[String]]
    var range: Range<Int>
  }

  func hashVersion(into hasher: inout Hasher) {
    switch self {
    case .blocks(let blocks): hasher.combine(blocks)
    case .code(let code):
      hasher.combine(code.code)
      hasher.combine(code.first)
      hasher.combine(code.last)
      hasher.combine(code.columns)
    case .table(let table):
      hasher.combine(table.header)
      hasher.combine(table.range)
      for row in table.rows[table.range] { hasher.combine(row) }
      for column in table.header.indices {
        hasher.combine(table.rows.reduce(0) { max($0, $1.indices.contains(column) ? $1[column].count : 0) })
      }
    }
  }
}

@MainActor enum ChatSegments {
  static let chunk = 600

  static let edgeID = "history-edge"
  static let gapID = "history-gap"
  static let workingID = "working"

  final class Cache {
    fileprivate struct Row {
      var item: ConversationItem
      var assistants: [AssistantItem]
      var hideThinking: Bool
      var models: [ModelOption]
      var streaming: Bool
      var running: Bool
      var segments: [ChatSegment]
    }
    fileprivate var hideTools = false
    fileprivate var reveal: URL?
    fileprivate var matchID: UUID?
    fileprivate var rows: [String: Row] = [:]
    fileprivate var parts: [String: [(part: ChatPart, version: Int)]] = [:]
    var unfolded: Set<String> = []

    func forget(_ rowID: String) { rows[rowID] = nil }
  }

  static func build(
    _ rows: [ConversationView.Row], headRowCount: Int, hasGap: Bool, atStart: Bool, hideThinking: Bool,
    models: [ModelOption], streaming: Bool, working: (message: String?, startedAt: Double?)? = nil,
    environment: SegmentEnvironment, cache: Cache = Cache()
  ) -> [ChatSegment] {
    if cache.hideTools != environment.hideTools || cache.reveal != environment.reveal?.url
      || cache.matchID != environment.match?.id {
      cache.matchID = environment.match?.id
      cache.rows.removeAll()
      cache.hideTools = environment.hideTools
      cache.reveal = environment.reveal?.url
    }
    var result: [ChatSegment] = []
    var edgeVersion = Hasher()
    edgeVersion.combine(atStart)
    edgeVersion.combine(rows.isEmpty)
    result.append(
      ChatSegment(id: edgeID, rowID: edgeID, kind: .edge(atStart: atStart), spacing: 0, version: edgeVersion.finalize()))
    for (rowIndex, row) in rows.enumerated() {
      if hasGap && rowIndex == headRowCount {
        result.append(ChatSegment(id: gapID, rowID: gapID, kind: .gap, spacing: 18, version: 1))
      }
      if let cached = cache.rows[row.id], cached.streaming == streaming, cached.hideThinking == hideThinking,
        cached.item == row.item, cached.assistants == row.assistants, cached.models == models,
        cached.running == (streaming && rowIndex == rows.count - 1)
      {
        result += cached.segments
        continue
      }
      let start = result.count
      let running = streaming && rowIndex == rows.count - 1
      appendRow(row, hideThinking: hideThinking, models: models, streaming: streaming, running: running,
                environment: environment, cache: cache, to: &result)
      cache.rows[row.id] = Cache.Row(
        item: row.item, assistants: row.assistants, hideThinking: hideThinking, models: models, streaming: streaming,
        running: running, segments: Array(result[start...]))
    }
    if let working, working.message != nil || !result.contains(where: \.liveSteps) {
      let afterTurn = rows.last?.assistants.isEmpty == false
      var hasher = Hasher()
      hasher.combine(working.message)
      hasher.combine(working.startedAt)
      result.append(
        ChatSegment(
          id: workingID, rowID: workingID, kind: .working(message: working.message, startedAt: working.startedAt),
          spacing: afterTurn ? Shape.block.gap(before: .line) : Shape.lineAfterMessage, version: hasher.finalize()))
      if working.message == nil { result[result.count - 1].heightClass = "working" }
    }
    return withUniqueIDs(result)
  }

  private static func withUniqueIDs(_ segments: [ChatSegment]) -> [ChatSegment] {
    var seen = Set<String>(minimumCapacity: segments.count)
    var result = segments
    for i in result.indices where !seen.insert(result[i].id).inserted {
      result[i].id = "\(result[i].rowID)|\(result[i].id)"
      seen.insert(result[i].id)
    }
    return result
  }

  private enum Shape {
    case line, block
    static let lineAfterMessage: CGFloat = 13
    static let blockAfterMessage: CGFloat = 18

    func gap(before next: Shape) -> CGFloat {
      switch (self, next) {
      case (.line, .line): 0
      case (.block, .block): 16
      default: 8
      }
    }
  }

  private static func shape(_ part: TurnPart, hideThinking: Bool) -> Shape {
    switch part {
    case .steps, .body: return .line
    case .entry(let entry, _):
      switch entry.block {
      case .tool(let tool): return ["ask_user", "show"].contains(tool.name) ? .block : .line
      case .thinking: return hideThinking ? .line : .block
      default: return .block
      }
    }
  }

  private static func shows(_ entry: TurnEntry, hideTools: Bool) -> Bool {
    guard hideTools, let tool = entry.tool else { return true }
    return tool.name == "ask_user" || (tool.name == "job_start" && JobStartCard.isLive(tool))
  }

  private static func appendRow(
    _ row: ConversationView.Row, hideThinking: Bool, models: [ModelOption], streaming: Bool, running: Bool,
    environment: SegmentEnvironment, cache: Cache, to result: inout [ChatSegment]
  ) {
    if row.assistants.isEmpty {
      var hasher = Hasher()
      if case .user(let user) = row.item {
        hasher.combine(user.text.utf8.count)
        hasher.combine(user.images?.count ?? 0)
        hasher.combine(user.queued)
        hasher.combine(user.receivedAt)
      }
      hasher.combine(streaming)
      var segment = ChatSegment(
        id: row.id, rowID: row.id, kind: .user(row), spacing: Shape.blockAfterMessage, version: hasher.finalize())
      if let match = environment.match, case .user(let user) = row.item, user.itemKey == match.hit.id {
        segment.highlight(match)
      }
      result.append(segment)
      return
    }
    var sections = TurnSection.sections(row.assistants)
    let all = sections.flatMap(\.entries)
    let target = environment.match.flatMap { match in
      all.first { $0.itemKey == match.hit.id && match.matches($0.block) }
        ?? all.first { $0.itemKey == match.hit.id }
    }
    let revealed = environment.reveal == nil
      ? nil : all.first { entry in entry.tool.map { environment.targets($0.chatImages) } == true }
    func isSought(_ entry: TurnEntry) -> Bool { entry.id == target?.id || entry.id == revealed?.id }
    for index in sections.indices {
      sections[index].entries.removeAll { !isSought($0) && !shows($0, hideTools: environment.hideTools) }
    }
    Diagrams.shared.prefetch(sections.flatMap(\.entries))

    var previous: Shape?
    func add(_ id: String, _ kind: ChatSegment.Kind, _ shape: Shape, version: Int, space: CGFloat? = nil) {
      let gap = previous?.gap(before: shape) ?? (shape == .line ? Shape.lineAfterMessage : Shape.blockAfterMessage)
      result.append(
        ChatSegment(id: id, rowID: row.id, kind: kind, spacing: space ?? gap, version: version))
      previous = shape
    }

    func addText(_ text: TextBlock, entry: TurnEntry) {
      let key = "\(entry.id)|\(text.isError == true)"
      let known = cache.parts[key] ?? []
      var versions: [(part: ChatPart, version: Int)] = []
      let chunks = parts(text.text)
      let match = entry.id == target?.id ? environment.match : nil
      let matchedPart = match.flatMap { chunks.firstIndex(where: $0.matches) } ?? 0
      for (index, part) in chunks.enumerated() {
        let version: Int
        if index < known.count && known[index].part == part {
          version = known[index].version
        } else {
          var hasher = Hasher()
          part.hashVersion(into: &hasher)
          hasher.combine(text.isError)
          version = hasher.finalize()
        }
        versions.append((part, version))
        let kind: ChatSegment.Kind
        var gap: CGFloat? = index == 0 ? nil : 10
        switch part {
        case .blocks(let blocks): kind = .text(blocks: blocks, isError: text.isError == true)
        case .code(let code):
          kind = .code(code)
          if !code.first { gap = 0 }
        case .table(let table):
          kind = .table(table)
          if table.range.lowerBound > 0 { gap = 0 }
        }
        add("\(entry.id)|\(index)", kind, .block, version: version, space: gap)
        if let match, index == matchedPart { result[result.count - 1].highlight(match) }
      }
      cache.parts[key] = versions
    }

    func addEntry(_ entry: TurnEntry, shape: Shape, nested: Bool, body: Bool) {
      if case .text(let text) = entry.block { return addText(text, entry: entry) }
      let inBody = entry.id == revealed?.id && entry.tool?.name != "show" && entry.tool?.images?.isEmpty != false
      if inBody { OpenRows.set("tool:\(entry.id)", open: true) }
      var hasher = Hasher()
      hasher.combine(version(entry, hideThinking: hideThinking))
      hasher.combine(nested)
      let id = body ? "body:\(entry.id)" : inBody ? "revealed:\(entry.id)" : entry.id
      add(id, body ? .body(entry) : .entry(entry), shape, version: hasher.finalize(), space: nested || body ? 0 : nil)
      result[result.count - 1].nested = nested || body
      if !body && isPlainLine(entry) { result[result.count - 1].heightClass = "line" }
      if let match = environment.match, entry.id == target?.id { result[result.count - 1].highlight(match) }
    }

    for (index, section) in sections.enumerated() {
      let last = index == sections.count - 1
      let working = section.working || (running && last && section.kind == .work)
      let sought = section.entries.contains(where: isSought)
      let layout = TurnLayout(
        hideThinking: hideThinking, working: working, keepsParts: cache.unfolded.contains(row.endKey),
        isOpen: { sought || OpenRows.isOpen($0) })
      for part in layout.parts(section) {
        let shape = shape(part, hideThinking: hideThinking)
        switch part {
        case .steps(let group):
          add("steps:\(group.id)", .steps(group), shape, version: version(group))
          result[result.count - 1].heightClass = "steps"
        case .entry(let entry, let nested): addEntry(entry, shape: shape, nested: nested, body: false)
        case .body(let entry): addEntry(entry, shape: shape, nested: true, body: true)
        }
      }
      if last && !working && section.kind != .compaction {
        var hasher = Hasher()
        let copy = section.copyText
        let model = section.modelLabel(models)
        hasher.combine(copy.utf8.count)
        hasher.combine(model)
        hasher.combine(section.endedAt)
        add(
          "footer:\(row.endKey)", .footer(copyText: copy, model: model, endedAt: section.endedAt), .block,
          version: hasher.finalize(), space: 4)
      }
    }
  }

  private static func isPlainLine(_ entry: TurnEntry) -> Bool {
    guard let tool = entry.tool, ToolRenderers.renderer(tool.name)?.card == nil else { return false }
    return tool.images?.isEmpty != false && !OpenRows.isOpen("tool:\(entry.id)")
  }

  private static func version(_ group: StepsGroup) -> Int {
    var hasher = Hasher()
    hasher.combine(group.live)
    hasher.combine(group.open)
    hasher.combine(group.steps.count)
    hasher.combine(group.start)
    hasher.combine(group.end)
    if let current = group.current {
      hasher.combine(current.id)
      hasher.combine(current.streaming)
      if let tool = current.tool {
        hasher.combine(tool.running)
        hasher.combine(tool.isError)
        hasher.combine(ToolLine.summary(tool))
      }
    } else {
      hasher.combine(group.summary)
    }
    return hasher.finalize()
  }

  static let giantCode = 3000
  static let codeLines = 40
  static let giantTable = 30
  static let tableRows = 25

  static func parts(_ text: String) -> [ChatPart] {
    var parts: [ChatPart] = []
    var current: [MarkdownBlock] = []
    var size = 0
    func flush() {
      if !current.isEmpty { parts.append(.blocks(current)) }
      current = []
      size = 0
    }
    for block in MarkdownBlock.blocks(text) {
      if case .code(let language, let code) = block, code.utf8.count > giantCode {
        flush()
        let lines = code.split(separator: "\n", omittingEmptySubsequences: false)
        let columns = lines.reduce(0) { max($0, $1.count) }
        for start in stride(from: 0, to: lines.count, by: codeLines) {
          let end = min(start + codeLines, lines.count)
          parts.append(
            .code(
              ChatPart.Code(
                language: language, code: lines[start..<end].joined(separator: "\n"), whole: code, first: start == 0,
                last: end == lines.count, columns: columns)))
        }
        continue
      }
      if case .table(let header, let alignments, let rows) = block, rows.count > giantTable {
        flush()
        for start in stride(from: 0, to: rows.count, by: tableRows) {
          let end = min(start + tableRows, rows.count)
          parts.append(
            .table(ChatPart.Table(header: header, alignments: alignments, rows: rows, range: start..<end)))
        }
        continue
      }
      let length = length(block)
      if !current.isEmpty && size + length > chunk { flush() }
      current.append(block)
      size += length
    }
    flush()
    return parts
  }

  private static func length(_ block: MarkdownBlock) -> Int {
    switch block {
    case .heading(_, let text), .paragraph(let text), .quote(let text): text.utf8.count
    case .code(_, let code), .diagram(let code): code.utf8.count
    case .listItem(_, _, _, let text): text.utf8.count
    case .table(let header, _, let rows): (header + rows.flatMap { $0 }).reduce(0) { $0 + $1.utf8.count }
    case .rule: 1
    case .image: 200
    }
  }

  private static func version(_ entry: TurnEntry, hideThinking: Bool) -> Int {
    var hasher = Hasher()
    hasher.combine(hideThinking)
    hasher.combine(entry.streaming)
    switch entry.block {
    case .tool(let tool):
      hasher.combine(tool.name)
      hasher.combine(tool.images)
      if tool.name == "ask_user" { hasher.combine(tool.details) }
      hasher.combine(tool.output.utf8.count)
      hasher.combine(tool.running)
      hasher.combine(tool.isError)
    case .thinking(let thinking):
      hasher.combine(thinking.text.utf8.count)
      hasher.combine(thinking.endedAt)
    case .compaction(let block):
      hasher.combine(block.summary.utf8.count)
    default: break
    }
    return hasher.finalize()
  }
}

struct SegmentView: View {
  let segment: ChatSegment
  let hideThinking: Bool
  let centerMessages: Bool
  let streaming: Bool

  var body: some View {
    Group {
      switch segment.kind {
      case .user(let row):
        ConversationRowView(row: row, streaming: streaming)
      case .steps(let group):
        StepsRow(segmentID: segment.id, group: group)
      case .entry(let entry):
        BlockView(entry: entry, hideThinking: hideThinking)
      case .body(let entry):
        StepBody(entry: entry)
      case .text(let blocks, let isError):
        MarkdownBlocksView(blocks: blocks)
          .foregroundStyle(isError ? AnyShapeStyle(.red) : AnyShapeStyle(.primary))
          .textSelection(.enabled)
      case .code(let part):
        CodeBlockView(
          language: part.language, code: part.code,
          part: CodeBlockView.Part(first: part.first, last: part.last, whole: part.whole, columns: part.columns))
          .textSelection(.enabled)
      case .table(let part):
        MarkdownTableView(header: part.header, alignments: part.alignments, rows: part.rows, slice: part.range)
          .frame(maxWidth: .infinity, alignment: .leading)
          .textSelection(.enabled)
      case .footer(let copyText, let model, let endedAt):
        TurnFooter(copyText: copyText, model: model, endedAt: endedAt)
      case .edge(let atStart):
        HistoryEdge(atStart: atStart, hasItems: true)
      case .gap:
        HistoryGap()
      case .working(let message, let startedAt):
        WorkingRow(message: message, startedAt: startedAt)
      }
    }
    .frame(maxWidth: .infinity, alignment: .leading)
    .modifier(NestedRail(active: segment.nested))
    .padding(.horizontal, 16)
    .frame(maxWidth: centerMessages ? 760 : .infinity)
    .frame(maxWidth: .infinity)
  }
}

private struct NestedRail: ViewModifier {
  let active: Bool

  func body(content: Content) -> some View {
    content
      .padding(.leading, active ? 22 : 0)
      .overlay(alignment: .leading) {
        if active { Rectangle().fill(Color(.separator)).frame(width: 1).padding(.leading, 8) }
      }
  }
}

struct SegmentEnvironment {
  var store: ConversationStore?
  var lightbox: Lightbox?
  var openURL: OpenURLAction?
  var openAgentPath: OpenAgentPathAction?
  var openSubagent: OpenAgentPathAction?
  var hideThinking = false
  var hideTools = false
  var centerMessages = false
  var reveal: Lightbox.Reveal?
  var match: ConversationMatch?
  var toggleSteps = StepsToggleAction()

  @MainActor func targets(_ images: [ConversationImage]?) -> Bool {
    guard let reveal else { return false }
    return images?.contains { lightbox?.resolve($0.url) == reveal.url } == true
  }
}

private struct SegmentCell: View {
  let segment: ChatSegment
  let state: ConversationState
  let environment: SegmentEnvironment
  var report: ((CGFloat) -> Void)?

  var body: some View {
    let view = VStack(spacing: 6) {
      if let match = segment.match, match.hit.role == "tool" {
        Text(match.hit.marked(match.query)).font(.caption.monospaced())
          .frame(maxWidth: .infinity, alignment: .leading).padding(.horizontal, 16)
      }
      SegmentView(
        segment: segment, hideThinking: environment.hideThinking, centerMessages: environment.centerMessages,
        streaming: state.streaming)
    }
    .background {
      if segment.match != nil {
        RoundedRectangle(cornerRadius: 12).fill(.yellow.opacity(0.24)).padding(.horizontal, 6).padding(.vertical, -3)
      }
    }
    Group {
      if let report {
        view
          .fixedSize(horizontal: false, vertical: true)
          .onGeometryChange(for: CGFloat.self) { $0.size.height } action: { report($0) }
          .frame(maxHeight: .infinity, alignment: .top)
      } else {
        view
      }
    }
    .modifier(SegmentEnvironmentModifier(environment: environment))
  }
}

private struct SegmentEnvironmentModifier: ViewModifier {
  let environment: SegmentEnvironment

  func body(content: Content) -> some View {
    let base = content
      .environment(environment.lightbox)
      .environment(\.openAgentPath, environment.openAgentPath ?? OpenAgentPathAction())
      .environment(\.openSubagent, environment.openSubagent ?? OpenAgentPathAction())
      .environment(\.toggleSteps, environment.toggleSteps)
    if let store = environment.store {
      if let openURL = environment.openURL {
        base.environment(store).environment(\.openURL, openURL)
      } else {
        base.environment(store)
      }
    } else {
      base
    }
  }
}

@MainActor final class SegmentHeights {
  static let shared = SegmentHeights()

  private struct Entry {
    var version: Int
    var height: CGFloat
  }
  private var cache: [String: Entry] = [:]
  private var sizer: UIHostingController<AnyView>?
  private var sizerTraits: (category: UIContentSizeCategory, scale: CGFloat)?
  private(set) var measureTime: Double = 0
  private(set) var longest: Double = 0
  private(set) var count = 0

  func resetStats() {
    measureTime = 0
    longest = 0
    count = 0
  }

  private static func key(_ id: String, width: CGFloat, size: String) -> String {
    "\(id)|\(Int(width.rounded()))|\(size)"
  }

  func height(_ segment: ChatSegment, width: CGFloat, size: String) -> CGFloat? {
    if let entry = cache[Self.key(segment.id, width: width, size: size)], entry.version == segment.version {
      return entry.height
    }
    return segment.heightClass.flatMap { cache[Self.key($0, width: width, size: size)]?.height }
  }

  func measure(
    _ segment: ChatSegment, width: CGFloat, size: String, state: ConversationState, environment: SegmentEnvironment
  ) -> CGFloat {
    let start = CACurrentMediaTime()
    let content = AnyView(
      SegmentCell(segment: segment, state: state, environment: environment)
        .environment(\.dynamicTypeSize, DynamicTypeSize(sizeCategory) ?? .large))
    let sizer = sizer ?? UIHostingController(rootView: content)
    if sizerTraits?.category != sizeCategory || sizerTraits?.scale != scale {
      sizer.traitOverrides.preferredContentSizeCategory = sizeCategory
      sizer.traitOverrides.displayScale = scale
      sizerTraits = (sizeCategory, scale)
    }
    sizer.rootView = content
    self.sizer = sizer
    let height = pixel(sizer.sizeThatFits(in: CGSize(width: width, height: .greatestFiniteMagnitude)).height)
    let took = CACurrentMediaTime() - start
    if took > 0.03 {
      EngineLog.write(String(format: "slow measure %.1fms h=%.0f %@", took * 1000, height, segment.id))
    }
    measureTime += took
    longest = max(longest, took)
    count += 1
    cache[Self.key(segment.heightClass ?? segment.id, width: width, size: size)] = Entry(
      version: segment.version, height: height)
    return height
  }

  func report(_ segment: ChatSegment, width: CGFloat, size: String, height: CGFloat) -> Bool {
    let key = Self.key(segment.id, width: width, size: size)
    let height = pixel(height)
    if let known = self.height(segment, width: width, size: size), abs(known - height) < 0.01 { return false }
    cache[key] = Entry(version: segment.version, height: height)
    return true
  }

  private func pixel(_ value: CGFloat) -> CGFloat {
    (value * scale).rounded() / scale
  }

  var scale: CGFloat = 3
  var sizeCategory: UIContentSizeCategory = .large
}

struct CollectionConversationList<Bar: View>: View {
  let store: ConversationStore
  let rows: [ConversationView.Row]
  let headRowCount: Int
  let autoScroll: Bool
  let controller: ChatController
  let openPanel: () -> Void
  @ViewBuilder let bar: () -> Bar

  @Environment(\.accessibilityReduceMotion) private var reduceMotion
  @AppStorage("hideThinking") private var hideThinking = false
  @AppStorage("hideToolCalls") private var hideTools = false
  @AppStorage("centerMessages") private var centerMessages = false
  @Environment(Lightbox.self) private var lightbox: Lightbox?
  @Environment(\.openURL) private var openURL
  @Environment(\.openAgentPath) private var openAgentPath
  @Environment(\.openSubagent) private var openSubagent

  var body: some View {
    GeometryReader { proxy in
      ChatRepresentable(
        controller: controller, rows: rows, headRowCount: headRowCount, insets: proxy.safeAreaInsets,
        state: store.state, autoScroll: autoScroll,
        environment: SegmentEnvironment(
          store: store, lightbox: lightbox, openURL: openURL, openAgentPath: openAgentPath,
          openSubagent: openSubagent, hideThinking: hideThinking,
          hideTools: hideTools, centerMessages: centerMessages, reveal: lightbox?.reveal, match: store.searchMatch),
        reduceMotion: reduceMotion
      )
      .ignoresSafeArea(.all, edges: .vertical)
      .accessibilityIdentifier("conversation")
    }
    .safeAreaBar(edge: .bottom, spacing: 0) {
      VStack(spacing: 0) {
        let jump = controller.jumpState
        let streaming = store.state.streaming
        HStack(spacing: 0) {
          if jump.first || jump.previous {
            ChatJumpButton(
              icon: .jumpFirst, label: jump.loadingFirst ? "Jump to first message, loading" : "Jump to first message",
              shown: jump.first, spinning: jump.loadingFirst
            ) { controller.jumpFirst() }
            ChatJumpButton(icon: .jumpPrevious, label: "Jump to your previous message", shown: jump.previous) {
              controller.jump(previous: true)
            }
          }
          ConversationChips(controller: controller, openPanel: openPanel)
            .padding(.horizontal, 6)
            .frame(maxWidth: .infinity)
          if jump.next || !jump.atBottom {
            ChatJumpButton(icon: .jumpNext, label: "Jump to your next message", shown: jump.next) {
              controller.jump(previous: false)
            }
            ChatJumpButton(
              icon: .jumpEnd,
              label: streaming && !jump.atBottom
                ? "Jump to latest message, response is streaming" : "Jump to latest message",
              shown: !jump.atBottom, spinning: streaming && !jump.atBottom
            ) { controller.jumpLatest() }
          }
        }
        .frame(height: 48)
        .padding(.horizontal, 10)
        .frame(maxWidth: centerMessages ? 760 : .infinity)
        .animation(.easeInOut(duration: 0.2), value: jump.values)
        bar()
      }
    }
    .onChange(of: ConversationView.lastUserRowKey(store.state.shown)) { old, new in
      guard let new, new != old, let sent = store.lastSendAt, Date.now.timeIntervalSince(sent) < 5 else { return }
      controller.pin(ConversationView.lastUserRowID(store.state.shown) ?? new)
    }
  }
}

private struct ChatRepresentable: UIViewRepresentable {
  let controller: ChatController
  let rows: [ConversationView.Row]
  let headRowCount: Int
  let insets: EdgeInsets
  let state: ConversationState
  let autoScroll: Bool
  let environment: SegmentEnvironment
  let reduceMotion: Bool

  func makeUIView(context: Context) -> ChatCollectionView {
    controller.make()
  }

  func updateUIView(_ view: ChatCollectionView, context: Context) {
    controller.reduceMotion = reduceMotion
    controller.autoScroll = autoScroll
    let transaction = context.transaction
    let animate: ((@escaping () -> Void) -> Void)? =
      transaction.animation != nil && !transaction.disablesAnimations
      ? { changes in context.animate(changes: changes) } : nil
    controller.update(
      rows: rows, headRowCount: headRowCount, state: state, environment: environment, insets: insets,
      animate: animate)
  }
}

final class ChatCollectionView: UICollectionView {
  var cause: String?
  private(set) var unowned = 0
  var settingOffset = false
  var ruleTarget: CGFloat?
  var onChange: ((CGFloat, CGFloat, String) -> Void)?

  var onResize: ((Bool) -> Void)?
  var onHeightChange: (() -> Void)?
  var onFrameWillChange: (() -> Void)?
  private var laidWidth: CGFloat = 0
  private var laidHeight: CGFloat = 0
  private var inLayout = false
  private var systemScrollUntil: CFTimeInterval = 0

  var resizePending: Bool {
    sizeChanged || (laidWidth > 0 && abs(bounds.width - laidWidth) > 0.5)
      || (laidHeight > 0 && abs(bounds.height - laidHeight) > 0.5)
  }

  private var sizeChanged = false

  override var frame: CGRect {
    get { super.frame }
    set {
      if newValue.size != super.frame.size { onFrameWillChange?() }
      let outer = cause
      cause = outer ?? "frame"
      super.frame = newValue
      cause = outer
    }
  }

  override init(frame: CGRect, collectionViewLayout layout: UICollectionViewLayout) {
    super.init(frame: frame, collectionViewLayout: layout)
    registerForTraitChanges([UITraitPreferredContentSizeCategory.self]) { (view: ChatCollectionView, _) in
      view.sizeChanged = true
      view.setNeedsLayout()
    }
  }

  required init?(coder: NSCoder) { fatalError("init(coder:) is not used") }

  override func layoutSubviews() {
    inLayout = true
    defer { inLayout = false }
    let resized = (laidWidth > 0 && abs(bounds.width - laidWidth) > 0.5) || sizeChanged
    let heightChanged = laidHeight > 0 && abs(bounds.height - laidHeight) > 0.5
    laidWidth = bounds.width
    laidHeight = bounds.height
    sizeChanged = false
    if resized { onResize?(true) }
    super.layoutSubviews()
    if resized {
      onResize?(false)
    } else if heightChanged {
      onHeightChange?()
    }
  }

  override var contentOffset: CGPoint {
    get { super.contentOffset }
    set {
      let old = super.contentOffset.y
      super.contentOffset = newValue
      changed(from: old, to: newValue.y)
    }
  }

  private static func stack() -> String {
    Thread.callStackSymbols.dropFirst(2).prefix(16).map { line in
      line.split(separator: " ", omittingEmptySubsequences: true).dropFirst(3).dropLast(2).joined(separator: " ")
    }.joined(separator: " < ")
  }

  override func setContentOffset(_ contentOffset: CGPoint, animated: Bool) {
    if animated, EngineLog.enabled {
      EngineLog.write(String(format: "ANIMATED setContentOffset to %.1f, set at once, by %@", contentOffset.y, Self.stack()))
    }
    if animated && cause == nil && !inLayout && !isTracking {
      systemScrollUntil = CACurrentMediaTime() + 0.6
      if EngineLog.enabled {
        EngineLog.write(String(format: "system scroll to %.1f, animated", contentOffset.y))
      }
      super.setContentOffset(contentOffset, animated: true)
      return
    }
    let outer = cause
    if animated { cause = outer ?? "uikit-animated" }
    super.setContentOffset(contentOffset, animated: false)
    cause = outer
  }

  override func scrollRectToVisible(_ rect: CGRect, animated: Bool) {
    if EngineLog.enabled {
      EngineLog.write(String(format: "scrollRectToVisible y=%.1f h=%.1f animated=%@ by %@", rect.minY, rect.height, animated ? "yes" : "no", Self.stack()))
    }
    super.scrollRectToVisible(rect, animated: animated)
  }

  override func scrollToItem(at indexPath: IndexPath, at position: UICollectionView.ScrollPosition, animated: Bool) {
    if EngineLog.enabled {
      EngineLog.write("scrollToItem \(indexPath.item) animated=\(animated) by \(Self.stack())")
    }
    super.scrollToItem(at: indexPath, at: position, animated: animated)
  }

  private func changed(from old: CGFloat, to new: CGFloat) {
    guard abs(new - old) > 0.01, EngineLog.enabled else { return }
    let reason: String
    if let cause {
      reason =
        settingOffset
        ? cause
        : ruleTarget.map { abs($0 - new) < 0.5 } == true ? "\(cause) via layout" : "uikit-clamp in \(cause)"
    } else if isTracking || isDecelerating || isDragging {
      reason = "user"
    } else if CACurrentMediaTime() < systemScrollUntil {
      reason = "system"
    } else {
      unowned += 1
      reason = "UNOWNED " + Self.stack()
    }
    onChange?(old, new, reason)
  }
}

@MainActor final class ChatController: NSObject, UICollectionViewDataSource, UICollectionViewDelegate,
  UIGestureRecognizerDelegate
{
  private(set) var view: ChatCollectionView!
  private let layout = ChatLayout()
  private let heights = SegmentHeights.shared
  private var segments: [ChatSegment] = []
  private var index: [String: Int] = [:]
  private var rows: [ConversationView.Row] = []
  private var state = ConversationState()
  private var environment = SegmentEnvironment()
  var reduceMotion = false

  private(set) var laidFrom = 0
  private(set) var tops: [CGFloat] = []
  private(set) var sizes: [CGFloat] = []
  private(set) var contentHeight: CGFloat = 0
  private var naturalHeight: CGFloat = 0
  private var keptOffset: CGFloat?

  enum Hold: Equatable {
    case end
    case pinned(String)
    case free
  }
  private var hold: Hold = .end
  var autoScroll = false
  private(set) var opened = false
  private var openedAt: CFTimeInterval = 0
  private var fillTask: Task<Void, Never>?
  private var roomFor: String?
  private var jumpTarget: String?
  private var shownMatch: UUID?
  private var dragged = false

  static let gap: CGFloat = 38
  static let edge: CGFloat = 16

  func make() -> ChatCollectionView {
    if let view { return view }
    let view = ChatCollectionView(frame: .zero, collectionViewLayout: layout)
    view.dataSource = self
    view.delegate = self
    view.backgroundColor = .clear
    view.contentInsetAdjustmentBehavior = .never
    view.keyboardDismissMode = .interactive
    view.alwaysBounceVertical = true
    for edge in [view.topEdgeEffect, view.bottomEdgeEffect, view.leftEdgeEffect, view.rightEdgeEffect] {
      edge.style = .soft
    }
    #if DEBUG
      view.topEdgeEffect.isHidden = UserDefaults.standard.bool(forKey: "noTopEdge")
    #endif
    let tap = UITapGestureRecognizer(target: self, action: #selector(tapped))
    tap.cancelsTouchesInView = false
    tap.delegate = self
    view.addGestureRecognizer(tap)
    view.selfSizingInvalidation = .disabled
    view.register(UICollectionViewCell.self, forCellWithReuseIdentifier: "segment")
    view.onChange = { old, new, reason in
      EngineLog.write(String(format: "offset %.1f -> %.1f %@", old, new, reason))
    }
    layout.controller = self
    view.onResize = { [weak self] before in self?.resized(before: before) }
    view.onFrameWillChange = { [weak self] in
      guard let self, self.frameAnchor == nil else { return }
      self.frameAnchor = self.anchor()
    }
    view.onHeightChange = { [weak self] in self?.heightChanged() }
    self.view = view
    #if DEBUG
      NotificationCenter.default.addObserver(forName: .engineJump, object: nil, queue: .main) { [weak self] note in
        let step = note.object as? String
        MainActor.assumeIsolated { self?.debugScroll(step) }
      }
    #endif
    return view
  }

  #if DEBUG
    private func debugScroll(_ step: String?) {
      let y: CGFloat
      switch step {
      case "top":
        guard let first = frame(segments[laidFrom].id) else { return }
        y = first.minY - view.contentInset.top
      case "gap":
        guard let gap = frame(ChatSegments.gapID) else { return }
        y = gap.minY - view.contentInset.top - visibleHeight * 0.75
      case "drag", "drag-down":
        let target = clamp(view.contentOffset.y + (step == "drag" ? -1.5 : 1.5) * visibleHeight)
        hold = .free
        glideTarget = { target }
        startGlide()
        EngineLog.write(String(format: "debug %@ to %.1f", step ?? "", target))
        return
      default: return
      }
      hold = .free
      view.cause = "user"
      setOffset(y)
      view.cause = nil
      scrollViewDidScroll(view)
      EngineLog.write(String(format: "debug scroll %@ to %.1f", step ?? "", y))
    }
  #endif

  private var width: CGFloat { view.bounds.width }
  private var sizeKey: String {
    heights.scale = view.traitCollection.displayScale
    heights.sizeCategory = view.traitCollection.preferredContentSizeCategory
    return view.traitCollection.preferredContentSizeCategory.rawValue
  }

  private func exact(_ index: Int) -> CGFloat? {
    heights.height(segments[index], width: width, size: sizeKey)
  }

  @discardableResult
  private func measure(_ index: Int) -> CGFloat {
    exact(index)
      ?? heights.measure(segments[index], width: width, size: sizeKey, state: state, environment: environment)
  }

  private func layRowsAbove(filling: Bool) {
    guard view.bounds.width > 0, laidFrom > 0 else { return }
    var below: CGFloat = 0
    var i = laidFrom
    while filling, i < segments.count, below < view.bounds.height {
      below += measure(i) + segments[i].spacing
      i += 1
    }
    while laidFrom > 0, exact(laidFrom - 1) != nil || (filling && below < view.bounds.height) {
      below += measure(laidFrom - 1) + segments[laidFrom - 1].spacing
      laidFrom -= 1
    }
  }

  private func computeFrames() {
    tops = Array(repeating: 0, count: segments.count)
    sizes = Array(repeating: 0, count: segments.count)
    var y = Self.edge
    for index in laidFrom..<segments.count {
      if index > laidFrom { y += segments[index].spacing }
      tops[index] = y
      sizes[index] = measure(index)
      y += sizes[index]
    }
    naturalHeight = y + Self.edge + room
    fitContent()
  }

  private func fitContent() {
    if let kept = keptOffset, offset(endingAt: naturalHeight) >= kept { keptOffset = nil }
    contentHeight = max(
      naturalHeight, keptOffset.map { $0 + view.bounds.height - view.contentInset.bottom } ?? 0)
  }

  func frame(_ id: String) -> CGRect? {
    guard let i = index[id], i >= laidFrom, i < tops.count else { return nil }
    return CGRect(x: 0, y: tops[i], width: width, height: sizes[i])
  }

  func frame(at i: Int) -> CGRect {
    guard i >= laidFrom, i < tops.count, i < sizes.count else { return .zero }
    return CGRect(x: 0, y: tops[i], width: width, height: sizes[i])
  }

  var count: Int { segments.count }

  private var room: CGFloat {
    guard let id = roomFor, let i = index[id], i >= laidFrom, i < tops.count, tops[i] > 0 else { return 0 }
    let lastBottom = tops[segments.count - 1] + sizes[segments.count - 1]
    let used = lastBottom - tops[i] + Self.edge
    return max(0, visibleHeight - Self.gap - used)
  }

  private var visibleHeight: CGFloat { view.bounds.height - view.contentInset.top - view.contentInset.bottom }

  private var maxOffset: CGFloat { offset(endingAt: contentHeight) }

  private func offset(endingAt height: CGFloat) -> CGFloat {
    max(-view.contentInset.top, height + view.contentInset.bottom - view.bounds.height)
  }

  private struct Anchor {
    struct Place {
      var id: String
      var rowID: String
      var top: CGFloat
    }
    var places: [Place]
    var rowFirstID: String
    var rowTop: CGFloat

    var id: String { places[0].id }
    var top: CGFloat { places[0].top }

    func survivor(_ exists: (String) -> Bool) -> Place? {
      guard let gone = places.lastIndex(where: { !exists($0.id) }) else { return places[0] }
      return places[(gone + 1)...].first ?? places[..<gone].first { exists($0.id) }
    }
  }

  private func anchor() -> Anchor? {
    guard opened, tops.count == segments.count, laidFrom < segments.count else { return nil }
    let line = view.contentOffset.y + view.contentInset.top
    let end = view.contentOffset.y + view.bounds.height - view.contentInset.bottom
    guard let i = (laidFrom..<segments.count).first(where: { tops[$0] + sizes[$0] > line }) else { return nil }
    var first = i
    while first > laidFrom && segments[first - 1].rowID == segments[i].rowID { first -= 1 }
    var places: [Anchor.Place] = []
    for j in i..<segments.count where j == i || (tops[j] < end && !Self.isTail(segments[j])) {
      places.append(Anchor.Place(id: segments[j].id, rowID: segments[j].rowID, top: tops[j] - view.contentOffset.y))
      if tops[j] >= end { break }
    }
    return Anchor(places: places, rowFirstID: segments[first].id, rowTop: tops[first] - view.contentOffset.y)
  }

  private static func isTail(_ segment: ChatSegment) -> Bool {
    switch segment.kind {
    case .working, .footer: true
    default: false
    }
  }

  private func anchor(on id: String) -> Anchor? {
    guard let i = index[id], i >= laidFrom, i < tops.count else { return nil }
    let top = tops[i] - view.contentOffset.y
    return Anchor(places: [Anchor.Place(id: id, rowID: segments[i].rowID, top: top)], rowFirstID: id, rowTop: top)
  }

  private func ruleTarget(_ anchor: Anchor?) -> (CGFloat, String)? {
    switch hold {
    case .end:
      return (maxOffset, "rule:end")
    case .pinned(var id):
      if frame(id) == nil, let last = lastUser(before: segments.count) {
        if last == pinPrevious {
          hold = .end
          roomFor = nil
          return (maxOffset, "rule:end-after-failed-send")
        }
        id = last
        hold = .pinned(id)
        if roomFor != nil { roomFor = id }
      }
      guard let frame = frame(id) else { return nil }
      let pinned = clamp(frame.minY - view.contentInset.top - Self.gap)
      if autoScroll && maxOffset > pinned + 0.5 {
        hold = .end
        return (maxOffset, "rule:end-after-pin")
      }
      return (pinned, "rule:pinned")
    case .free:
      guard let anchor else { return nil }
      if let place = anchor.survivor({ self.frame($0) != nil }), let frame = frame(place.id) {
        return (clamp(frame.minY - place.top), "rule:keep-first-visible")
      }
      guard let frame = frame(anchor.rowFirstID) else { return nil }
      return (clamp(frame.minY - anchor.rowTop), "rule:keep-first-visible-row")
    }
  }

  private func clamp(_ y: CGFloat) -> CGFloat { min(max(y, -view.contentInset.top), maxOffset) }

  private(set) var pendingTarget: CGFloat?

  enum ItemChanges {
    case none
    case reload
    case difference(removed: [IndexPath], inserted: [IndexPath])
  }

  private var passDepth = 0
  private var passAgainReload = false
  private var heightPassScheduled = false

  private func applyLayout(
    reason: String, anchor before: Anchor?, reload: Bool, changed: [IndexPath] = [], items: ItemChanges? = nil,
    motion: Motion? = nil
  ) {
    if passDepth > 0 {
      var itemsChanged = reload || !changed.isEmpty
      if let items, case .none = items {} else if items != nil { itemsChanged = true }
      if itemsChanged { passAgainReload = true }
      scheduleHeightPass()
      return
    }
    passDepth += 1
    defer { passDepth -= 1 }
    UIView.performWithoutAnimation {
      applyLayoutNow(reason: reason, anchor: before, items: items ?? (reload ? .reload : .none), changed: changed, motion: motion)
    }
  }

  private func applyLayoutNow(reason: String, anchor before: Anchor?, items: ItemChanges, changed: [IndexPath], motion: Motion?) {
    var mark = CACurrentMediaTime()
    computeFrames()
    if motion?.holdsRow == true, let before, let frame = frame(before.id) {
      hold = .free
      keptOffset = frame.minY - before.top
      fitContent()
    }
    StreamProbe.shared.add("frames+measure", since: mark)
    mark = CACurrentMediaTime()
    defer {
      let name: String
      switch items {
      case .reload: name = "reload+offset"
      case .difference: name = "insert+offset"
      case .none: name = "reconfigure+offset"
      }
      StreamProbe.shared.add(name, since: mark)
    }
    let target = glideLink == nil ? ruleTarget(before) : nil
    pendingTarget = target?.0
    view.ruleTarget = target?.0
    let outer = (cause: view.cause, target: view.ruleTarget)
    let cause = target.map { "\(reason) \($0.1)" } ?? "\(reason) layout"
    view.cause = cause
    switch items {
    case .reload:
      view.reloadData()
    case .difference(let removed, let inserted):
      view.performBatchUpdates {
        view.deleteItems(at: removed)
        view.insertItems(at: inserted)
      }
      if !changed.isEmpty { view.reconfigureItems(at: changed) }
    case .none:
      if !changed.isEmpty { view.reconfigureItems(at: changed) }
    }
    layout.invalidateLayout()
    view.layoutIfNeeded()
    view.cause = cause
    view.ruleTarget = target?.0
    pendingTarget = target?.0
    if let target {
      setOffset(target.0)
    } else if glideLink != nil, let before, let frame = frame(before.id) {
      let delta = (frame.minY - before.top) - view.contentOffset.y
      glideFrom += delta
      setOffset(view.contentOffset.y + delta)
    }
    view.cause = outer.cause
    view.ruleTarget = outer.target
    pendingTarget = outer.target
    if let motion { slide(from: motion.places) }
    updateJumpState()
  }

  private struct Motion {
    var places: [String: CGFloat]
    var holdsRow: Bool
  }

  private func places(_ shown: [ChatSegment]) -> [String: CGFloat] {
    guard tops.count == shown.count else { return [:] }
    return Dictionary(
      (laidFrom..<shown.count).map { (shown[$0].id, tops[$0] - view.contentOffset.y) },
      uniquingKeysWith: { first, _ in first })
  }

  private func slide(from places: [String: CGFloat]) {
    guard !reduceMotion else { return }
    for cell in view.visibleCells {
      guard let item = view.indexPath(for: cell)?.item, segments.indices.contains(item) else { continue }
      let motion: CABasicAnimation
      if let before = places[segments[item].id] {
        let distance = before - (tops[item] - view.contentOffset.y)
        guard abs(distance) > 0.5 else { continue }
        motion = CABasicAnimation(keyPath: "transform.translation.y")
        motion.fromValue = min(max(distance, -view.bounds.height), view.bounds.height)
        motion.toValue = 0
        motion.isAdditive = true
      } else {
        motion = CABasicAnimation(keyPath: "opacity")
        motion.fromValue = 0
        motion.toValue = 1
      }
      motion.duration = 0.22
      motion.timingFunction = CAMediaTimingFunction(name: .easeInEaseOut)
      cell.layer.add(motion, forKey: "smith.slide")
    }
  }

  private func toggleSteps(_ id: String) {
    guard let i = index[id], case .steps(let group) = segments[i].kind, let row = anchor(on: id) else { return }
    for key in group.openKeys { OpenRows.set(key, open: !group.open) }
    if let single = group.single { OpenRows.set("tool:\(single.id)", open: !group.open) }
    buildCache.forget(segments[i].rowID)
    let motion = Motion(places: places(segments), holdsRow: true)
    let change = replaceSegments()
    applyLayout(
      reason: "fold", anchor: row, reload: false, changed: change.changed, items: change.items, motion: motion)
    if laidFrom > 0 { fill() }
  }

  private func foldReadParts() {
    guard !buildCache.unfolded.isEmpty, glideLink == nil, let before = anchor() else { return }
    let shown = Set(before.places.map(\.rowID))
    let away = rows.filter { buildCache.unfolded.contains($0.endKey) && !shown.contains($0.id) }
    for row in away {
      buildCache.unfolded.remove(row.endKey)
      buildCache.forget(row.id)
    }
    guard !away.isEmpty else { return }
    let change = replaceSegments()
    applyLayout(reason: "fold-read", anchor: before, reload: false, changed: change.changed, items: change.items)
  }

  private func replaceSegments() -> (items: ItemChanges, changed: [IndexPath]) {
    let old = segments
    let oldLaidFrom = laidFrom
    let oldLaid = old.indices.dropFirst(laidFrom).lazy.filter { old[$0].id != ChatSegments.edgeID }.map { old[$0].id }
    segments = buildSegments()
    index = Dictionary(segments.enumerated().map { ($1.id, $0) }, uniquingKeysWith: { first, _ in first })
    waitingCards = segments.compactMap { segment in segment.waitingCard.map { (segment.id, $0) } }
    guard opened else { return (.reload, []) }
    laidFrom = oldLaid.compactMap { self.index[$0] }.first ?? 0
    layRowsAbove(filling: oldLaidFrom == 0)
    if old.count != segments.count || oldLaidFrom != laidFrom {
      EngineLog.write("update segments=\(old.count)->\(segments.count) laidFrom=\(oldLaidFrom)->\(laidFrom) atStart=\(state.atStart) gap=\(state.hasGap)"
      )
    }
    return changes(from: old)
  }

  private func changes(from old: [ChatSegment]) -> (items: ItemChanges, changed: [IndexPath]) {
    let oldIDs = old.map(\.id)
    let newIDs = segments.map(\.id)
    var items = ItemChanges.none
    if oldIDs != newIDs {
      let difference = newIDs.difference(from: oldIDs)
      if difference.count <= 1000 {
        var removed: [IndexPath] = []
        var inserted: [IndexPath] = []
        for change in difference {
          switch change {
          case .remove(let offset, _, _): removed.append(IndexPath(item: offset, section: 0))
          case .insert(let offset, _, _): inserted.append(IndexPath(item: offset, section: 0))
          }
        }
        items = .difference(removed: removed, inserted: inserted)
      } else {
        return (.reload, [])
      }
    }
    let oldVersions = Dictionary(old.map { ($0.id, $0.version) }, uniquingKeysWith: { first, _ in first })
    let changed = segments.indices.filter { i in
      oldVersions[segments[i].id].map { $0 != segments[i].version } ?? false
    }.map { IndexPath(item: $0, section: 0) }
    return (items, changed)
  }

  private func buildSegments() -> [ChatSegment] {
    let start = CACurrentMediaTime()
    defer { StreamProbe.shared.add("build", since: start) }
    let headReady = state.head.isEmpty || headRowCount > 0
    let message = state.compacting ? "Compacting…" : state.specialWorkingMessage
    let shows = state.streaming && (state.compacting || !state.waitsForAnswer)
    var built = ChatSegments.build(
      rows, headRowCount: headRowCount, hasGap: headReady && state.hasGap, atStart: headReady && state.atStart,
      hideThinking: environment.hideThinking, models: state.availableModels, streaming: state.streaming,
      working: shows ? (message, state.compacting ? state.compactionStartedAt : nil) : nil,
      environment: environment, cache: buildCache)
    if environment.centerMessages {
      for i in built.indices { built[i].version = ~built[i].version }
    }
    return built
  }

  private func animateInsets(_ insets: UIEdgeInsets, anchor before: Anchor?, animate: (@escaping () -> Void) -> Void) {
    var target: (CGFloat, String)?
    animate { [self] in
      view.cause = "keyboard"
      view.contentInset = insets
      view.verticalScrollIndicatorInsets = insets
      target = ruleTarget(before)
      view.cause = target.map { "keyboard \($0.1)" } ?? "keyboard"
      if let target, abs(target.0 - view.contentOffset.y) > 0.25 {
        view.settingOffset = true
        view.contentOffset = CGPoint(x: 0, y: target.0)
        view.settingOffset = false
      }
      view.cause = nil
    }
    pendingTarget = target?.0
    view.ruleTarget = target?.0
    UIView.performWithoutAnimation {
      view.cause = "keyboard layout"
      view.layoutIfNeeded()
      if let target, abs(view.contentOffset.y - target.0) > 0.5 {
        setOffset(target.0)
      }
      view.cause = nil
    }
    pendingTarget = nil
    view.ruleTarget = nil
    EngineLog.write(String(
        format: "keyboard insets bottom=%.1f offset=%.1f animated=%.3fs", insets.bottom, view.contentOffset.y,
        UIView.inheritedAnimationDuration))
    updateJumpState()
  }

  private func setOffset(_ y: CGFloat) {
    guard abs(y - view.contentOffset.y) > 0.25 else { return }
    view.settingOffset = true
    defer { view.settingOffset = false }
    if view.isTracking || view.isDecelerating {
      view.contentOffset = CGPoint(x: 0, y: y)
    } else {
      view.setContentOffset(CGPoint(x: 0, y: y), animated: false)
    }
    view.layoutIfNeeded()
  }

  private func folds(_ before: Anchor, from old: [ChatSegment]) -> Bool {
    let gone = Set(before.places.filter { index[$0.id] == nil }.map(\.rowID))
    return !gone.isEmpty && rows.contains { gone.contains($0.id) && !$0.assistants.isEmpty }
  }

  private var headRowCount = 0
  private var waitingCards: [(id: String, card: ChatJumpState.WaitingCard)] = []
  private let buildCache = ChatSegments.Cache()
  private static let streamInterval: CFTimeInterval = 0.1
  private var lastApplied: CFTimeInterval = 0
  private var deferred:
    (
      rows: [ConversationView.Row], headRowCount: Int, state: ConversationState, environment: SegmentEnvironment,
      insets: EdgeInsets
    )?
  private var deferredTask: Task<Void, Never>?

  func update(
    rows newRows: [ConversationView.Row], headRowCount: Int, state newState: ConversationState,
    environment newEnvironment: SegmentEnvironment, insets: EdgeInsets,
    animate: ((@escaping () -> Void) -> Void)? = nil
  ) {
    guard view != nil else { return }
    let now = CACurrentMediaTime()
    let sameRows = rows.count == newRows.count && rows.last?.id == newRows.last?.id
    let insetsSame =
      abs(view.contentInset.top - insets.top) <= 0.5 && abs(view.contentInset.bottom - insets.bottom) <= 0.5
    if opened && newState.streaming && state.streaming && sameRows && insetsSame && pendingPin == nil
      && now - lastApplied < Self.streamInterval
    {
      deferred = (newRows, headRowCount, newState, newEnvironment, insets)
      if deferredTask == nil {
        let wait = lastApplied + Self.streamInterval - now
        deferredTask = Task { @MainActor [weak self] in
          try? await Task.sleep(for: .seconds(wait))
          guard let self else { return }
          self.deferredTask = nil
          if let next = self.deferred {
            self.deferred = nil
            self.update(
              rows: next.rows, headRowCount: next.headRowCount, state: next.state, environment: next.environment,
              insets: next.insets)
          }
        }
      }
      return
    }
    deferred = nil
    lastApplied = now
    let updateStart = CACurrentMediaTime()
    defer { if newState.streaming || StreamProbe.shared.running { StreamProbe.shared.update(CACurrentMediaTime() - updateStart) } }
    if newState.streaming != state.streaming {
      if newState.streaming { StreamProbe.shared.begin(autoScroll ? "autoScroll=on" : "autoScroll=off") } else {
        StreamProbe.shared.end()
      }
    }
    let before = anchor()
    let oldLaidFrom = laidFrom
    rows = newRows
    state = newState
    let revealChanged = environment.reveal?.id != newEnvironment.reveal?.id
    environment = newEnvironment
    environment.toggleSteps = StepsToggleAction { [weak self] id in self?.toggleSteps(id) }
    self.headRowCount = headRowCount
    let headReady = newState.head.isEmpty || headRowCount > 0
    let old = segments
    let oldPlaces = { self.places(old) }
    var change = replaceSegments()
    var motion: Motion?
    if opened, let before, folds(before, from: old) {
      motion = Motion(places: oldPlaces(), holdsRow: false)
      if let place = before.survivor({ self.index[$0] != nil }), let gone = before.places.last(where: { index[$0.id] == nil }),
        place.top > gone.top
      {
        if case .pinned = hold { hold = .free }
      } else {
        let gone = Set(before.places.filter { index[$0.id] == nil }.map(\.rowID))
        buildCache.unfolded.formUnion(rows.filter { gone.contains($0.id) }.map(\.endKey))
        gone.forEach(buildCache.forget)
        segments = buildSegments()
        index = Dictionary(segments.enumerated().map { ($1.id, $0) }, uniquingKeysWith: { first, _ in first })
        laidFrom = old.lazy.dropFirst(oldLaidFrom).compactMap { $0.id == ChatSegments.edgeID ? nil : self.index[$0.id] }.first ?? 0
        change = changes(from: old)
        motion = nil
      }
    }
    stops = ConversationView.jumpStops(newRows)
    guard view.bounds.width > 0 else { return }
    defer {
      if revealChanged, let reveal = environment.reveal { showInChat(reveal.url) }
      if let match = environment.match, match.id != shownMatch,
        let segment = segments.first(where: { $0.match?.id == match.id }) {
        shownMatch = match.id
        showSegment(segment)
      }
    }
    let insetsChanged =
      abs(view.contentInset.top - insets.top) > 0.5 || abs(view.contentInset.bottom - insets.bottom) > 0.5
    let newInsets = UIEdgeInsets(top: insets.top, left: 0, bottom: insets.bottom, right: 0)
    let inKeyboardBlock = UIView.inheritedAnimationDuration > 0
    let animate: ((@escaping () -> Void) -> Void)? = inKeyboardBlock ? { $0() } : animate
    let animatesInsets =
      insetsChanged && animate != nil && opened && glideLink == nil && !view.isTracking && !view.resizePending
    if insetsChanged && !animatesInsets {
      view.cause = "insets"
      UIView.performWithoutAnimation {
        view.contentInset = newInsets
        view.verticalScrollIndicatorInsets = newInsets
      }
      view.cause = nil
    }
    if !opened {
      guard !segments.isEmpty else { return }
      open()
      return
    }
    let items = change.items
    let changed = change.changed
    let follows = autoScroll || insetsChanged
    var changesRows = !changed.isEmpty
    if case .none = items {} else { changesRows = true }
    if hold == .end && !follows && changesRows { hold = .free }
    if animatesInsets, let animate, case .none = items, changed.isEmpty {
      animateInsets(newInsets, anchor: before, animate: animate)
    } else {
      if animatesInsets {
        view.cause = "insets"
        UIView.performWithoutAnimation {
          view.contentInset = newInsets
          view.verticalScrollIndicatorInsets = newInsets
        }
        view.cause = nil
      }
      applyLayout(
        reason: insetsChanged ? "insets" : "update", anchor: before, reload: false, changed: changed, items: items,
        motion: motion)
    }
    if hold == .free && !follows && !dragged && glideLink == nil && view.contentOffset.y >= maxOffset - 0.5 {
      hold = .end
    }
    if laidFrom > 0 { fill() }
    if let id = pendingPin, frame(id) != nil { pin(id) }
    if pendingFirst && newState.atStart && headReady {
      pendingFirst = false
      glideToTop()
    }
    loadHistoryIfNear()
  }

  private func open() {
    openedAt = CACurrentMediaTime()
    heights.resetStats()
    var used: CGFloat = 0
    var first = segments.count
    while first > 0 && used < view.bounds.height * 2.5 {
      first -= 1
      used += measure(first) + segments[first].spacing
    }
    laidFrom = first
    opened = true
    hold = .end
    applyLayout(reason: "open", anchor: nil, reload: true)
    logOpen()
    fill()
  }

  private func fill() {
    fillTask?.cancel()
    fillTask = Task { @MainActor [weak self] in
      while let self, !Task.isCancelled, self.laidFrom > 0 {
        let start = CACurrentMediaTime()
        var first = self.laidFrom
        while first > 0 && CACurrentMediaTime() - start < 0.006 {
          first -= 1
          self.measure(first)
        }
        let before = self.anchor()
        self.laidFrom = first
        self.applyLayout(reason: "fill", anchor: before, reload: false)
        try? await Task.sleep(for: .milliseconds(16))
      }
      if let self, !Task.isCancelled {
        self.loadHistoryIfNear()
        EngineLog.write(String(
            format: "fill done segments=%d measured=%d measureMs=%.0f longestMs=%.1f afterOpenMs=%.0f",
            self.segments.count, self.heights.count, self.heights.measureTime * 1000, self.heights.longest * 1000,
            (CACurrentMediaTime() - self.openedAt) * 1000))
      }
      await self?.warmUp()
    }
  }

  private func warmUp() async {
    guard !Task.isCancelled else { return }
    for (number, kind) in SegmentWarmUp.takeKinds().enumerated() {
      try? await Task.sleep(for: .milliseconds(60))
      let segment = ChatSegment(
        id: "warm-up-\(number)", rowID: "warm-up", kind: kind, spacing: 0, version: 0)
      _ = heights.measure(segment, width: width, size: sizeKey, state: state, environment: environment)
    }
  }

  private var resizeTarget: (CGFloat, String)?
  private var frameAnchor: Anchor?

  private func heightChanged() {
    let anchor = frameAnchor ?? anchor()
    frameAnchor = nil
    guard opened, glideLink == nil, let target = ruleTarget(anchor) else { return }
    view.cause = "frame \(target.1)"
    setOffset(target.0)
    view.cause = nil
  }

  private func resized(before: Bool) {
    guard opened, !segments.isEmpty else { return }
    if before {
      stopGlide()
      let anchor = frameAnchor ?? anchor()
      frameAnchor = nil
      heights.resetStats()
      if let anchor, let i = index[anchor.id], i > laidFrom { laidFrom = i }
      var used = (laidFrom..<segments.count).reduce(CGFloat(0)) { $0 + measure($1) + segments[$1].spacing }
      while laidFrom > 0 && used < view.bounds.height * 2.5 {
        laidFrom -= 1
        used += measure(laidFrom) + segments[laidFrom].spacing
      }
      if laidFrom == 1 { laidFrom = 0 }
      computeFrames()
      resizeTarget = ruleTarget(anchor)
      pendingTarget = resizeTarget?.0
      view.ruleTarget = resizeTarget?.0
      view.cause = "resize"
      layout.invalidateLayout()
      EngineLog.write(String(
          format: "resize width=%.0f size=%@ measured=%d measureMs=%.1f laid=%d/%d", width, sizeKey, heights.count,
          heights.measureTime * 1000, segments.count - laidFrom, segments.count))
    } else {
      if let target = resizeTarget {
        view.cause = "resize \(target.1)"
        view.settingOffset = true
        view.contentOffset = CGPoint(x: 0, y: target.0)
        view.settingOffset = false
      }
      view.cause = nil
      view.ruleTarget = nil
      pendingTarget = nil
      resizeTarget = nil
      if laidFrom > 0 { fill() }
    }
  }

  private func layAll() {
    guard laidFrom > 0 else { return }
    let before = anchor()
    laidFrom = 0
    applyLayout(reason: "lay-all", anchor: before, reload: false)
  }

  fileprivate func reported(_ id: String, version: Int, height: CGFloat) {
    guard opened, let i = index[id], i >= laidFrom, segments[i].version == version else { return }
    let was = exact(i)
    guard heights.report(segments[i], width: width, size: sizeKey, height: height) else { return }
    EngineLog.write(String(format: "cell height %@ measured=%.1f cell=%.1f", id, was ?? -1, height))
    if touched?.id == id { touchedRowGrew = true }
    scheduleHeightPass()
  }

  private func scheduleHeightPass() {
    guard !heightPassScheduled else { return }
    heightPassScheduled = true
    DispatchQueue.main.async { [weak self] in
      guard let self else { return }
      self.heightPassScheduled = false
      let reload = self.passAgainReload
      self.passAgainReload = false
      let grew = self.touchedRowGrew
      self.touchedRowGrew = false
      guard self.opened, self.view != nil else { return }
      if !reload, grew, let touched = self.touched, CACurrentMediaTime() - touched.at < 1.5,
        let row = self.anchor(on: touched.id)
      {
        self.applyLayout(
          reason: "row", anchor: row, reload: false, motion: Motion(places: self.places(self.segments), holdsRow: true))
        return
      }
      self.applyLayout(reason: reload ? "deferred" : "cell-height", anchor: self.anchor(), reload: reload)
    }
  }

  private var touched: (id: String, at: CFTimeInterval)?
  private var touchedRowGrew = false

  private var pendingPin: String?

  private var pinPrevious: String?

  private func lastUser(before index: Int) -> String? {
    segments[..<min(index, segments.count)].last { if case .user = $0.kind { true } else { false } }?.id
  }

  func pin(_ id: String) {
    if id == pinPrevious, case .end = hold { return }
    guard frame(id) != nil else {
      pendingPin = id
      return
    }
    pendingPin = nil
    pinPrevious = index[id].flatMap { lastUser(before: $0) }
    roomFor = id
    hold = .free
    keptOffset = nil
    applyLayout(reason: "pin", anchor: anchor(), reload: false)
    hold = .pinned(id)
    glide(to: id)
    logSend(id)
  }

  func jumpLatest() {
    jumpTarget = nil
    roomFor = nil
    keptOffset = nil
    hold = .free
    applyLayout(reason: "latest", anchor: anchor(), reload: false)
    hold = .end
    glide(to: nil)
  }

  func jumpFirst() {
    jumpTarget = nil
    guard let store = environment.store else { return }
    EngineLog.write("jumpFirst atStart=\(state.atStart)")
    if state.atStart {
      glideToTop()
    } else if !pendingFirst {
      pendingFirst = true
      Task { @MainActor in
        if !(await store.loadFirst()) { pendingFirst = false }
      }
    }
  }

  private var pendingFirst = false {
    didSet { updateJumpState() }
  }

  private func glideToTop() {
    layAll()
    hold = .free
    glideTarget = { [weak self] in
      guard let self, self.frame(ChatSegments.edgeID) != nil else { return nil }
      return -self.view.contentInset.top
    }
    startGlide()
  }

  private func loadHistoryIfNear() {
    guard opened, glideLink == nil, let store = environment.store, !store.loadingOlder, !store.loadingForward else {
      return
    }
    let low = view.contentOffset.y - view.bounds.height
    let high = view.contentOffset.y + 2 * view.bounds.height
    func near(_ id: String) -> CGRect? {
      guard let frame = frame(id), frame.maxY > low, frame.minY < high else { return nil }
      return frame
    }
    if state.hasGap, let gap = near(ChatSegments.gapID) {
      let top = gap.minY - view.contentOffset.y - view.contentInset.top
      Task { @MainActor in
        if top > visibleHeight / 2 { await store.loadForward() } else { await store.loadOlder() }
      }
    } else if !state.atStart, near(ChatSegments.edgeID) != nil {
      let beforeHead = !state.head.isEmpty
      Task { @MainActor in await store.loadOlder(beforeHead: beforeHead) }
    }
  }

  private func showInChat(_ url: URL) {
    let segment = segments.first { segment in
      switch segment.kind {
      case .user(let row):
        if case .user(let item) = row.item { return environment.targets(item.images) }
      case .entry(let entry):
        if case .tool(let tool) = entry.block { return environment.targets(tool.chatImages) }
      case .text(let blocks, _):
        for case .image(_, let path) in blocks where environment.lightbox?.resolve(path) == url { return true }
      default: break
      }
      return false
    }
    guard let segment else { return }
    showSegment(segment)
  }

  private func showSegment(_ segment: ChatSegment) {
    if frame(segment.id) == nil { layAll() }
    hold = .free
    jumpTarget = nil
    glide(to: segment.id)
  }

  func jump(previous: Bool) {
    let ids = ConversationView.jumpStops(rows)
    if ids.contains(where: { frame($0) == nil }) { layAll() }
    let place = { (id: String) -> CGFloat? in
      self.frame(id).map { $0.minY - self.view.contentInset.top - Self.gap }
    }
    let from = jumpTarget.flatMap(place) ?? view.contentOffset.y
    let current = clamp(from)
    let candidates = previous ? Array(ids.reversed()) : ids
    guard
      let id = candidates.first(where: { id in
        guard let y = place(id) else { return false }
        let target = clamp(y)
        return previous ? y < from - 6 && target < current - 1 : y > from + 6 && target > current + 1
      })
    else { return }
    jumpTarget = id
    hold = .free
    glide(to: id)
    Task { @MainActor in
      try? await Task.sleep(for: .milliseconds(700))
      if jumpTarget == id { jumpTarget = nil }
      if let y = place(id) {
        EngineLog.write(String(format: "jump end error=%.1f", clamp(y) - view.contentOffset.y))
      }
    }
  }

  private var glideLink: CADisplayLink?
  private var glideStart: CFTimeInterval = 0
  private var glideFrom: CGFloat = 0
  private var glideMoved = false
  private var glideTarget: () -> CGFloat? = { nil }

  private func glide(to id: String?) {
    glideTarget = { [weak self] in
      guard let self else { return nil }
      guard let id else { return self.maxOffset }
      return self.frame(id).map { self.clamp($0.minY - self.view.contentInset.top - Self.gap) }
    }
    startGlide()
  }

  private func startGlide() {
    if reduceMotion {
      if let target = glideTarget() {
        view.cause = "jump (reduce motion)"
        setOffset(target)
        view.cause = nil
      }
      return
    }
    glideLink?.invalidate()
    if let target = glideTarget() {
      let screens = max(visibleHeight, 200)
      let distance = target - view.contentOffset.y
      if abs(distance) > 3 * screens {
        view.cause = "glide-skip"
        setOffset(target - (distance > 0 ? 2 : -2) * screens)
        view.cause = nil
      }
    }
    glideFrom = view.contentOffset.y
    glideStart = CACurrentMediaTime()
    glideMoved = false
    let link = CADisplayLink(target: ChatGlideTarget(self), selector: #selector(ChatGlideTarget.step))
    link.preferredFrameRateRange = CAFrameRateRange(minimum: 60, maximum: 120, preferred: 120)
    link.add(to: .main, forMode: .common)
    glideLink = link
  }

  fileprivate func step(_ link: CADisplayLink) {
    guard let target = glideTarget() else { return stopGlide() }
    if !glideMoved {
      glideStart = link.timestamp
      glideMoved = true
    }
    let t = link.targetTimestamp - glideStart
    let omega = 2 * Double.pi / 0.38
    let k = (1 + omega * t) * exp(-omega * t)
    let y = target + (glideFrom - target) * k
    view.cause = "glide"
    view.settingOffset = true
    defer { view.settingOffset = false }
    if k < 0.001 || abs(y - target) < 0.2 {
      view.setContentOffset(CGPoint(x: 0, y: target), animated: false)
      stopGlide()
    } else {
      view.setContentOffset(CGPoint(x: 0, y: y), animated: false)
    }
    view.cause = nil
  }

  private func stopGlide() {
    glideLink?.invalidate()
    glideLink = nil
    DispatchQueue.main.async { [weak self] in self?.foldReadParts() }
  }

  func scrollViewWillBeginDragging(_ scrollView: UIScrollView) {
    dragged = true
    stopGlide()
    jumpTarget = nil
    hold = .free
  }

  func scrollViewDidEndDecelerating(_ scrollView: UIScrollView) { settle() }
  func scrollViewDidEndDragging(_ scrollView: UIScrollView, willDecelerate: Bool) {
    if !willDecelerate { settle() }
  }

  private func settle() {
    guard dragged else { return }
    dragged = false
    foldReadParts()
    if keptOffset != nil, view.contentOffset.y < offset(endingAt: naturalHeight) - 1 {
      keptOffset = nil
      applyLayout(reason: "room", anchor: anchor(), reload: false)
    }
    if view.contentOffset.y >= maxOffset - 2 { hold = .end }
  }

  func scrollViewDidScroll(_ scrollView: UIScrollView) {
    loadHistoryIfNear()
    updateJumpState()
  }

  let jumpState = ChatJumpState()
  private var stops: [String] = []

  fileprivate func updateJumpState() {
    guard opened, view != nil else { return }
    let y = view.contentOffset.y
    let atTop = y <= -view.contentInset.top + 1
    let lastBottom = segments.indices.last.map { tops.indices.contains($0) ? tops[$0] + sizes[$0] : 0 } ?? 0
    let atBottom = lastBottom <= y + view.bounds.height - view.contentInset.bottom + 2
    let current = clamp(y)
    var previous = false
    var next = false
    for id in stops {
      guard let frame = frame(id) else {
        previous = true
        continue
      }
      let place = frame.minY - view.contentInset.top - Self.gap
      if place < y - 6 && clamp(place) < current - 1 { previous = true }
      if place > y + 6 && clamp(place) > current + 1 { next = true }
    }
    let first = !state.atStart || !atTop || pendingFirst
    jumpState.set(
      first: first, previous: previous, next: next && !atBottom, atBottom: atBottom, loadingFirst: pendingFirst)
    jumpState.set(waiting: hiddenCard?.card)
  }

  private var hiddenCard: (id: String, card: ChatJumpState.WaitingCard)? {
    let top = view.contentOffset.y + view.contentInset.top
    let bottom = view.contentOffset.y + view.bounds.height - view.contentInset.bottom
    return waitingCards.last { card in
      guard let frame = frame(card.id) else { return true }
      return min(frame.maxY, bottom) - max(frame.minY, top) < min(44, frame.height)
    }
  }

  func showWaitingCard() {
    guard let id = hiddenCard?.id else { return }
    if frame(id) == nil { layAll() }
    hold = .free
    jumpTarget = nil
    glide(to: id)
  }

  @objc private func tapped() {
    UIApplication.shared.sendAction(#selector(UIResponder.resignFirstResponder), to: nil, from: nil, for: nil)
  }

  func gestureRecognizer(_ gestureRecognizer: UIGestureRecognizer, shouldReceive touch: UITouch) -> Bool {
    let row = view.indexPathForItem(at: touch.location(in: view))?.item
    touched = row.flatMap { segments.indices.contains($0) ? (segments[$0].id, CACurrentMediaTime()) : nil }
    return true
  }

  func gestureRecognizer(
    _ gestureRecognizer: UIGestureRecognizer,
    shouldRecognizeSimultaneouslyWith otherGestureRecognizer: UIGestureRecognizer
  ) -> Bool { true }

  func scrollViewShouldScrollToTop(_ scrollView: UIScrollView) -> Bool {
    jumpFirst()
    return false
  }

  func collectionView(_ collectionView: UICollectionView, numberOfItemsInSection section: Int) -> Int {
    segments.count
  }

  func collectionView(_ collectionView: UICollectionView, cellForItemAt indexPath: IndexPath) -> UICollectionViewCell {
    let cell = collectionView.dequeueReusableCell(withReuseIdentifier: "segment", for: indexPath)
    let segment = segments[indexPath.item]
    let state = state
    let environment = environment
    cell.contentConfiguration = UIHostingConfiguration {
      SegmentCell(segment: segment, state: state, environment: environment) { [weak self] height in
        self?.reported(segment.id, version: segment.version, height: height)
      }
    }
    .margins(.all, 0)
    cell.shouldGroupAccessibilityChildren = true
    return cell
  }

  private func visibility(of id: String?) -> (any: Bool, shows: Bool) {
    let low = view.contentOffset.y + view.contentInset.top
    let high = view.contentOffset.y + view.bounds.height - view.contentInset.bottom
    let any = view.visibleCells.contains { $0.frame.maxY > low && $0.frame.minY < high }
    let shows = id.flatMap(frame).map { $0.maxY > low && $0.minY < high } ?? false
    return (any, shows)
  }

  private func logOpen() {
    guard EngineLog.enabled else { return }
    let start = Date.now
    let first = String(
      format: "open first-frame atEnd=%@ lastVisible=%@ laid=%d/%d measureMs=%.1f longestMs=%.1f measured=%d",
      abs(view.contentOffset.y - maxOffset) < 0.5 ? "yes" : "no", visibility(of: segments.last?.id).shows ? "yes" : "no",
      segments.count - laidFrom, segments.count, heights.measureTime * 1000, heights.longest * 1000, heights.count)
    EngineLog.write(first)
    Task { @MainActor in
      for time in EngineLog.checkTimes {
        let wait = time - Date.now.timeIntervalSince(start)
        if wait > 0 { try? await Task.sleep(for: .seconds(wait)) }
        let v = visibility(of: segments.last?.id)
        EngineLog.write(String(
            format: "open t=%.1f blank=%@ lastVisible=%@ offset=%.1f max=%.1f laid=%d/%d unowned=%d", time,
            v.any ? "no" : "yes", v.shows ? "yes" : "no", view.contentOffset.y, maxOffset, segments.count - laidFrom,
            segments.count, view.unowned))
      }
    }
  }

  private func logSend(_ id: String) {
    guard EngineLog.enabled else { return }
    let start = Date.now
    Task { @MainActor in
      for time in EngineLog.checkTimes {
        let wait = time - Date.now.timeIntervalSince(start)
        if wait > 0 { try? await Task.sleep(for: .seconds(wait)) }
        let v = visibility(of: id)
        let error = frame(id).map { $0.minY - (view.contentOffset.y + view.contentInset.top + Self.gap) }
        EngineLog.write(String(
            format: "send t=%.1f blank=%@ messageVisible=%@ error=%@", time, v.any ? "no" : "yes",
            v.shows ? "yes" : "no", error.map { String(format: "%.1f", $0) } ?? "nil"))
      }
    }
  }
}

@MainActor private final class ChatGlideTarget: NSObject {
  weak var controller: ChatController?
  init(_ controller: ChatController) { self.controller = controller }
  @objc func step(_ link: CADisplayLink) {
    guard let controller else { return link.invalidate() }
    controller.step(link)
  }
}

final class ChatLayout: UICollectionViewLayout {
  weak var controller: ChatController?

  override var collectionViewContentSize: CGSize {
    MainActor.assumeIsolated {
      CGSize(
        width: collectionView?.bounds.width ?? 0, height: controller?.opened == true ? controller?.contentHeight ?? 0 : 0)
    }
  }

  override func layoutAttributesForElements(in rect: CGRect) -> [UICollectionViewLayoutAttributes]? {
    MainActor.assumeIsolated {
      guard let controller, controller.opened, controller.laidFrom < controller.count else { return [] }
      var low = controller.laidFrom
      var high = controller.count - 1
      while low < high {
        let mid = (low + high) / 2
        if controller.frame(at: mid).maxY < rect.minY { low = mid + 1 } else { high = mid }
      }
      var result: [UICollectionViewLayoutAttributes] = []
      var i = low
      while i < controller.count && controller.frame(at: i).minY <= rect.maxY {
        let attributes = UICollectionViewLayoutAttributes(forCellWith: IndexPath(item: i, section: 0))
        attributes.frame = controller.frame(at: i)
        result.append(attributes)
        i += 1
      }
      return result
    }
  }

  override func layoutAttributesForItem(at indexPath: IndexPath) -> UICollectionViewLayoutAttributes? {
    MainActor.assumeIsolated {
      let attributes = UICollectionViewLayoutAttributes(forCellWith: indexPath)
      guard let controller, indexPath.item >= controller.laidFrom, indexPath.item < controller.count else {
        attributes.isHidden = true
        return attributes
      }
      attributes.frame = controller.frame(at: indexPath.item)
      return attributes
    }
  }

  override func targetContentOffset(forProposedContentOffset proposed: CGPoint) -> CGPoint {
    MainActor.assumeIsolated {
      guard let target = controller?.pendingTarget else { return proposed }
      return CGPoint(x: proposed.x, y: target)
    }
  }

  override func shouldInvalidateLayout(forBoundsChange newBounds: CGRect) -> Bool {
    newBounds.width != collectionView?.bounds.width
  }
}

@MainActor @Observable final class ChatJumpState {
  private(set) var first = false
  private(set) var previous = false
  private(set) var next = false
  private(set) var atBottom = true
  private(set) var loadingFirst = false
  private(set) var waiting: WaitingCard?

  enum WaitingCard { case question, terminal }

  func set(waiting: WaitingCard?) {
    if self.waiting != waiting { self.waiting = waiting }
  }

  var values: [Bool] { [first, previous, next, atBottom, loadingFirst] }

  func set(first: Bool, previous: Bool, next: Bool, atBottom: Bool, loadingFirst: Bool) {
    if self.first != first { self.first = first }
    if self.previous != previous { self.previous = previous }
    if self.next != next { self.next = next }
    if self.atBottom != atBottom { self.atBottom = atBottom }
    if self.loadingFirst != loadingFirst { self.loadingFirst = loadingFirst }
  }
}

private struct ChatJumpButton: View {
  let icon: Icon
  let label: String
  let shown: Bool
  var spinning = false
  let action: () -> Void

  var body: some View {
    Button {
      MotionProbe.mark(label)
      action()
    } label: {
      Image(icon: icon)
        .font(.subheadline.weight(.medium))
        .foregroundStyle(.primary)
        .frame(width: 38, height: 38)
        .glassEffect(.regular.interactive(), in: .circle)
        .overlay {
          if spinning { ChatSpinnerRing().padding(-1) }
        }
        .shadow(color: .black.opacity(0.12), radius: 6, y: 2)
        .frame(width: 44, height: 44)
        .contentShape(.circle)
    }
    .buttonStyle(.plain)
    .scaleEffect(shown ? 1 : 0.6)
    .opacity(shown ? 1 : 0)
    .allowsHitTesting(shown)
    .accessibilityHidden(!shown)
    .accessibilityLabel(label)
    .modifier(AutoJumpTarget(label: label) { if shown { action() } })
  }
}

private struct ChatSpinnerRing: View {
  @Environment(\.accessibilityReduceMotion) private var reduceMotion

  var body: some View {
    SpinnerArc(color: UIColor(Color.accentColor), turning: !reduceMotion, stroke: 1.5)
      .allowsHitTesting(false)
      .accessibilityHidden(true)
  }
}
