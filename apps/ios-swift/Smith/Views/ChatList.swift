import SwiftUI
import UIKit

// The conversation list on `UICollectionView` (see
// `docs/list-rebuild.md`). The design, in short:
//
// - Segments, not turns: a row of the list is a block of a turn (your
//   message, the "Worked for" group, a tool line, a part of the answer's
//   Markdown, the footer). A long answer is many small rows, each cheap to
//   measure and to draw.
// - Exact heights only. A segment is in the layout only once it is
//   measured (`SegmentHeights`: by ID, content version, width, and text
//   size). At open, the segments of the last screens are measured at once;
//   the older ones are measured in the background, from the end up, and
//   go in above as older pages do. Nothing is estimated, so UIKit has
//   nothing to correct.
// - One owner of the offset. Every change of the layout goes through
//   `ChatController.applyLayout`, which sets the offset by one rule: at the
//   end, keep the end; a sent message under the bar, keep it there; else
//   keep the first visible segment where it is. A jump or a Send is one
//   glide that reads its target on each frame. `ChatCollectionView` logs
//   every offset change with its cause (`-logEngine YES`); a change that
//   is not ours is logged as UNOWNED, with UIKit's stack.

// MARK: - Segments

/// One row of the list.
struct ChatSegment {
  enum Kind {
    case user(ConversationView.Row)
    /// The "Worked for" group of a finished turn: the work before the
    /// answer.
    case work(label: String, entries: [AssistantTurnView.Entry])
    /// A tool line, thinking, a question, a compaction.
    case entry(AssistantTurnView.Entry)
    /// A part of a text block: some of its Markdown blocks.
    case text(blocks: [MarkdownBlock], isError: Bool)
    /// Some lines of a code block too large for one row.
    case code(ChatPart.Code)
    /// Some rows of a table too large for one row.
    case table(ChatPart.Table)
    case footer(copyText: String, model: String?, endedAt: Double?)
    /// The top: "Start of conversation", or a spinner while older pages
    /// are not loaded.
    case edge(atStart: Bool)
    /// Between the first page (the head, after First) and the rest: a
    /// spinner while the pages between are not loaded.
    case gap
    /// While the agent works: "Working…" (its message), or "Compacting…"
    /// with its time.
    case working(message: String?, startedAt: Double?)
  }

  var id: String
  /// The turn (`ConversationView.Row`) of the segment.
  var rowID: String
  var kind: Kind
  /// The space above it.
  var spacing: CGFloat
  /// What it shows, cheaply: a new value is a new height.
  var version: Int
  var match: ConversationMatch?

  mutating func highlight(_ match: ConversationMatch) {
    self.match = match
    version ^= match.id.hashValue
  }
}

/// A part of a text: Markdown blocks, or some of a giant block.
enum ChatPart: Equatable {
  case blocks([MarkdownBlock])
  case code(Code)
  case table(Table)

  struct Code: Equatable {
    var language: String
    var code: String
    /// The whole block: the copy button copies it.
    var whole: String
    var first: Bool
    var last: Bool
    /// The longest line of the whole block: every part is as wide.
    var columns: Int
  }

  struct Table: Equatable {
    var header: [String]
    var alignments: [MarkdownBlock.TableAlignment]
    /// All rows: the column widths are the whole table's.
    var rows: [[String]]
    var range: Range<Int>
  }

  /// What the part's height depends on. A table part: its rows, and the
  /// longest text of each column of the whole table (its widths).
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
  /// The most characters of Markdown in one text segment (a single larger
  /// block stays whole).
  static let chunk = 600

  static let edgeID = "history-edge"
  static let gapID = "history-gap"
  static let workingID = "working"

  /// The segments of each row and the versions of the text parts, from
  /// the last build: a row that did not change costs one comparison (its
  /// strings share their storage), and a part that did not change is not
  /// hashed again. While a reply streams, only its last part is new.
  final class Cache {
    fileprivate struct Row {
      var item: ConversationItem
      var assistants: [AssistantItem]
      var hideThinking: Bool
      var models: [ModelOption]
      var streaming: Bool
      var segments: [ChatSegment]
    }
    fileprivate var hideTools = false
    fileprivate var reveal: URL?
    fileprivate var matchID: UUID?
    fileprivate var rows: [String: Row] = [:]
    fileprivate var parts: [String: [(part: ChatPart, version: Int)]] = [:]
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
        cached.item == row.item, cached.assistants == row.assistants, cached.models == models
      {
        result += cached.segments
        continue
      }
      let start = result.count
      appendRow(row, hideThinking: hideThinking, models: models, streaming: streaming,
                environment: environment, cache: cache, to: &result)
      cache.rows[row.id] = Cache.Row(
        item: row.item, assistants: row.assistants, hideThinking: hideThinking, models: models, streaming: streaming,
        segments: Array(result[start...]))
    }
    if let working {
      var hasher = Hasher()
      hasher.combine(working.message)
      hasher.combine(working.startedAt)
      result.append(
        ChatSegment(
          id: workingID, rowID: workingID, kind: .working(message: working.message, startedAt: working.startedAt),
          spacing: 18, version: hasher.finalize()))
    }
    return result
  }

  private static func appendRow(
    _ row: ConversationView.Row, hideThinking: Bool, models: [ModelOption], streaming: Bool, environment: SegmentEnvironment, cache: Cache,
    to result: inout [ChatSegment]
  ) {
    let gap: CGFloat = 18
    if row.assistants.isEmpty {
      var hasher = Hasher()
      if case .user(let user) = row.item {
        hasher.combine(user.text.utf8.count)
        hasher.combine(user.images?.count ?? 0)
        hasher.combine(user.queued)
      }
      hasher.combine(streaming)
      var segment = ChatSegment(id: row.id, rowID: row.id, kind: .user(row), spacing: gap, version: hasher.finalize())
      if let match = environment.match, case .user(let user) = row.item, user.itemKey == match.hit.id {
        segment.highlight(match)
      }
      result.append(segment)
      return
    }
    let turn = AssistantTurnView(items: row.assistants, hideThinking: hideThinking, models: models)
    // Reveal only the requested image's tool when tool calls are hidden.
    // Keep a live question actionable even with tool calls off.
    var revealingTool = false
    let all = turn.entries
    let target = environment.match.flatMap { match in
      all.first { $0.itemKey == match.hit.id && match.matches($0.block) }
        ?? all.first { $0.itemKey == match.hit.id }
    }
    let entries = all.filter { entry in
      if entry.id == target?.id { return true }
      guard case .tool(let tool) = entry.block else { return true }
      if environment.reveal != nil && environment.targets(tool.chatImages) {
        if tool.name != "show", tool.images?.isEmpty != false {
          OpenRows.set("tool:\(entry.id)", open: true)
        }
        revealingTool = true
        return true
      }
      return !environment.hideTools || (tool.name == "ask_user" && tool.running)
    }
    Diagrams.shared.prefetch(entries)
    let working = turn.working
    let split = working || revealingTool ? nil : AssistantTurnView.answerStart(entries).flatMap { start in
      entries[..<start].contains { $0.id == target?.id } ? nil : start
    }
    var first = true
    var spacing = gap
    func add(_ id: String, _ kind: ChatSegment.Kind, version: Int, space: CGFloat) {
      result.append(
        ChatSegment(id: "\(row.id)|\(id)", rowID: row.id, kind: kind, spacing: first ? gap : space, version: version))
      first = false
    }
    var listed = entries[...]
    if let split {
      var hasher = Hasher()
      hasher.combine(turn.workLabel)
      hasher.combine(hideThinking)
      for entry in entries[..<split] { hasher.combine(entry.id) }
      add("work", .work(label: turn.workLabel, entries: Array(entries[..<split])), version: hasher.finalize(), space: 0)
      listed = entries[split...]
      spacing = 16
    }
    var previous: AssistantBlock?
    for entry in listed {
      let space: CGFloat =
        previous == nil
        ? spacing
        : (BlockList.isLine(entry.block, hideThinking: hideThinking)
          && BlockList.isLine(previous!, hideThinking: hideThinking) ? 8 : 16)
      previous = entry.block
      if case .text(let text) = entry.block {
        let key = "\(row.id)|\(entry.id)|\(text.isError == true)"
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
          // The parts of one giant block touch.
          var gap: CGFloat = index == 0 ? space : 10
          switch part {
          case .blocks(let blocks): kind = .text(blocks: blocks, isError: text.isError == true)
          case .code(let code):
            kind = .code(code)
            if !code.first { gap = 0 }
          case .table(let table):
            kind = .table(table)
            if table.range.lowerBound > 0 { gap = 0 }
          }
          add("\(entry.id)|\(index)", kind, version: version, space: gap)
          if let match, index == matchedPart { result[result.count - 1].highlight(match) }
        }
        cache.parts[key] = versions
      } else {
        // A fresh cell reads the open state of a screenshot in tool details.
        let revealDetails: Bool = if case .tool(let tool) = entry.block {
          revealingTool && tool.images?.isEmpty != false && environment.targets(tool.chatImages)
        } else { false }
        add(revealDetails ? "revealed:\(entry.id)" : entry.id, .entry(entry),
            version: version(entry, hideThinking: hideThinking), space: space)
        if let match = environment.match, entry.id == target?.id { result[result.count - 1].highlight(match) }
      }
    }
    if !working {
      var hasher = Hasher()
      let copy = turn.copyText
      hasher.combine(copy.utf8.count)
      hasher.combine(turn.modelLabel)
      hasher.combine(turn.endedAt)
      add(
        "footer", .footer(copyText: copy, model: turn.modelLabel, endedAt: turn.endedAt), version: hasher.finalize(),
        space: 4)
    }
  }

  /// A code block over this size goes in parts of `codeLines` lines.
  static let giantCode = 3000
  static let codeLines = 40
  /// A table of more rows goes in parts of `tableRows` rows.
  static let giantTable = 30
  static let tableRows = 25

  /// A text's Markdown blocks in parts of at most `chunk` characters; a
  /// giant code block or table in parts of its own (one such block cost
  /// 350 ms to measure, and a frame of 800 ms when its cell came on the
  /// screen). The parts before the last keep their content while the text
  /// grows.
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

  private static func version(_ entry: AssistantTurnView.Entry, hideThinking: Bool) -> Int {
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

/// A segment's view, as the turn's view draws that part.
struct SegmentView: View {
  let segment: ChatSegment
  let hideThinking: Bool
  let centerMessages: Bool
  let models: [ModelOption]
  let streaming: Bool

  var body: some View {
    Group {
      switch segment.kind {
      case .user(let row):
        ConversationRowView(row: row, hideThinking: hideThinking, models: models, streaming: streaming)
      case .work(let label, let entries):
        TraceRow(key: "work:\(entries.first?.id ?? segment.rowID)") {
          Text(label).lineLimit(1)
        } content: {
          BlockList(entries: entries, hideThinking: hideThinking)
        }
      case .entry(let entry):
        BlockView(entry: entry, hideThinking: hideThinking)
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
        WorkingIndicator(message: message, startedAt: startedAt)
      }
    }
    .frame(maxWidth: .infinity, alignment: .leading)
    .padding(.horizontal, 16)
    .frame(maxWidth: centerMessages ? 760 : .infinity)
    .frame(maxWidth: .infinity)
  }
}

/// What the segments' views read from the environment, passed into the
/// cells and the sizer (UIKit's cells do not get SwiftUI's environment).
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

  @MainActor func targets(_ images: [ConversationImage]?) -> Bool {
    guard let reveal else { return false }
    return images?.contains { lightbox?.resolve($0.url) == reveal.url } == true
  }
}

private struct SegmentCell: View {
  let segment: ChatSegment
  let state: ConversationState
  let environment: SegmentEnvironment
  /// In a cell: its own height, when it changes (an image that loaded, a
  /// group that opened).
  var report: ((CGFloat) -> Void)?

  var body: some View {
    let view = VStack(spacing: 6) {
      // Tools can be folded, or render structured details instead of raw output.
      if let match = segment.match, match.hit.role == "tool" {
        Text(match.hit.marked(match.query)).font(.caption.monospaced())
          .frame(maxWidth: .infinity, alignment: .leading).padding(.horizontal, 16)
      }
      SegmentView(
        segment: segment, hideThinking: environment.hideThinking, centerMessages: environment.centerMessages,
        models: state.availableModels, streaming: state.streaming)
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

// MARK: - Heights

/// Segment heights by ID, width, text size, and content version: shared by
/// every list, so an agent opened again measures only what changed. Exact
/// only: a segment without a height is not in the layout.
@MainActor final class SegmentHeights {
  static let shared = SegmentHeights()

  private struct Entry {
    var version: Int
    var height: CGFloat
  }
  private var cache: [String: Entry] = [:]
  private var sizer: UIHostingController<AnyView>?
  private var sizerTraits: (category: UIContentSizeCategory, scale: CGFloat)?
  /// For the log.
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
    guard let entry = cache[Self.key(segment.id, width: width, size: size)], entry.version == segment.version else {
      return nil
    }
    return entry.height
  }

  func measure(
    _ segment: ChatSegment, width: CGFloat, size: String, state: ConversationState, environment: SegmentEnvironment
  ) -> CGFloat {
    let start = CACurrentMediaTime()
    // The text size as SwiftUI's environment value: the sizer's trait
    // overrides do not reach SwiftUI while it is not in a window.
    let content = AnyView(
      SegmentCell(segment: segment, state: state, environment: environment)
        .environment(\.dynamicTypeSize, DynamicTypeSize(sizeCategory) ?? .large))
    let sizer = sizer ?? UIHostingController(rootView: content)
    // Reading an override that is not set is an assertion in UIKit: the
    // values set are kept here.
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
    cache[Self.key(segment.id, width: width, size: size)] = Entry(version: segment.version, height: height)
    return height
  }

  /// A cell's own height: true when it differs from the cache.
  func report(_ segment: ChatSegment, width: CGFloat, size: String, height: CGFloat) -> Bool {
    let key = Self.key(segment.id, width: width, size: size)
    let height = pixel(height)
    if let entry = cache[key], entry.version == segment.version, abs(entry.height - height) < 0.01 { return false }
    cache[key] = Entry(version: segment.version, height: height)
    return true
  }

  /// On the screen's pixel grid, the same for the sizer and the cells.
  private func pixel(_ value: CGFloat) -> CGFloat {
    (value * scale).rounded() / scale
  }

  /// The display scale (the controller sets it from its view's traits).
  var scale: CGFloat = 3
  /// The text size of the list's view: the sizer is not in a window.
  var sizeCategory: UIContentSizeCategory = .large
}

// MARK: - SwiftUI

/// The list, with the jump buttons and the composer in its bottom bar.
struct CollectionConversationList<Bar: View>: View {
  let store: ConversationStore
  let rows: [ConversationView.Row]
  /// The rows of the head (the first page, after First), before the gap.
  let headRowCount: Int
  let autoScroll: Bool
  /// Kept by the conversation, not by this view: a page pushed over the
  /// tabs takes the tab's content away, and SwiftUI builds it again on
  /// Back. The controller gives the same collection view back, with its
  /// offset.
  let controller: ChatController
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
      // Under the bars, as a scroll view is (the soft edges and the
      // content under them), but inside the horizontal safe area: the
      // iPad's sidebar and the Dynamic Island in landscape.
      .ignoresSafeArea(.all, edges: .vertical)
      .accessibilityIdentifier("conversation")
    }
    .safeAreaBar(edge: .bottom, spacing: 0) {
      VStack(spacing: 0) {
        let jump = controller.jumpState
        let streaming = store.state.streaming
        if jump.any {
          HStack(spacing: 8) {
            ChatJumpButton(
              icon: .jumpFirst, label: jump.loadingFirst ? "Jump to first message, loading" : "Jump to first message",
              shown: jump.first, spinning: jump.loadingFirst
            ) { controller.jumpFirst() }
            ChatJumpButton(icon: .jumpPrevious, label: "Jump to your previous message", shown: jump.previous) {
              controller.jump(previous: true)
            }
            Spacer(minLength: 0)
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
          .padding(.horizontal, 10)
          .padding(.top, 4)
          .frame(maxWidth: centerMessages ? 760 : .infinity)
          .transition(.opacity.combined(with: .scale(scale: 0.8, anchor: .bottom)))
          .animation(.easeInOut(duration: 0.2), value: jump.values)
        }
        bar()
      }
      .animation(.easeInOut(duration: 0.2), value: controller.jumpState.any)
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
    // The keyboard (and the bar's height) changes the insets inside
    // SwiftUI's animated transaction: the list then moves in the same
    // animation as the composer (`context.animate` takes the transaction's
    // curve and duration).
    let transaction = context.transaction
    let animate: ((@escaping () -> Void) -> Void)? =
      transaction.animation != nil && !transaction.disablesAnimations
      ? { changes in context.animate(changes: changes) } : nil
    controller.update(
      rows: rows, headRowCount: headRowCount, state: state, environment: environment, insets: insets,
      animate: animate)
  }
}

// MARK: - Collection view

/// The collection view, with a log of each offset change and its cause.
final class ChatCollectionView: UICollectionView {
  /// The cause of the offset changes that our code makes now.
  var cause: String?
  /// For the log: the changes that were not ours.
  private(set) var unowned = 0
  /// True while our code sets the offset.
  var settingOffset = false
  /// The rule's target in this pass (UIKit asks the layout for it).
  var ruleTarget: CGFloat?
  var onChange: ((CGFloat, CGFloat, String) -> Void)?

  /// A new width (rotation, iPad split) or text size: `true` before
  /// UIKit's layout, `false` after it.
  var onResize: ((Bool) -> Void)?
  /// A new height only: the rule after UIKit's layout.
  var onHeightChange: (() -> Void)?
  /// Before a new frame size: UIKit adjusts the offset in `setFrame:`,
  /// so the place to keep is read first.
  var onFrameWillChange: (() -> Void)?
  private var laidWidth: CGFloat = 0
  private var laidHeight: CGFloat = 0
  /// In UIKit's layout pass: its own animated adjustment of the offset for
  /// a new content size runs here, and must not animate.
  private var inLayout = false
  /// Until then, the offset changes are a system scroll's (below).
  private var systemScrollUntil: CFTimeInterval = 0

  /// A new size that the next layout pass lays out (a rotation).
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

  /// Never animated: our motion is the controller's glide, which sets the
  /// offset on each frame. UIKit animates its own adjustment for a new
  /// content size when it runs in an animated transaction; that animation
  /// would move the offset for 0.3 s, over ours.
  override func setContentOffset(_ contentOffset: CGPoint, animated: Bool) {
    if animated, EngineLog.enabled {
      EngineLog.write(String(format: "ANIMATED setContentOffset to %.1f, set at once, by %@", contentOffset.y, Self.stack()))
    }
    // A scroll that you ask for through the system, outside our passes and
    // outside UIKit's layout (VoiceOver's page, a focused text field or
    // control, Full Keyboard Access): animated as UIKit does it.
    if animated && cause == nil && !inLayout && !isTracking {
      systemScrollUntil = CACurrentMediaTime() + 0.6
      if EngineLog.enabled {
        EngineLog.write(String(format: "system scroll to %.1f, animated", contentOffset.y))
      }
      super.setContentOffset(contentOffset, animated: true)
      return
    }
    // UIKit's own adjustment in a layout pass or in ours: at once.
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
      // A change in our pass that our code did not set: UIKit's own
      // adjustment for a new content size (our offset follows in the same
      // pass).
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

// MARK: - Controller

/// The list's segments, heights, layout, and offset: one owner.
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

  /// The first segment in the layout: those above are not measured yet.
  private(set) var laidFrom = 0
  /// The layout: each laid segment's frame (y and height).
  private(set) var tops: [CGFloat] = []
  private(set) var sizes: [CGFloat] = []
  private(set) var contentHeight: CGFloat = 0

  /// What holds the view when the layout changes.
  enum Hold: Equatable {
    /// At the end: the end stays.
    case end
    /// A sent message under the bar, with room below.
    case pinned(String)
    /// Reading: the first visible segment stays where it is.
    case free
  }
  private var hold: Hold = .end
  /// Auto-Scroll to Latest. On: at the end, the end follows a reply as it
  /// grows; a sent message stays under the bar until the reply fills the
  /// room below it, then the end follows. Off: a reply that grows below
  /// does not move the view.
  var autoScroll = false
  private(set) var opened = false
  private var openedAt: CFTimeInterval = 0
  private var fillTask: Task<Void, Never>?
  /// The sent message that the room below the end is for (it stays after
  /// Previous and Next, until Latest).
  private var roomFor: String?
  private var jumpTarget: String?
  private var shownMatch: UUID?
  private var dragged = false

  static let gap: CGFloat = 38
  static let edge: CGFloat = 16

  func make() -> ChatCollectionView {
    // Built again (Back from a pushed page): the same view, where it was.
    if let view { return view }
    let view = ChatCollectionView(frame: .zero, collectionViewLayout: layout)
    view.dataSource = self
    view.delegate = self
    view.backgroundColor = .clear
    view.contentInsetAdjustmentBehavior = .never
    view.keyboardDismissMode = .interactive
    view.alwaysBounceVertical = true
    // The soft scroll edge, as the app's SwiftUI lists have it
    // (`scrollEdgeEffectStyle(.soft, for: .all)`). That modifier sets only
    // SwiftUI's own scroll views: this one keeps `.automatic`, which UIKit
    // draws as the hard edge (a cut and a line) under the navigation bar
    // and above the jump buttons. The bars are known already (the system
    // registers the navigation bar and the `safeAreaBar` content).
    for edge in [view.topEdgeEffect, view.bottomEdgeEffect, view.leftEdgeEffect, view.rightEdgeEffect] {
      edge.style = .soft
    }
    #if DEBUG
      // Measurements of the soft edge: `-noTopEdge YES` turns it off.
      view.topEdgeEffect.isHidden = UserDefaults.standard.bool(forKey: "noTopEdge")
    #endif
    // A tap on the conversation hides the keyboard, as in Messages (the
    // old list had it as a simultaneous tap gesture). It does not take the
    // tap from the rows: their buttons, links, and text selection still get
    // it.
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
      // `-autoJumps`: "top" scrolls to the top of what is laid, "gap" brings
      // the gap into the lower half from above, as your own scroll would.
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
        // As your drag would: 1.5 screens in about half a second, by the
        // glide's motion, with the place free (a stream does not move it).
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

  // MARK: Model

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

  /// The frames of the laid segments, from their heights.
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
    contentHeight = y + Self.edge + room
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

  /// The room below the end for a sent message under the bar.
  private var room: CGFloat {
    guard let id = roomFor, let i = index[id], i >= laidFrom, i < tops.count, tops[i] > 0 else { return 0 }
    let lastBottom = tops[segments.count - 1] + sizes[segments.count - 1]
    let used = lastBottom - tops[i] + Self.edge
    return max(0, visibleHeight - Self.gap - used)
  }

  private var visibleHeight: CGFloat { view.bounds.height - view.contentInset.top - view.contentInset.bottom }

  private var maxOffset: CGFloat {
    max(-view.contentInset.top, contentHeight + view.contentInset.bottom - view.bounds.height)
  }

  // MARK: The one rule

  /// Where the view is now, for the rule: the first visible segment and
  /// its distance from the top of the view.
  private struct Anchor {
    var id: String
    var top: CGFloat
    /// The first segment of its row, and its distance from the top of the
    /// view: kept when the segment itself goes (a finished turn folds its
    /// tool lines into "Worked for").
    var rowFirstID: String
    var rowTop: CGFloat
  }

  private func anchor() -> Anchor? {
    guard opened, tops.count == segments.count, laidFrom < segments.count else { return nil }
    let line = view.contentOffset.y + view.contentInset.top
    for i in laidFrom..<segments.count where tops[i] + sizes[i] > line {
      var first = i
      while first > laidFrom && segments[first - 1].rowID == segments[i].rowID { first -= 1 }
      return Anchor(
        id: segments[i].id, top: tops[i] - view.contentOffset.y, rowFirstID: segments[first].id,
        rowTop: tops[first] - view.contentOffset.y)
    }
    return nil
  }

  /// The offset that the rule asks for after a change of the layout.
  private func ruleTarget(_ anchor: Anchor?) -> (CGFloat, String)? {
    switch hold {
    case .end:
      return (maxOffset, "rule:end")
    case .pinned(var id):
      // The sent message's row changed its ID (the server's copy replaced
      // the pending one): the pin moves to your last message.
      if frame(id) == nil, let last = lastUser(before: segments.count) {
        if last == pinPrevious {
          // The sent message is gone (the Send failed): the end again.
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
      // Auto-Scroll: the reply filled the room; from now on the end holds.
      if autoScroll && maxOffset > pinned + 0.5 {
        hold = .end
        return (maxOffset, "rule:end-after-pin")
      }
      return (pinned, "rule:pinned")
    case .free:
      guard let anchor else { return nil }
      // Within the offsets the view can have: at the top or the end, the
      // place stays as close as it can (UIKit clamps it there too).
      if let frame = frame(anchor.id) { return (clamp(frame.minY - anchor.top), "rule:keep-first-visible") }
      guard let frame = frame(anchor.rowFirstID) else { return nil }
      return (clamp(frame.minY - anchor.rowTop), "rule:keep-first-visible-row")
    }
  }

  private func clamp(_ y: CGFloat) -> CGFloat { min(max(y, -view.contentInset.top), maxOffset) }

  /// The target that `targetContentOffset(forProposedContentOffset:)`
  /// gives UIKit while a layout change is applied.
  private(set) var pendingTarget: CGFloat?

  /// Apply a change of the model (segments, heights, insets): new frames,
  /// then the offset by the rule, in the same pass (no frame shows the
  /// old offset with the new layout).
  /// The changes of the items for UIKit: all new, or a difference.
  enum ItemChanges {
    case none
    case reload
    case difference(removed: [IndexPath], inserted: [IndexPath])
  }

  /// A pass runs (`applyLayout`): a pass asked for inside it does not nest.
  private var passDepth = 0
  /// A pass with item changes was asked for inside another: the pass
  /// after it reloads the items.
  private var passAgainReload = false
  /// The cells' new heights wait for one pass on the next turn of the main
  /// queue (`reported`).
  private var heightPassScheduled = false

  private func applyLayout(
    reason: String, anchor before: Anchor?, reload: Bool, changed: [IndexPath] = [], items: ItemChanges? = nil
  ) {
    // Never nested: a pass inside another changed and freed cells that the
    // outer pass's `layoutIfNeeded` still laid out (a crash in UIKit's
    // `layoutSublayersOfLayer`, on a freed cell content view). The frames
    // come from the heights, so the next pass has every change.
    if passDepth > 0 {
      // Item changes that did not go in: the next pass reloads the items.
      var itemsChanged = reload || !changed.isEmpty
      if let items, case .none = items {} else if items != nil { itemsChanged = true }
      if itemsChanged { passAgainReload = true }
      scheduleHeightPass()
      return
    }
    passDepth += 1
    defer { passDepth -= 1 }
    // Never animated: the pass can run inside an animated SwiftUI
    // transaction, and UIKit then animates its own adjustment of the offset
    // for the new content size (`_adjustContentOffsetIfNecessary` in
    // `performWhileAnimatingAutomaticContentOffsetAdjustments`): that scroll
    // animation went on for 0.3 s to an old place, over our offset.
    UIView.performWithoutAnimation {
      applyLayoutNow(reason: reason, anchor: before, items: items ?? (reload ? .reload : .none), changed: changed)
    }
  }

  private func applyLayoutNow(reason: String, anchor before: Anchor?, items: ItemChanges, changed: [IndexPath]) {
    var mark = CACurrentMediaTime()
    computeFrames()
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
      // The cells that stay are kept (a new part of a streaming reply does
      // not rebuild the cells on screen).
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
      // A glide goes on to its target; the view keeps what it shows now.
      let delta = (frame.minY - before.top) - view.contentOffset.y
      glideFrom += delta
      setOffset(view.contentOffset.y + delta)
    }
    // A pass can run inside another (a cell reports its height during
    // `layoutIfNeeded`): the outer pass's cause goes on.
    view.cause = outer.cause
    view.ruleTarget = outer.target
    pendingTarget = outer.target
    updateJumpState()
  }

  /// The insets of the keyboard (or of the bar) and the rule's offset, in
  /// the transaction's animation: the list moves as one piece with the
  /// composer. The rule still sets the target (at the end: keep the end;
  /// else the first visible segment stays, which needs no offset change).
  /// Only this change animates: the frames are the same (no row changed),
  /// so UIKit has no content-size adjustment to animate against us.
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
    // The cells that the new offset needs, without animation (none comes
    // in from a zero frame). UIKit's layout asks for the target: the rule's.
    pendingTarget = target?.0
    view.ruleTarget = target?.0
    UIView.performWithoutAnimation {
      view.cause = "keyboard layout"
      view.layoutIfNeeded()
      if let target, abs(view.contentOffset.y - target.0) > 0.5 {
        // Something moved it in the pass: the rule's place, at once.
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

  /// Not animated. While your finger is down or the view decelerates, the
  /// offset is set without stopping that scroll: it goes on from the new
  /// place.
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

  // MARK: Updates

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
    // While a reply streams, at most one update in 100 ms: the reply's
    // text grows about 10 to 20 times a second, and each update measures
    // and draws the growing part again. New rows, the keyboard, and the end
    // of the stream go through at once.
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
    rows = newRows
    state = newState
    let revealChanged = environment.reveal?.id != newEnvironment.reveal?.id
    environment = newEnvironment
    let old = segments
    // The first laid segment that is a row (not the top's marker): the
    // laid part starts there again. An older page goes in above it, and
    // `fill` measures and lays it, as at open (no wait, nothing moves).
    let oldLaidFrom = laidFrom
    // The state can be a step ahead of the rows of this update (the head is
    // in the state, not yet in the rows): the head's gap, the top, and First
    // wait for the rows.
    let headReady = newState.head.isEmpty || headRowCount > 0
    let oldLaid = old.indices.dropFirst(laidFrom).lazy.filter { old[$0].id != ChatSegments.edgeID }.map { old[$0].id }
    let buildStart = CACurrentMediaTime()
    segments = ChatSegments.build(
      newRows, headRowCount: headRowCount, hasGap: headReady && newState.hasGap, atStart: headReady && newState.atStart,
      hideThinking: environment.hideThinking, models: newState.availableModels, streaming: newState.streaming,
      working: newState.streaming
        ? (
          newState.compacting ? "Compacting…" : newState.workingMessage,
          newState.compacting ? newState.compactionStartedAt : nil
        ) : nil,
      environment: environment, cache: buildCache)
    // Centered columns have a different effective width at the same screen
    // size. Keep their height versions distinct and reconfigure live cells.
    if environment.centerMessages {
      for i in segments.indices { segments[i].version = ~segments[i].version }
    }
    stops = ConversationView.jumpStops(newRows)
    index = Dictionary(segments.enumerated().map { ($1.id, $0) }, uniquingKeysWith: { first, _ in first })
    StreamProbe.shared.add("build", since: buildStart)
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
    // The keyboard's motion: the insets and the rule's offset go into the
    // keyboard's animation together (below), when nothing else changes in
    // this update.
    // The keyboard's change comes inside UIKit's keyboard animation block
    // (its duration and curve); a bar's change can come in an animated
    // SwiftUI transaction.
    let inKeyboardBlock = UIView.inheritedAnimationDuration > 0
    let animate: ((@escaping () -> Void) -> Void)? = inKeyboardBlock ? { $0() } : animate
    // Not with a new size (a rotation with the keyboard up): the resize
    // lays the list again, and the rule follows it, at once.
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
    // The laid part starts at the same segment (a page of older rows above
    // it goes in later, by `fill`).
    // The first that is still there: the first row of the tail can change
    // its ID when an older page brings the start of its turn.
    laidFrom = oldLaid.lazy.compactMap { self.index[$0] }.first ?? 0
    // The top's marker stays laid when nothing went in above the first row.
    if laidFrom == 1 && oldLaidFrom == 0 { laidFrom = 0 }
    if old.count != segments.count || oldLaidFrom != laidFrom {
      EngineLog.write("update segments=\(old.count)->\(segments.count) laidFrom=\(oldLaidFrom)->\(laidFrom) atStart=\(newState.atStart) gap=\(newState.hasGap)"
      )
    }
    let oldIDs = old.map(\.id)
    let newIDs = segments.map(\.id)
    let sameIDs = oldIDs == newIDs
    var items = ItemChanges.none
    if !sameIDs {
      let difference = newIDs.difference(from: oldIDs)
      if difference.count <= 200 {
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
        items = .reload
      }
    }
    // The segments that stay but changed, at their new index.
    let oldVersions = Dictionary(old.map { ($0.id, $0.version) }, uniquingKeysWith: { first, _ in first })
    let changed: [IndexPath] =
      if case .reload = items { [] } else {
        segments.indices.filter { i in
          oldVersions[segments[i].id].map { $0 != segments[i].version } ?? false
        }.map { IndexPath(item: $0, section: 0) }
      }
    // Auto-Scroll off: what grows below does not move the view (the end
    // holds again when nothing grew). The keyboard keeps the end.
    let follows = autoScroll || insetsChanged
    if hold == .end && !follows { hold = .free }
    if animatesInsets, let animate, case .none = items, changed.isEmpty {
      animateInsets(newInsets, anchor: before, animate: animate)
    } else {
      if animatesInsets {
        // Rows changed in the same update: as before, at once.
        view.cause = "insets"
        UIView.performWithoutAnimation {
          view.contentInset = newInsets
          view.verticalScrollIndicatorInsets = newInsets
        }
        view.cause = nil
      }
      applyLayout(
        reason: insetsChanged ? "insets" : "update", anchor: before, reload: false, changed: changed, items: items)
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

  /// The open: the segments of the last 2.5 screens, measured now; the
  /// rest by `fill`. The first frame shows the end.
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

  /// The older segments, measured a few at a time (about 6 ms in each
  /// frame), from the end up; each batch goes in above with its exact
  /// height, by the rule.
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
    }
  }

  /// A new width or text size: every height has a new key. The view
  /// keeps its first visible segment (or the end): it and the segments
  /// below are measured now, inside UIKit's layout pass; those above go in
  /// by `fill`, as at open. The offset follows the rule after UIKit's
  /// layout.
  private var resizeTarget: (CGFloat, String)?
  /// The place before a new frame size.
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
      // As at open: at least 2.5 screens, so that the first frame is full.
      var used = (laidFrom..<segments.count).reduce(CGFloat(0)) { $0 + measure($1) + segments[$1].spacing }
      while laidFrom > 0 && used < view.bounds.height * 2.5 {
        laidFrom -= 1
        used += measure(laidFrom) + segments[laidFrom].spacing
      }
      // The top's marker stays laid with the first row.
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

  /// Lay out everything now (a jump to a segment that is not laid yet).
  private func layAll() {
    guard laidFrom > 0 else { return }
    let before = anchor()
    laidFrom = 0
    applyLayout(reason: "lay-all", anchor: before, reload: false)
  }

  /// A cell's real height changed.
  /// A cell's height, for the version of the segment that it drew (a
  /// report of an older version, while a reply streams, is not the height
  /// of the new one).
  ///
  /// The report comes from the cell's SwiftUI layout, inside UIKit's layout
  /// of the collection view (ours in `applyLayoutNow`, or UIKit's at the
  /// frame's commit). A pass there changed and freed cells that this
  /// layout still walked: the crash of build 202612182030 in
  /// `layoutSublayersOfLayer`. The height is kept at once; the pass runs
  /// on the next turn of the main queue, after that layout, one for all the
  /// reports of the frame.
  fileprivate func reported(_ id: String, version: Int, height: CGFloat) {
    guard opened, let i = index[id], i >= laidFrom, segments[i].version == version else { return }
    let was = exact(i)
    guard heights.report(segments[i], width: width, size: sizeKey, height: height) else { return }
    EngineLog.write(String(format: "cell height %@ measured=%.1f cell=%.1f", id, was ?? -1, height))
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
      guard self.opened, self.view != nil else { return }
      self.applyLayout(reason: reload ? "deferred" : "cell-height", anchor: self.anchor(), reload: reload)
    }
  }

  // MARK: Send, jumps

  /// A sent message that is not in the segments yet (SwiftUI's change
  /// comes before the update with its row): pinned at that update.
  private var pendingPin: String?

  /// Your message before the pinned one: when the pin would move to it,
  /// the sent message is gone (a failed Send puts its text back in the
  /// composer).
  private var pinPrevious: String?

  private func lastUser(before index: Int) -> String? {
    segments[..<min(index, segments.count)].last { if case .user = $0.kind { true } else { false } }?.id
  }

  func pin(_ id: String) {
    // The message before a failed Send became your last one again: not a
    // new message.
    if id == pinPrevious, case .end = hold { return }
    guard frame(id) != nil else {
      pendingPin = id
      return
    }
    pendingPin = nil
    pinPrevious = index[id].flatMap { lastUser(before: $0) }
    // The room grows in this pass, with the view kept; then one glide to
    // the message, and the hold keeps it there.
    roomFor = id
    hold = .free
    applyLayout(reason: "pin", anchor: anchor(), reload: false)
    hold = .pinned(id)
    glide(to: id)
    logSend(id)
  }

  func jumpLatest() {
    jumpTarget = nil
    roomFor = nil
    hold = .free
    applyLayout(reason: "latest", anchor: anchor(), reload: false)
    hold = .end
    glide(to: nil)
  }

  /// First: when the first message is loaded, one glide to the top;
  /// else the first page (the head) loads, then the same.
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

  /// Waiting for the head after First.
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

  // MARK: History

  /// The top's marker or the gap within a screen of the view: load the
  /// page there. The gap loads from the side it came from: from above (it
  /// is in the lower half of the view), the next page of the head goes in
  /// below the rows on screen; from below, an older page goes in above
  /// them. The rule keeps the first visible segment in both.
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

  /// To the previous or next message of yours, as on the web: Previous is
  /// the last one above the line under the bar, Next the first below it,
  /// each one that the view can move to.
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

  // MARK: Glide

  /// One animated scroll: a critically damped spring (0.38 s, no bounce)
  /// toward a target that is read again on each frame, so it ends on it.
  private var glideLink: CADisplayLink?
  private var glideStart: CFTimeInterval = 0
  private var glideFrom: CGFloat = 0
  private var glideMoved = false
  private var glideTarget: () -> CGFloat? = { nil }

  /// To a message under the bar, or to the end (nil).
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
    // A far jump (more than 3 screens): the view goes at once to 2 screens
    // before the target, then glides those 2 screens. A glide over tens of
    // thousands of points draws new cells in each frame and drops frames;
    // the last 2 screens show the direction and where it lands.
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
  }

  // MARK: Scrolling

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

  /// After your scroll: at the end, the end holds again.
  private func settle() {
    guard dragged else { return }
    dragged = false
    if view.contentOffset.y >= maxOffset - 2 { hold = .end }
  }

  func scrollViewDidScroll(_ scrollView: UIScrollView) {
    loadHistoryIfNear()
    updateJumpState()
  }

  // MARK: Jump buttons

  /// What the jump buttons can do now.
  let jumpState = ChatJumpState()
  /// Your messages: the stops of Previous and Next (`jumpStops`).
  private var stops: [String] = []

  fileprivate func updateJumpState() {
    guard opened, view != nil else { return }
    let y = view.contentOffset.y
    let atTop = y <= -view.contentInset.top + 1
    // The end is the last segment, not the room below it.
    let lastBottom = segments.indices.last.map { tops.indices.contains($0) ? tops[$0] + sizes[$0] : 0 } ?? 0
    let atBottom = lastBottom <= y + view.bounds.height - view.contentInset.bottom + 2
    let current = clamp(y)
    var previous = false
    var next = false
    for id in stops {
      guard let frame = frame(id) else {
        // Not laid yet: above the laid part.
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
  }

  @objc private func tapped() {
    UIApplication.shared.sendAction(#selector(UIResponder.resignFirstResponder), to: nil, from: nil, for: nil)
  }

  func gestureRecognizer(
    _ gestureRecognizer: UIGestureRecognizer,
    shouldRecognizeSimultaneouslyWith otherGestureRecognizer: UIGestureRecognizer
  ) -> Bool { true }

  func scrollViewShouldScrollToTop(_ scrollView: UIScrollView) -> Bool {
    // The status bar: to the first message, by the same glide.
    jumpFirst()
    return false
  }

  // MARK: Data source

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
    // VoiceOver reads a segment's elements together, in order (a code
    // block's sideways scroller came after the other segments).
    cell.shouldGroupAccessibilityChildren = true
    return cell
  }

  // MARK: Log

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

/// The display link's target (it keeps the controller weakly).
@MainActor private final class ChatGlideTarget: NSObject {
  weak var controller: ChatController?
  init(_ controller: ChatController) { self.controller = controller }
  @objc func step(_ link: CADisplayLink) {
    guard let controller else { return link.invalidate() }
    controller.step(link)
  }
}

// MARK: - Layout

/// The frames of the laid segments, from the controller: exact, so the
/// content size and every frame are final when UIKit asks.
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
      // The segments are in order: the first that reaches the rect.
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

  /// UIKit's own offset changes during a layout update go to the rule's
  /// target.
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

// MARK: - Jump buttons

/// What the jump buttons can do now (set only when a value changes: it is
/// read by SwiftUI, and the scroll sets it on each frame).
@MainActor @Observable final class ChatJumpState {
  private(set) var first = false
  private(set) var previous = false
  private(set) var next = false
  private(set) var atBottom = true
  private(set) var loadingFirst = false

  /// Whether a button has something to do (else the row goes away).
  var any: Bool { first || previous || next || !atBottom }
  var values: [Bool] { [first, previous, next, atBottom, loadingFirst] }

  func set(first: Bool, previous: Bool, next: Bool, atBottom: Bool, loadingFirst: Bool) {
    if self.first != first { self.first = first }
    if self.previous != previous { self.previous = previous }
    if self.next != next { self.next = next }
    if self.atBottom != atBottom { self.atBottom = atBottom }
    if self.loadingFirst != loadingFirst { self.loadingFirst = loadingFirst }
  }
}

/// A round jump button, as on the web (`ConversationJumpButtons`). A button
/// with nothing to do hides but keeps its place, so a button does not move
/// under your finger when another one comes.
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

/// The web's spinner on a jump button (`app-shell-conversation.tsx`): the
/// `loader-circle` icon 2 pt larger than the button, with a 1.5 stroke, in
/// the accent color. The first page loads, or a reply streams below.
private struct ChatSpinnerRing: View {
  @Environment(\.accessibilityReduceMotion) private var reduceMotion

  var body: some View {
    SpinnerArc(color: UIColor(Color.accentColor), turning: !reduceMotion, stroke: 1.5)
      .allowsHitTesting(false)
      .accessibilityHidden(true)
  }
}
