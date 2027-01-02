import SwiftUI

struct ConversationRowView: View {
  let row: ConversationView.Row
  var streaming = false

  var body: some View {
    #if DEBUG
      let _ = Perf.count("rowBody")
    #endif
    if case .user(let user) = row.item {
      if let notice = AgentNotice.parse(user.text) {
        NoticeView(notice: notice, item: user, key: "notice:\(row.id)")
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
  @State private var bubbleWidth: CGFloat = 0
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
            .contextMenu {
              if item.text.isEmpty, item.forkEntryId != nil {
                Button("Edit", icon: .edit) { store.edit(item) }.disabled(streaming)
              }
            }
          }
        }
      }
      if !item.text.isEmpty {
        bubble
          .onGeometryChange(for: CGFloat.self) { $0.size.width } action: { bubbleWidth = $0 }
          .opacity(item.queued == true ? 0.6 : 1)
          .contextMenu {
            CopyButton(text: item.text)
            if item.forkEntryId != nil {
              Button("Edit", icon: .edit) {
                store.edit(item)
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

struct CopyButton: View {
  let text: String

  var body: some View {
    Button("Copy", icon: .copy) {
      UIPasteboard.general.string = text
      UIImpactFeedbackGenerator(style: .light).impactOccurred()
    }
  }
}

struct CopyAnswerButton: View {
  let text: String
  @State private var copied = 0
  @State private var showsCheck = false

  var body: some View {
    Button {
      MarkdownClipboard.copy(text)
      copied += 1
      showsCheck = true
    } label: {
      Image(icon: showsCheck ? .check : .copy)
        .font(.footnote)
        .contentTransition(.symbolEffect(.replace))
        .foregroundStyle(.secondary)
        .padding(4)
        .frame(minWidth: 32, minHeight: 32)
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

struct BlockView: View {
  let entry: TurnEntry
  let hideThinking: Bool

  static func thinkingTitle(_ thinking: ThinkingBlock) -> String {
    thinking.summaryLabel?.isEmpty == false ? thinking.summaryLabel! : "Thinking"
  }

  var body: some View {
    switch entry.block {
    case .text(let text):
      MarkdownView(text: text.text)
        .foregroundStyle(text.isError == true ? AnyShapeStyle(.red) : AnyShapeStyle(.primary))
        .textSelection(.enabled)
    case .thinking(let thinking):
      if hideThinking {
        let time = RowTime(start: thinking.startedAt, end: thinking.endedAt)
        TraceRow(key: "thinking:\(entry.id)", status: entry.streaming ? .running : .normal, time: time) {
          Text(Self.thinkingTitle(thinking))
            .lineLimit(1)
            .modifier(Shimmer(active: entry.streaming))
            .accessibilityLabel(Self.thinkingTitle(thinking) + (time?.spoken ?? ""))
        } content: {
          ThinkingText(text: thinking.text)
        }
      } else {
        ThinkingText(text: thinking.text)
      }
    case .tool(let tool):
      ToolCallView(block: tool, key: "tool:\(entry.id)")
    case .compaction(let block):
      CompactionRow(block: block, key: "compaction:\(entry.id)")
    case .other:
      EmptyView()
    }
  }
}

struct StepBody: View {
  let entry: TurnEntry

  var body: some View {
    Group {
      switch entry.block {
      case .tool(let tool):
        VStack(alignment: .leading, spacing: 8) {
          ToolBody(block: tool)
          ToolImages(block: tool)
        }
      case .thinking(let thinking): ThinkingText(text: thinking.text)
      default: EmptyView()
      }
    }
    .font(.subheadline)
    .foregroundStyle(.secondary)
    .padding(.vertical, 4)
  }
}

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

private struct CompactionRow: View {
  let block: CompactionBlock
  let key: String

  var body: some View {
    TraceRow(key: key, rail: false, time: RowTime(start: block.startedAt, end: block.endedAt)) {
      Text(label).fontWeight(.medium).foregroundStyle(.primary).lineLimit(1)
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
    .padding(.vertical, 5)
    .background(Color(.secondarySystemBackground).opacity(0.5), in: .rect(cornerRadius: 12))
    .overlay(RoundedRectangle(cornerRadius: 12).stroke(Color(.separator), lineWidth: 0.5))
  }

  private var label: String {
    guard let tokens = block.tokensBefore, tokens > 0 else { return "Compaction" }
    if let after = block.estimatedTokensAfter, after > 0 {
      return "Compaction: \(Int(tokens).formatted()) → ~\(Int(after).formatted()) tokens"
    }
    return "Compaction: Compacted from \(Int(tokens).formatted()) tokens"
  }
}

struct NoticeView: View {
  let notice: AgentNotice
  let item: UserItem
  let key: String
  @Environment(\.openAgentPath) private var openAgentPath
  @Environment(\.dynamicTypeSize) private var typeSize

  private var tone: Color {
    switch notice.tone {
    case .normal: notice.isMessage ? .accentColor : .green
    case .attention: .orange
    case .muted: .secondary
    case .error: .red
    }
  }

  private var time: RowTime? {
    notice.duration.map(RowTime.init(text:)) ?? item.receivedAt.flatMap { RowTime(start: item.workStartedAt, end: $0) }
  }

  var body: some View {
    TraceRow(key: key, rail: false, time: time) {
      HStack(spacing: 6) {
        Image(icon: notice.symbol).font(.footnote).foregroundStyle(tone).stepSlot()
        Text(notice.agentId ?? notice.label).fontWeight(.medium).lineLimit(1).layoutPriority(1)
        if notice.tone != .normal {
          Text(notice.state).fontWeight(.medium).foregroundStyle(tone).lineLimit(1).layoutPriority(1)
        }
        if !notice.summary.isEmpty && !typeSize.isAccessibilitySize {
          Text(notice.summary).foregroundStyle(.primary).lineLimit(1)
        }
      }
      .accessibilityElement(children: .ignore)
      .accessibilityLabel("\(notice.heading.sender). \(notice.summary)\(time?.spoken ?? "")")
    } content: {
      details
    }
    .padding(.horizontal, 10)
    .padding(.vertical, 3)
    .background(Color(.secondarySystemBackground).opacity(0.6), in: .rect(cornerRadius: 10))
    .overlay(RoundedRectangle(cornerRadius: 10).stroke(Color(.separator).opacity(0.6), lineWidth: 0.5))
    .contextMenu {
      CopyButton(text: item.text)
      if let path = notice.localAgentPath {
        Button("Open \(notice.agentId ?? "")", icon: .agent) { openAgentPath(path) }
      }
    }
    .accessibilityIdentifier("notice")
    if notice.asksQuestion, notice.localAgentPath != nil, let id = notice.agentId {
      ChildQuestionCard(id: id, report: notice.body)
    }
  }

  private var details: some View {
    VStack(alignment: .leading, spacing: 8) {
      CappedBox(padding: 12) {
        VStack(alignment: .leading, spacing: 12) {
          if !notice.body.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty {
            if notice.markdown { MarkdownView(text: notice.body) } else { PlainOutput(text: ToolText.clip(notice.body)) }
          }
          if let command = notice.command {
            OutputSection(title: notice.kind == .watch ? "Checked" : "Command", text: command)
          }
          if let output = notice.output {
            OutputSection(title: notice.kind == .watch ? "Last check" : "Last output", text: output)
          }
          if let hint = notice.hint {
            Text(hint).font(.caption).foregroundStyle(.secondary)
          }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
      }
      if let path = notice.localAgentPath {
        Button("Open \(notice.agentId ?? "")", icon: .agent) { openAgentPath(path) }
          .font(.footnote.weight(.medium))
          .buttonStyle(.bordered)
          .controlSize(.small)
      }
    }
  }
}

struct OpenFileCard: View {
  @Environment(ConversationStore.self) private var store
  let block: ToolBlock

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

  static func label(_ target: FileTarget) -> String { target.label }
}
