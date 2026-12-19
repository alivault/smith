import SwiftUI

/// A `spawn_subagent` call, as the web's `SpawnCard`
/// (`features/smith/agent/subagents.tsx`): "Subagent" and the subagent's
/// name, a chevron, its status (a dot when it is done), and Open; under it,
/// open by default as on the web, the goal (muted, behind a line at the
/// left, at most 3 lines; a tap shows all of it), the worktree's branch,
/// and the error of a refused spawn. The chevron folds them.
///
/// The status is live: the Agent panel's subagents (the web reads the same
/// extension state), updated on each `agent_extensions` event.
struct SubagentToolRow: View {
  let block: ToolBlock
  let key: String
  @Environment(ConversationStore.self) private var store: ConversationStore?
  @Environment(\.openSubagent) private var openSubagent
  @State private var open: Bool
  @State private var fullGoal = false

  init(block: ToolBlock, key: String) {
    self.block = block
    self.key = key
    // Open by default (the web's `defaultOpen`): remember the closed ones.
    _open = State(initialValue: !OpenRows.isOpen("closed:\(key)"))
  }

  @Environment(\.dynamicTypeSize) private var dynamicTypeSize

  private var args: [String: JSONValue]? { ToolText.args(block) }
  private var agentId: String? { block.details?.asObject?["agentId"]?.string }
  private var live: Subagent? {
    guard let agentId else { return nil }
    return store?.panel?.subagents.first { $0.id == agentId }
  }
  private var title: String {
    let name = ToolText.text(args, "name")
    return live?.title ?? block.details?.asObject?["title"]?.string ?? (name.isEmpty ? "Subagent" : name)
  }
  private var goal: String { ToolText.text(args, "goal") }
  private var branch: String? {
    block.details?.asObject?["worktree"]?.asObject?["branch"]?.string
  }
  private var running: Bool { live?.busy ?? block.running }
  private var hasDetails: Bool { !goal.isEmpty || branch != nil || block.isError }

  var body: some View {
    VStack(alignment: .leading, spacing: 0) {
      // At accessibility sizes the header takes the full width, so the title
      // wraps instead of being cut to a few letters.
      if dynamicTypeSize.isAccessibilitySize {
        header
        HStack(spacing: 8) { controls }
      } else {
        HStack(spacing: 8) {
          header
          controls
        }
      }
      if hasDetails && open { details.transition(.opacity) }
      if let agentId { ChildQuestionCard(id: agentId) }
    }
    .frame(maxWidth: .infinity, alignment: .leading)
  }

  @ViewBuilder private var controls: some View {
    if let live, !live.busy { status(live) }
    if agentId != nil { openButton }
  }

  // MARK: Header

  private var header: some View {
    Button {
      guard hasDetails else { return }
      withAnimation(.easeInOut(duration: 0.2)) { open.toggle() }
      OpenRows.set("closed:\(key)", open: !open)
    } label: {
      HStack(alignment: .firstTextBaseline, spacing: 6) {
        Text("Subagent")
          .fontWeight(.medium)
          .fixedSize()
          .modifier(Shimmer(active: running))
        Text(title)
          .foregroundStyle(block.isError ? AnyShapeStyle(.red) : AnyShapeStyle(.primary))
          .lineLimit(dynamicTypeSize.isAccessibilitySize ? nil : 1)
          .truncationMode(.tail)
        if hasDetails {
          Image(icon: .chevronRight)
            .font(.system(size: 11, weight: .semibold))
            .frame(width: 16, height: 16)
            .rotationEffect(.degrees(open ? 90 : 0))
        }
      }
      .font(.subheadline)
      .foregroundStyle(block.isError ? AnyShapeStyle(.red) : AnyShapeStyle(.secondary))
      .frame(minHeight: 44)
      .contentShape(.rect)
    }
    .buttonStyle(.plain)
    .accessibilityElement(children: .ignore)
    .accessibilityLabel("Subagent, \(title), \(statusText)")
    .accessibilityValue(hasDetails ? (open ? "Expanded" : "Collapsed") : "")
    .accessibilityHint(hasDetails ? (open ? "Hides the goal" : "Shows the goal") : "")
  }

  /// The web's `SubagentStatus`, shown when the subagent does not work.
  @ViewBuilder private func status(_ subagent: Subagent) -> some View {
    Group {
      if subagent.needsInput {
        Image(icon: .waitingForYou)
          .font(.subheadline)
          .foregroundStyle(.orange)
      } else if subagent.waiting != nil {
        Image(icon: .waitingOnJob)
          .font(.footnote)
          .foregroundStyle(.secondary)
      } else {
        // Done: the dot of an agent with an answer; idle: a muted one.
        Circle()
          .fill(subagent.lastMessageAt != nil ? AnyShapeStyle(Color.accentColor) : AnyShapeStyle(.tertiary))
          .frame(width: 8, height: 8)
      }
    }
    .accessibilityHidden(true)
  }

  private var statusText: String {
    if block.isError { return "failed" }
    if let live {
      if live.needsInput { return "waiting for your answer" }
      if live.busy { return "working" }
      if let waiting = live.waiting { return "waiting on \(waiting)" }
      return live.lastMessageAt != nil ? "done" : "idle"
    }
    return block.running ? "working" : "done"
  }

  /// The web's outlined `xs` button.
  private var openButton: some View {
    Button {
      if let agentId { openSubagent(agentId.contains(":") ? agentId : "smith:\(agentId)") }
    } label: {
      Text("Open")
        .font(.footnote.weight(.medium))
        .foregroundStyle(.primary)
        .padding(.horizontal, 10)
        .padding(.vertical, 4)
        .overlay { RoundedRectangle(cornerRadius: 8, style: .continuous).strokeBorder(Color(.separator)) }
        .frame(minHeight: 44)
        .contentShape(.rect)
    }
    .buttonStyle(.plain)
    .accessibilityLabel("Open \(title)")
  }

  // MARK: Details

  private var details: some View {
    VStack(alignment: .leading, spacing: 6) {
      if !goal.isEmpty {
        Text(goal)
          .lineLimit(fullGoal ? nil : 3)
          .truncationMode(.tail)
          .frame(maxWidth: .infinity, alignment: .leading)
          .contentShape(.rect)
          // A tap on the goal shows all of it (the web clamps it; a touch
          // screen has no other way to read the rest).
          .onTapGesture {
            withAnimation(.easeInOut(duration: 0.2)) { fullGoal.toggle() }
          }
          .accessibilityLabel("Goal: \(goal)")
      }
      if let branch {
        Label(branch, icon: .worktree)
      }
      if block.isError, !block.output.isEmpty {
        Text(block.output)
          .font(.footnote.monospaced())
          .foregroundStyle(.red)
          .textSelection(.enabled)
      }
    }
    .font(.footnote)
    .foregroundStyle(.secondary)
    .padding(.leading, 16)
    .padding(.trailing, 4)
    .overlay(alignment: .leading) {
      Rectangle().fill(Color(.separator)).frame(width: 1)
    }
    .padding(.leading, 7)
    .padding(.bottom, 4)
    .padding(.top, 2)
  }
}

struct ChildQuestionCard: View {
  @Environment(ConversationStore.self) private var store: ConversationStore?
  let id: String
  var report: String?

  var body: some View {
    if let store, let child = store.panel?.subagents.first(where: { $0.id == id && $0.needsInput }) {
      if let block = store.childQuestions[id] {
        let start = String(Question(block).prompt.trimmingCharacters(in: .whitespacesAndNewlines).prefix(200))
        if report == nil || (!start.isEmpty && report?.contains(start) == true) {
          QuestionCard(block: block, child: child).id(block.callId).padding(.top, 8)
        }
      } else if let error = store.childQuestionErrors[id] {
        Text(error).font(.footnote).foregroundStyle(.red)
        Button("Retry Question") { store.refreshQuestion(child) }
      } else if store.questionTasks[id] != nil {
        ProgressView("Loading question…").font(.caption)
      }
    }
  }
}

/// Push a subagent's conversation over this one (Back returns here).
extension EnvironmentValues {
  @Entry var openSubagent = OpenAgentPathAction()
}
