import SwiftUI

struct ToolRenderer {
  var card: (@MainActor (ToolBlock, _ key: String) -> AnyView?)?
  var body: (@MainActor (ToolBlock) -> AnyView)?
  var summary: (@Sendable (ToolBlock) -> String?)?
  var summaryView: (@MainActor (ToolBlock) -> AnyView)?
  var spoken: (@MainActor (ToolBlock, ConversationStore?) -> String)?
  var label: (@Sendable (ToolBlock) -> String?)?
  var showImages = false
}

@MainActor
enum ToolRenderers {
  static func renderer(_ name: String?) -> ToolRenderer? { name.flatMap { table[$0] } }

  static var names: [String] { table.keys.sorted() }

  private static let table: [String: ToolRenderer] = {
    var table: [String: ToolRenderer] = [:]

    table["bash"] = ToolRenderer(body: { AnyView(BashBody(block: $0)) }, showImages: true)
    table["edit"] = ToolRenderer(
      body: { block in
        AnyView(Group { if ToolText.patch(block).isEmpty { DefaultToolBody(block: block) } else { EditBody(block: block) } })
      }, showImages: true)
    table["write"] = ToolRenderer(
      body: { block in
        AnyView(
          Group {
            if !block.isError, let content = ToolText.args(block)?["content"]?.string {
              CappedBox { CodeText(code: content, path: ToolText.path(ToolText.args(block))) }
            } else {
              DefaultToolBody(block: block)
            }
          })
      }, showImages: true)
    table["read"] = ToolRenderer(
      body: { block in
        AnyView(
          Group {
            if !block.running && !block.isError && !block.output.isEmpty {
              CappedBox { CodeText(code: ToolText.clip(block.output), path: ToolText.path(ToolText.args(block))) }
            } else {
              DefaultToolBody(block: block)
            }
          })
      }, showImages: true)

    table["ask_user"] = ToolRenderer(card: { block, _ in AnyView(QuestionCard(block: block)) })

    table["spawn_subagent"] = ToolRenderer(card: { block, key in AnyView(SubagentToolRow(block: block, key: key)) })

    table["open_file"] = ToolRenderer(card: { block, _ in
      guard !block.isError, !block.running, OpenFileCard.target(block) != nil else { return nil }
      return AnyView(OpenFileCard(block: block))
    })

    table["browser"] = ToolRenderer(
      card: { block, key in
        if BrowserHandoffCard.isHandoff(block) { return AnyView(BrowserHandoffCard(block: block)) }
        if UserTabCard.isRequest(block) { return AnyView(UserTabCard(block: block)) }
        return AnyView(BrowserToolRow(block: block, key: key))
      },
      body: { AnyView(ImageResultBody(block: $0)) },
      summary: ToolSummaries.table["browser"], showImages: true)
    for name in ["preview", "preview_screenshot", "browser_screenshot"] {
      table[name] = ToolRenderer(
        body: { AnyView(ImageResultBody(block: $0)) }, summary: ToolSummaries.table[name], showImages: true)
    }

    table["show"] = ToolRenderer(card: { block, _ in AnyView(ShowCard(block: block)) })

    table["run_tests"] = ToolRenderer(
      body: { AnyView(RunTestsBody(block: $0)) }, summary: ToolSummaries.table["run_tests"])
    table["git_diff"] = ToolRenderer(
      body: { AnyView(GitDiffBody(block: $0)) }, summary: ToolSummaries.table["git_diff"])
    table["gh_checks"] = ToolRenderer(
      body: { AnyView(GHChecksBody(block: $0)) }, summary: ToolSummaries.table["gh_checks"])

    table["terminal"] = ToolRenderer(
      summaryView: { AnyView(TerminalSummary(block: $0)) },
      spoken: { block, store in TerminalSummary.spoken(block, store: store) },
      label: { TerminalCall.label($0) })

    table["todo"] = ToolRenderer(
      body: { AnyView(TodoToolBody(block: $0)) },
      summary: ToolSummaries.table["todo"])

    table["job_start"] = ToolRenderer(
      card: { block, _ in
        guard JobStartCard.isLive(block) else { return nil }
        return AnyView(JobStartCard(block: block))
      },
      summary: ToolSummaries.table["job_start"])

    for (name, summary) in ToolSummaries.table {
      if table[name] == nil {
        table[name] = ToolRenderer(summary: summary)
      } else if table[name]?.summary == nil {
        table[name]?.summary = summary
      }
    }
    return table
  }()
}

struct ToolCallView: View {
  let block: ToolBlock
  let key: String

  var body: some View {
    if let card = ToolRenderers.renderer(block.name)?.card?(block, key) {
      card
    } else {
      ToolRow(block: block, key: key)
    }
  }
}

struct BashBody: View {
  let block: ToolBlock

  var body: some View {
    TerminalBox(text: text, isError: block.isError)
  }

  private var text: String {
    let call = ToolText.callText(block)
    let output = block.output.trimmingCharacters(in: .whitespacesAndNewlines)
    let joined = [call, output].filter { !$0.isEmpty }.joined(separator: "\n\n")
    return ToolText.clip(joined.isEmpty ? ToolText.outputText(block) : joined)
  }
}

struct EditBody: View {
  let block: ToolBlock

  var body: some View {
    VStack(alignment: .leading, spacing: 12) {
      CappedBox { DiffText(patch: ToolText.patch(block)) }
      if let extra { PlainOutput(text: extra, isError: block.isError).boxed() }
    }
  }

  private var extra: String? {
    let output = block.output.split(separator: "\n", omittingEmptySubsequences: false)
      .filter { $0.firstMatch(of: #/^Successfully replaced \d+ block\(s\) in .+\.$/#) == nil }
      .joined(separator: "\n").trimmingCharacters(in: .whitespacesAndNewlines)
    return output.isEmpty || output == ToolText.patch(block) ? nil : output
  }
}

struct DefaultToolBody: View {
  let block: ToolBlock

  var body: some View {
    VStack(alignment: .leading, spacing: 16) {
      let call = ToolText.callText(block)
      if !call.isEmpty { section("Call", call, isError: false) }
      section(block.running ? "Output (streaming)" : "Output", ToolText.outputText(block), isError: block.isError)
    }
    .boxed()
  }

  private func section(_ title: String, _ text: String, isError: Bool) -> some View {
    VStack(alignment: .leading, spacing: 6) {
      Text(title.uppercased())
        .font(.system(size: 11, weight: .medium))
        .tracking(0.4)
        .foregroundStyle(.secondary)
      PlainOutput(text: ToolText.clip(text), isError: isError)
    }
  }
}

struct TodoToolBody: View {
  let block: ToolBlock

  nonisolated static func items(_ block: ToolBlock) -> [TodoItem]? {
    guard let list = block.details?["items"]?.array else { return nil }
    return list.compactMap { value in
      guard let id = value["id"]?.string, let text = value["text"]?.string else { return nil }
      let status = value["status"]?.string.flatMap(TodoItem.Status.init(rawValue:)) ?? .pending
      return TodoItem(id: id, text: text, status: status, note: value["note"]?.string)
    }
  }

  var body: some View {
    let items = Self.items(block) ?? []
    if items.isEmpty {
      Text(block.output.isEmpty ? "The plan is empty." : block.output)
        .font(.subheadline)
        .foregroundStyle(.secondary)
    } else {
      VStack(alignment: .leading, spacing: 6) {
        ForEach(items) { item in
          HStack(alignment: .firstTextBaseline, spacing: 6) {
            TodoStatusIcon(status: item.status)
            VStack(alignment: .leading, spacing: 1) {
              Text(item.text)
                .foregroundStyle(item.status == .done ? AnyShapeStyle(.secondary) : AnyShapeStyle(.primary))
                .strikethrough(item.status == .done, color: .secondary)
                .fontWeight(item.status == .active ? .medium : .regular)
              if let note = item.note, !note.isEmpty {
                Text(note).font(.caption).foregroundStyle(.secondary)
              }
            }
          }
          .accessibilityElement(children: .ignore)
          .accessibilityLabel([item.text, item.note].compactMap { $0 }.joined(separator: ", "))
          .accessibilityValue(item.status.label)
        }
      }
      .font(.subheadline)
    }
  }
}

struct TodoStatusIcon: View {
  let status: TodoItem.Status

  var body: some View {
    Image(icon: status.symbol)
      .font(.footnote)
      .foregroundStyle(color)
      .accessibilityLabel(status.label)
  }

  private var color: Color {
    switch status {
    case .done: Color(red: 0.02, green: 0.59, blue: 0.41)
    case .active: Color(red: 0.96, green: 0.62, blue: 0.04)
    case .blocked: .red
    case .pending: .secondary
    }
  }
}

struct TerminalSummary: View {
  let block: ToolBlock
  @Environment(ConversationStore.self) private var store: ConversationStore?
  @Environment(\.openAgentPath) private var openAgentPath

  private var call: TerminalCall { TerminalCall(block) }

  static func spoken(_ block: ToolBlock, store: ConversationStore?) -> String {
    let call = TerminalCall(block)
    let summary = TerminalCall.summary(block) { store?.job($0)?.name }
    guard let deadline = waitDeadline(call, block) else { return summary }
    let end = Date(timeIntervalSince1970: deadline / 1000).formatted(date: .omitted, time: .shortened)
    return "\(summary), at most until \(end)"
  }

  static func waitDeadline(_ call: TerminalCall, _ block: ToolBlock) -> Double? {
    guard call.isWait, block.running else { return nil }
    return call.deadline(startedAt: block.startedAt ?? block.callStartedAt)
  }

  private var job: (label: String, agentId: String?, known: Bool)? {
    guard let id = call.id else { return nil }
    let found = call.name == nil ? store?.job(id) : nil
    let label = call.jobLabel { _ in found?.name } ?? id
    let known = (call.name != nil || found != nil) && !id.hasPrefix("u-")
    return (label, call.agentId ?? found?.agentId, known)
  }

  var body: some View {
    let call = call
    let job = job
    let deadline = Self.waitDeadline(call, block)
    HStack(spacing: 8) {
      Group {
        if let job {
          text(call, job: job)
        } else {
          Text(TerminalCall.summary(block) { store?.job($0)?.name })
        }
      }
      .lineLimit(1)
      .truncationMode(.tail)
      .monospacedDigit()
      if call.isWait, job != nil {
        if let deadline {
          TimelineView(.periodic(from: .now, by: 1)) { context in
            Text("· " + TerminalCall.timeLeft(deadline - context.date.timeIntervalSince1970 * 1000))
          }
          .monospacedDigit()
          .fixedSize()
          .layoutPriority(1)
          .accessibilityHidden(true)
        } else if !block.running, let outcome = TerminalCall.outcome(call.result, output: block.output) {
          Text("· " + outcome).fixedSize().layoutPriority(1)
        }
      }
      if let span = ToolDuration.span(block), deadline == nil {
        Elapsed(start: span.start, end: span.end, title: ToolDuration.title(block))
      }
    }
    .modifier(TerminalJobLink(job: job, reveal: reveal))
    .task(id: call.id) {
      if call.id != nil, call.name == nil { store?.loadJobNames() }
    }
  }

  private func text(_ call: TerminalCall, job: (label: String, agentId: String?, known: Bool)) -> Text {
    var name = AttributedString(job.label)
    if job.known, let id = call.id, let url = URL(string: "smith-job:\(id)") {
      name.link = url
      name.underlineStyle = .single
    }
    let nameText = Text(name).foregroundStyle(Color.primary.opacity(0.85))
    guard call.isWait else { return Text("\(call.action) · \(nameText)") }
    let until = call.pattern.map { " until \($0)" } ?? ""
    return Text("\(nameText)\(until)")
  }

  private func reveal() {
    guard let id = call.id, let job, job.known else { return }
    if let agentId = job.agentId {
      let path = agentId.contains(":") ? agentId : "smith:\(agentId)"
      ConversationStore.pendingReveal = (path, id)
      openAgentPath(path)
    } else {
      store?.revealJob = id
    }
  }
}

private struct TerminalJobLink: ViewModifier {
  let job: (label: String, agentId: String?, known: Bool)?
  let reveal: () -> Void

  func body(content: Content) -> some View {
    if let job, job.known {
      content
        .environment(
          \.openURL,
          OpenURLAction { url in
            guard url.scheme == "smith-job" else { return .systemAction }
            reveal()
            return .handled
          }
        )
        .accessibilityAction(named: "Show Output of \(job.label)") { reveal() }
    } else {
      content
    }
  }
}
