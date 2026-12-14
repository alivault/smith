import SwiftUI

/// A row of the conversation: a user message (or a notice), or the
/// assistant items of a turn.
struct ConversationRowView: View {
  let row: ConversationView.Row
  let hideThinking: Bool
  /// The agent's models, for the friendly model names in the footers.
  var models: [ModelOption] = []
  /// A reply streams (Edit is off). A value, not a read of the store's
  /// state: a bubble that read the state was drawn again at each token.
  var streaming = false

  var body: some View {
    #if DEBUG
      let _ = Perf.count("rowBody")
    #endif
    if !row.assistants.isEmpty {
      AssistantTurnView(items: row.assistants, hideThinking: hideThinking, models: models)
    } else if case .user(let user) = row.item {
      if let notice = AgentNotice.parse(user.text) {
        NoticeView(notice: notice, text: user.text, key: "notice:\(row.id)")
      } else {
        UserMessageView(item: user, streaming: streaming)
      }
    }
  }
}

struct UserMessageView: View {
  @Environment(ConversationStore.self) private var store
  let item: UserItem
  var streaming = false
  /// The bubble's width, for the long-press preview.
  @State private var bubbleWidth: CGFloat = 0
  /// A long message lifts at most this high (its top part), as Messages
  /// keeps the menu on screen.
  private static let maxPreviewHeight: CGFloat = 480

  var body: some View {
    VStack(alignment: .trailing, spacing: 6) {
      if let images = item.images, !images.isEmpty {
        HStack {
          ForEach(images, id: \.url) { image in
            let url = store.client.resource(image.url)
            RemoteImage(url: url) { _ in Color(.secondarySystemBackground) }
            .frame(width: 96, height: 96)
            .clipShape(.rect(cornerRadius: 12))
            .lightboxSource(url, label: "Attached image")
          }
        }
      }
      if !item.text.isEmpty {
        bubble
          .onGeometryChange(for: CGFloat.self) { $0.size.width } action: { bubbleWidth = $0 }
          .opacity(item.queued == true ? 0.6 : 1)
          // A long press: Copy and Edit, with the whole bubble as the
          // preview: its width, all its lines (up to a height), its shape.
          // A preview without a width took one line, cut short.
          .contextMenu {
            CopyButton(text: item.text)
            if item.forkEntryId != nil {
              Button("Edit", icon: .edit) {
                Task { await store.edit(item) }
              }
              .disabled(streaming)
            }
          } preview: {
            preview
          }
      }
    }
    .frame(maxWidth: .infinity, alignment: .trailing)
    .padding(.leading, 48)
  }

  private var preview: some View {
    Text(item.text)
      .fixedSize(horizontal: false, vertical: true)
      .padding(.horizontal, 14)
      .padding(.vertical, 9)
      .frame(width: bubbleWidth > 0 ? bubbleWidth : nil, alignment: .leading)
      .frame(maxHeight: Self.maxPreviewHeight, alignment: .top)
      .clipped()
      .foregroundStyle(.white)
      .background(Color.accentColor, in: .rect(cornerRadius: 18))
      .contentShape(.contextMenuPreview, .rect(cornerRadius: 18))
  }

  private var bubble: some View {
    Text(item.text)
      .textSelection(.enabled)
      .padding(.horizontal, 14)
      .padding(.vertical, 9)
      .foregroundStyle(.white)
      .background(Color.accentColor, in: .rect(cornerRadius: 18))
      .contentShape(.contextMenuPreview, .rect(cornerRadius: 18))
  }
}

/// The footer of a finished turn, as on the web: the copy button, the
/// model, and when the agent stopped ("claude-opus-5-5 · 11:30 AM").
struct TurnFooter: View {
  let copyText: String
  let model: String?
  let endedAt: Double?

  var body: some View {
    let copy = !copyText.isEmpty
    if copy || model != nil || endedAt != nil {
      HStack(spacing: 6) {
        if copy {
          CopyAnswerButton(text: copyText)
            .padding(.leading, -8)
            .padding(.trailing, -4)
        }
        if let model {
          Text(model)
            .lineLimit(1)
            .truncationMode(.tail)
        }
        if let endedAt {
          let date = Date(timeIntervalSince1970: endedAt / 1000)
          if model != nil {
            Text("·").accessibilityHidden(true)
          }
          Text(Self.format(date))
            .monospacedDigit()
            .fixedSize()
            .help(date.formatted(date: .complete, time: .standard))
            .contextMenu {
              Text(date.formatted(date: .complete, time: .standard))
            }
            .accessibilityLabel("Finished at \(Self.format(date))")
        }
      }
      .font(.footnote)
      .foregroundStyle(.secondary)
      .frame(minHeight: 32)
    }
  }

  /// The time today, "Mon 3:42 PM" within 6 days, else "Nov 28, 3:42 PM"
  /// (with the year when it is another year): `formatTurnEnd`.
  static func format(_ date: Date, now: Date = .now) -> String {
    let time = date.formatted(date: .omitted, time: .shortened)
    let calendar = Calendar.current
    if calendar.isDate(date, inSameDayAs: now) { return time }
    if now.timeIntervalSince(date) < 6 * 86_400 {
      return "\(date.formatted(.dateTime.weekday(.abbreviated))) \(time)"
    }
    let sameYear = calendar.component(.year, from: date) == calendar.component(.year, from: now)
    let day = sameYear
      ? date.formatted(.dateTime.month(.abbreviated).day())
      : date.formatted(.dateTime.month(.abbreviated).day().year())
    return "\(day), \(time)"
  }
}

/// "Copy" for a context menu: the text to the pasteboard, with a light tap.
struct CopyButton: View {
  let text: String

  var body: some View {
    Button("Copy", icon: .copy) {
      UIPasteboard.general.string = text
      UIImpactFeedbackGenerator(style: .light).impactOccurred()
    }
  }
}

/// The copy button at the end of a finished turn, as on the web: it shows
/// a checkmark ("Copied") for 1.4 s.
struct CopyAnswerButton: View {
  let text: String
  @State private var copied = 0
  @State private var showsCheck = false

  var body: some View {
    Button {
      UIPasteboard.general.string = text
      copied += 1
      showsCheck = true
    } label: {
      Image(icon: showsCheck ? .check : .copy)
        .font(.footnote)
        .contentTransition(.symbolEffect(.replace))
        .foregroundStyle(.secondary)
        // Room around a large icon (Dynamic Type): the footer pulls the
        // button 4 pt toward its text.
        .padding(4)
        .frame(minWidth: 32, minHeight: 32)
        // 44 pt to tap (HIG), without a taller footer.
        .contentShape(.rect.inset(by: -6))
    }
    .buttonStyle(.plain)
    .accessibilityLabel(showsCheck ? "Copied" : "Copy")
    .sensoryFeedback(.impact(weight: .light), trigger: copied)
    .task(id: copied) {
      guard copied > 0 else { return }
      try? await Task.sleep(for: .seconds(1.4))
      if !Task.isCancelled { showsCheck = false }
    }
  }
}

/// The assistant items of a turn, as on the web: when the turn is done, the
/// work before the final answer (thinking, tools, text between them) is one
/// "Worked for 4m 3s" line that opens; the final answer stays outside.
struct AssistantTurnView: View {
  let items: [AssistantItem]
  let hideThinking: Bool
  var models: [ModelOption] = []

  /// One block of the turn, with a key that stays while the turn grows.
  struct Entry: Identifiable {
    var id: String
    var block: AssistantBlock
    var streaming: Bool
  }

  var entries: [Entry] {
    var result: [Entry] = []
    for (itemIndex, item) in items.enumerated() {
      for (blockIndex, block) in item.blocks.enumerated() {
        let base: String
        if case .tool(let tool) = block, let callId = tool.callId {
          base = "call:\(callId)"
        } else {
          base = block.blockKey ?? "\(item.itemKey ?? "item-\(itemIndex)"):\(blockIndex)"
        }
        result.append(Entry(id: base, block: block, streaming: item.isStreaming))
      }
    }
    return result.filter { entry in
      if case .other = entry.block { return false }
      if case .thinking(let thinking) = entry.block {
        return !thinking.text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
          || thinking.summaryLabel?.isEmpty == false
      }
      return true
    }
  }

  var working: Bool {
    items.contains { item in
      item.isStreaming || item.done == false
        || item.blocks.contains { if case .tool(let tool) = $0 { tool.running } else { false } }
    }
  }

  /// "Worked for 4m 3s", from the first start to the last end.
  var workLabel: String {
    var start: Double?
    var end: Double?
    for item in items {
      guard let started = item.startedAt else { continue }
      start = min(start ?? started, started)
      let ended = item.endedAt ?? started
      end = max(end ?? ended, ended)
    }
    guard let start, let end, end > start else { return "Worked" }
    let seconds = max(1, Int(((end - start) / 1000).rounded()))
    let hours = seconds / 3600
    let minutes = (seconds % 3600) / 60
    if hours > 0 { return "Worked for \(hours)h \(minutes)m" }
    if minutes > 0 { return "Worked for \(minutes)m \(seconds % 60)s" }
    return "Worked for \(seconds)s"
  }

  /// The model of the turn's last answer: its short name from the
  /// agent's models, as the composer shows it ("Opus 4.5"); else as the
  /// web names it (the name, or the ID).
  var modelLabel: String? {
    guard let model = items.last(where: { $0.model != nil })?.model else { return nil }
    if models.contains(where: { $0.id == model.id && ($0.provider == model.provider || model.provider == nil) }) {
      let short = ModelOption.shortLabel(model, in: models).trimmingCharacters(in: .whitespaces)
      if !short.isEmpty { return short }
    }
    let label = model.name?.isEmpty == false ? model.name! : model.id.replacingOccurrences(
      of: "^gpt", with: "GPT", options: [.regularExpression, .caseInsensitive])
    let trimmed = label.trimmingCharacters(in: .whitespaces)
    return trimmed.isEmpty ? nil : trimmed
  }

  /// When the agent stopped: the latest end of the turn's items (epoch ms).
  var endedAt: Double? {
    items.compactMap(\.endedAt).filter { $0 > 0 }.max()
  }

  /// The text the web's copy button copies: every text block of the turn
  /// (and compaction summaries), without the tools.
  var copyText: String {
    items.flatMap { item in
      item.blocks.compactMap { block -> String? in
        let text: String
        switch block {
        case .text(let block): text = block.text
        case .compaction(let block): text = block.summary
        default: return nil
        }
        return text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty ? nil : text
      }
    }
    .joined(separator: "\n\n")
    .trimmingCharacters(in: .whitespacesAndNewlines)
  }

  /// The first entry of the final answer (the text blocks at the end), or
  /// nil when there is no answer or nothing before it.
  static func answerStart(_ entries: [Entry]) -> Int? {
    var index = entries.count
    while index > 0, case .text = entries[index - 1].block { index -= 1 }
    return index > 0 && index < entries.count ? index : nil
  }

  var body: some View {
    let entries = entries
    let split = working ? nil : Self.answerStart(entries)
    VStack(alignment: .leading, spacing: 0) {
      if let split {
        TraceRow(key: "work:\(entries[0].id)") {
          Text(workLabel).lineLimit(1)
        } content: {
          BlockList(entries: Array(entries[..<split]), hideThinking: hideThinking)
        }
        BlockList(entries: Array(entries[split...]), hideThinking: hideThinking)
          .padding(.top, 16)
      } else {
        BlockList(entries: entries, hideThinking: hideThinking)
      }
      if !working {
        TurnFooter(copyText: copyText, model: modelLabel, endedAt: endedAt)
          .padding(.top, 4)
      }
    }
    .frame(maxWidth: .infinity, alignment: .leading)
  }
}

/// Blocks with the web's spacing: 16 pt, and 8 pt between two lines (tool,
/// thinking) in a row.
struct BlockList: View {
  let entries: [AssistantTurnView.Entry]
  let hideThinking: Bool

  static func isLine(_ block: AssistantBlock, hideThinking: Bool) -> Bool {
    switch block {
    case .tool(let tool): tool.name != "ask_user"
    case .thinking: hideThinking
    default: false
    }
  }

  private func isLine(_ block: AssistantBlock) -> Bool {
    switch block {
    case .tool(let tool): tool.name != "ask_user"
    case .thinking: hideThinking
    default: false
    }
  }

  var body: some View {
    VStack(alignment: .leading, spacing: 0) {
      ForEach(Array(entries.enumerated()), id: \.element.id) { index, entry in
        BlockView(entry: entry, hideThinking: hideThinking)
          .padding(
            .top, index == 0 ? 0 : (isLine(entry.block) && isLine(entries[index - 1].block) ? 8 : 16))
      }
    }
    .frame(maxWidth: .infinity, alignment: .leading)
  }
}

struct BlockView: View {
  let entry: AssistantTurnView.Entry
  let hideThinking: Bool

  @MainActor
  static func thinkingLabel(_ thinking: ThinkingBlock) -> String {
    let name = thinking.summaryLabel?.isEmpty == false ? thinking.summaryLabel! : "Thinking"
    guard let start = thinking.startedAt else { return name }
    let ms = (thinking.endedAt ?? Date.now.timeIntervalSince1970 * 1000) - start
    return thinking.endedAt == nil
      ? "\(name), running for \(TimeText.spoken(ms))" : "\(name), took \(TimeText.spoken(ms))"
  }

  var body: some View {
    switch entry.block {
    case .text(let text):
      // Narration text (`narration`) looks like any reply text, as on the web.
      MarkdownView(text: text.text)
        .foregroundStyle(text.isError == true ? AnyShapeStyle(.red) : AnyShapeStyle(.primary))
        .textSelection(.enabled)
    case .thinking(let thinking):
      if hideThinking {
        TraceRow(key: "thinking:\(entry.id)", status: entry.streaming ? .running : .normal) {
          HStack(spacing: 8) {
            Text(thinking.summaryLabel?.isEmpty == false ? thinking.summaryLabel! : "Thinking")
              .lineLimit(1)
              .modifier(Shimmer(active: entry.streaming))
            // It counts up while it streams: a start without an end.
            if let start = thinking.startedAt {
              Elapsed(start: start, end: thinking.endedAt)
            }
          }
          .accessibilityElement(children: .combine)
          .accessibilityLabel(Self.thinkingLabel(thinking))
        } content: {
          ThinkingText(text: thinking.text)
        }
      } else {
        ThinkingText(text: thinking.text)
      }
    case .tool(let tool):
      if tool.name == "ask_user" {
        QuestionCard(block: tool)
      } else if BrowserHandoffCard.isHandoff(tool) {
        BrowserHandoffCard(block: tool)
      } else if tool.name == "browser" {
        BrowserToolRow(block: tool, key: "tool:\(entry.id)")
      } else if tool.name == "open_file", !tool.isError, !tool.running, OpenFileCard.target(tool) != nil {
        OpenFileCard(block: tool)
      } else {
        ToolRow(block: tool, key: "tool:\(entry.id)")
      }
    case .compaction(let block):
      CompactionRow(block: block, key: "compaction:\(entry.id)")
    case .other:
      EmptyView()
    }
  }
}

/// Thinking text: muted, with no line of its own (as the web's
/// `CollapsedThinkingBlock`); in an open row, the row's rail is the line.
private struct ThinkingText: View {
  let text: String

  var body: some View {
    Text(text.trimmingCharacters(in: .whitespacesAndNewlines))
      .font(.subheadline)
      .foregroundStyle(.secondary)
      .textSelection(.enabled)
      .frame(maxWidth: .infinity, alignment: .leading)
  }
}

/// A compaction: a box that opens to the summary.
private struct CompactionRow: View {
  let block: CompactionBlock
  let key: String

  var body: some View {
    TraceRow(key: key, rail: false) {
      HStack(spacing: 8) {
        Text(label).fontWeight(.medium).foregroundStyle(.primary)
        if let start = block.startedAt {
          Elapsed(start: start, end: block.endedAt)
        }
      }
    } content: {
      VStack(alignment: .leading, spacing: 0) {
        Divider().padding(.bottom, 12)
        if block.summary.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty {
          Text("No compaction summary available.").font(.subheadline).foregroundStyle(.secondary)
        } else {
          MarkdownView(text: block.summary)
        }
      }
    }
    .padding(.horizontal, 12)
    .padding(.vertical, 8)
    .background(Color(.secondarySystemBackground).opacity(0.5), in: .rect(cornerRadius: 12))
    .overlay(RoundedRectangle(cornerRadius: 12).stroke(Color(.separator), lineWidth: 0.5))
  }

  private var label: String {
    guard let tokens = block.tokensBefore, tokens > 0 else { return "Compaction" }
    return "Compaction: Compacted from \(Int(tokens).formatted()) tokens"
  }
}

/// A notice from another agent, a job, a watch, or a timer: a light box
/// with the sender, its state, and a summary; open, the full text.
struct NoticeView: View {
  let notice: AgentNotice
  let text: String
  let key: String

  /// "[Job finished] npm test …" → ("Job", "finished", "npm test …").
  private var parts: (label: String, state: String, summary: String) {
    let title = notice.title
    guard title.hasPrefix("["), let close = title.firstIndex(of: "]") else { return (title, "", "") }
    let head = String(title[title.index(after: title.startIndex)..<close])
    let summary = title[title.index(after: close)...].trimmingCharacters(in: .whitespaces)
    if let colon = head.range(of: ": ") {
      return (String(head[..<colon.lowerBound]), String(head[colon.upperBound...]), summary)
    }
    let words = head.split(separator: " ", maxSplits: 1)
    return (String(words.first ?? ""), words.count > 1 ? String(words[1]) : "", summary)
  }

  private var tone: Color {
    let state = parts.state.lowercased()
    if state.contains("fail") || state.contains("lost") || state.contains("error") { return .red }
    if state.contains("question") || state.contains("wait") || state.contains("hang") || state.contains("timed out") {
      return .orange
    }
    if state.contains("stop") { return .secondary }
    return Color.primary.opacity(0.8)
  }

  var body: some View {
    let parts = parts
    TraceRow(key: key, rail: false) {
      HStack(spacing: 4) {
        Image(icon: notice.symbol)
          .font(.system(size: 13))
          .foregroundStyle(tone == Color.primary.opacity(0.8) ? Color.green : tone)
          .frame(width: 16, height: 16)
        Text(parts.label).fontWeight(.medium).lineLimit(1).fixedSize()
        if !parts.state.isEmpty {
          Text("·")
          Text(parts.state).fontWeight(.medium).foregroundStyle(tone).lineLimit(1).fixedSize()
        }
        if !parts.summary.isEmpty {
          Text(parts.summary).foregroundStyle(.primary).lineLimit(1).padding(.leading, 4)
        }
      }
    } content: {
      PlainOutput(text: ToolText.clip(text)).boxed()
    }
    .padding(.horizontal, 10)
    .padding(.vertical, 6)
    .background(Color(.secondarySystemBackground).opacity(0.6), in: .rect(cornerRadius: 10))
    .overlay(RoundedRectangle(cornerRadius: 10).stroke(Color(.separator).opacity(0.6), lineWidth: 0.5))
    // Not a prompt of yours: Copy only.
    .contextMenu { CopyButton(text: text) }
  }
}

/// The card of an `open_file` call (server `extensions/open-file.ts`), as
/// the web's: "Opened", the file and its lines, the agent's note, and Open,
/// which shows the file in the Files tab again, also long after the call.
struct OpenFileCard: View {
  @Environment(ConversationStore.self) private var store
  let block: ToolBlock

  /// The file of the call: a relative path from the folder of the call,
  /// absolute when the agent's folder changed since.
  static func target(_ block: ToolBlock, agentCwd: String? = nil) -> FileTarget? {
    let details = block.details?.asObject
    let args = block.args?.asObject
    guard let path = details?["path"]?.string ?? args?["path"]?.string, !path.isEmpty else { return nil }
    let line = (details?["line"] ?? args?["line"])?.number.map { Int($0) }
    let endLine = (details?["endLine"] ?? args?["end_line"])?.number.map { Int($0) }
    let full = FilePaths.target(path: path, eventCwd: details?["cwd"]?.string, agentCwd: agentCwd)
    return FileTarget(path: full, line: line, endLine: endLine)
  }

  var body: some View {
    let target = Self.target(block, agentCwd: store.state.cwd)
    let note = block.details?.asObject?["note"]?.string ?? block.args?.asObject?["note"]?.string
    HStack(spacing: 8) {
      HStack(spacing: 8) {
      Image(icon: .openedFile)
        .foregroundStyle(.secondary)
      Text("Opened")
        .fontWeight(.medium)
      Text(target.map { Self.label($0) } ?? "")
        .font(.system(.subheadline, design: .monospaced))
        .lineLimit(1)
        .truncationMode(.middle)
      if let note, !note.isEmpty {
        Text("· \(note)")
          .foregroundStyle(.secondary)
          .lineLimit(1)
      }
      }
      .accessibilityElement(children: .ignore)
      .accessibilityLabel("Opened \(target.map { Self.label($0) } ?? "")\(note.map { ", \($0)" } ?? "")")
      Spacer(minLength: 6)
      Button("Open") {
        if let target { store.fileToShow = FileTarget(path: target.path, line: target.line, endLine: target.endLine) }
      }
      .buttonStyle(.bordered)
      .controlSize(.mini)
      .accessibilityIdentifier("open-file-card-open")
    }
    .font(.subheadline)
    .foregroundStyle(.secondary)
  }

  /// The file's name from the agent's folder, or its short absolute path.
  static func label(_ target: FileTarget) -> String { target.label }
}
