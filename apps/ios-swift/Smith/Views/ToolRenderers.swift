import SwiftUI

/// How the conversation draws a tool call, by tool name: the web's
/// `tool-renderers/registry.tsx`. One table; `ToolCallView` and `ToolRow`
/// read it, and no other view picks a tool by its name.
///
/// - `card` replaces the whole row. It is always open, for calls whose
///   result the user must see or act on. It returns nil to draw the
///   default row for this call (the web's `fallback`).
/// - `body` replaces the open content of the default row.
/// - `summary` replaces the one-line summary after the name; nil falls
///   back to the default summary, as `undefined` does on the web.
/// - `summaryView` draws all of the header after the name (the web's
///   `Summary`): for a summary with links or live parts. `spoken` is its
///   text for VoiceOver.
/// - `label` replaces the tool name.
/// - `showImages`: the row shows the result's images under the header.
///   A tool with a renderer and without it shows its images itself.
///
/// Every renderer draws inside the list's measured cell: a card that
/// loads something (an image, a diagram) keeps a fixed height until it
/// has its size, then reports one new height.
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

  /// The tools that have a renderer, for the tests and the notes.
  static var names: [String] { table.keys.sorted() }

  private static let table: [String: ToolRenderer] = {
    var table: [String: ToolRenderer] = [:]

    // The default bodies of the web's `DefaultToolBlockCardBody`. They
    // keep the header images, as a tool without a renderer does.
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

    // agent/ask.tsx
    table["ask_user"] = ToolRenderer(card: { block, _ in AnyView(QuestionCard(block: block)) })

    // agent/subagents.tsx
    table["spawn_subagent"] = ToolRenderer(card: { block, key in AnyView(SubagentToolRow(block: block, key: key)) })

    // agent/open-file.tsx: the card for an opened file, else the row.
    table["open_file"] = ToolRenderer(card: { block, _ in
      guard !block.isError, !block.running, OpenFileCard.target(block) != nil else { return nil }
      return AnyView(OpenFileCard(block: block))
    })

    // agent/browser.tsx: a handoff or a request for a tab of the user's
    // Chrome asks the user; other calls are a row with Open (the agent's
    // live browser). The body is the output, or the image of the details;
    // the header shows the result's images.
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

    // tool-renderers/show.tsx: always open.
    table["show"] = ToolRenderer(card: { block, _ in AnyView(ShowCard(block: block)) })

    // agent/dev-tools.tsx
    table["run_tests"] = ToolRenderer(
      body: { AnyView(RunTestsBody(block: $0)) }, summary: ToolSummaries.table["run_tests"])
    table["git_diff"] = ToolRenderer(
      body: { AnyView(GitDiffBody(block: $0)) }, summary: ToolSummaries.table["git_diff"])
    table["gh_checks"] = ToolRenderer(
      body: { AnyView(GHChecksBody(block: $0)) }, summary: ToolSummaries.table["gh_checks"])

    // agent/terminal-tool.tsx
    table["terminal"] = ToolRenderer(
      summaryView: { AnyView(TerminalSummary(block: $0)) },
      spoken: { block, store in TerminalSummary.spoken(block, store: store) },
      label: { TerminalCall.label($0) })

    // agent/todo.tsx
    table["todo"] = ToolRenderer(
      body: { AnyView(TodoToolBody(block: $0)) },
      summary: ToolSummaries.table["todo"])

    // agent/jobs.tsx: an interactive job's live card while it runs.
    table["job_start"] = ToolRenderer(
      card: { block, _ in
        guard JobStartCard.isLive(block) else { return nil }
        return AnyView(JobStartCard(block: block))
      },
      summary: ToolSummaries.table["job_start"])

    // The tools with only a summary (and `open_file`'s row): the web's
    // summary functions, in `ToolSummaries`.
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

/// A tool call in the conversation: its renderer's card, or the default
/// row (the web's `ToolBlockCard`).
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

// MARK: - Default bodies

/// A shell call: the command and its output (the web's `BashToolOutput`).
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

/// An edit: its diff, and the output that is more than the success line.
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

/// The call and the output, in a box (the web's default body).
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

// MARK: - todo

/// The plan of a `todo` call (the web's `Plan` of `PlanStep`s): each item
/// with its state's icon; a done item struck through, the active one
/// medium.
struct TodoToolBody: View {
  let block: ToolBlock

  /// The plan after the call, from the call's details.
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

/// The web's `StatusIcon` of a plan item: emerald done, amber active, red
/// blocked, muted to do.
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

// MARK: - terminal

/// The header of a `terminal` call after its name (the web's
/// `TerminalSummary`): "read · engine builder", or for a wait "engine
/// builder until ready" with the time left or the outcome. The job's name
/// is a link that shows the job's output.
struct TerminalSummary: View {
  let block: ToolBlock
  @Environment(ConversationStore.self) private var store: ConversationStore?
  @Environment(\.openAgentPath) private var openAgentPath

  private var call: TerminalCall { TerminalCall(block) }

  /// The summary for VoiceOver, with the end of a running wait.
  static func spoken(_ block: ToolBlock, store: ConversationStore?) -> String {
    let call = TerminalCall(block)
    let summary = TerminalCall.summary(block) { store?.job($0)?.name }
    guard let deadline = waitDeadline(call, block) else { return summary }
    let end = Date(timeIntervalSince1970: deadline / 1000).formatted(date: .omitted, time: .shortened)
    return "\(summary), at most until \(end)"
  }

  /// When a running wait ends at the latest.
  static func waitDeadline(_ call: TerminalCall, _ block: ToolBlock) -> Double? {
    guard call.isWait, block.running else { return nil }
    return call.deadline(startedAt: block.startedAt ?? block.callStartedAt)
  }

  /// The job of the call, as the app knows it: its name, its agent
  /// (another agent's job), and whether a tap can show it.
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
      // A wait's time left or outcome: never cut off, as the time.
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
      // A running wait shows its time left instead.
      if let span = ToolDuration.span(block), deadline == nil {
        Elapsed(start: span.start, end: span.end, title: ToolDuration.title(block))
      }
    }
    .modifier(TerminalJobLink(job: job, reveal: reveal))
    .task(id: call.id) {
      // An older call without the job's name: look it up.
      if call.id != nil, call.name == nil { store?.loadJobNames() }
    }
  }

  /// "read · engine builder", or "engine builder until ready".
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

  /// Show the job's output: of this agent, or of the agent that started it.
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

/// The job name in a terminal call opens the job's output: a tap on the
/// link (its own URL, caught here), or the VoiceOver action.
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
