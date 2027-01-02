import SwiftUI

struct ConversationChips: View {
  let controller: ChatController
  let openPanel: () -> Void
  @Environment(ConversationStore.self) private var store
  @Environment(AgentsStore.self) private var agents
  @State private var showSubagents = false

  private var subagents: SubagentList {
    let known = store.panel?.subagents ?? []
    return SubagentList(known, agents: known.isEmpty ? [] : agents.allAgents)
  }

  private func waiting(_ subagents: SubagentList) -> String? {
    guard let agent = agents.agent(path: store.api.agentPath), AgentStatus(agent) == .pending,
      let waiting = agent.waiting, !waiting.isEmpty,
      !SubagentList.parentsOfWork(agents.allAgents).contains(agent.id),
      !(waiting == "subagents" && subagents.active)
    else { return nil }
    return waiting
  }

  var body: some View {
    let subagents = subagents
    let waiting = waiting(subagents)
    let card = shownCard
    ViewThatFits(in: .horizontal) {
      chips(subagents, waiting: waiting, card: card, words: 3)
      chips(subagents, waiting: waiting, card: card, words: 2)
      chips(subagents, waiting: waiting, card: card, words: 1)
      chips(subagents, waiting: waiting, card: card, words: 0)
    }
    .animation(.easeInOut(duration: 0.2), value: [waiting ?? "", subagents.title, "\(String(describing: card))"])
    .sheet(isPresented: $showSubagents) {
      SubagentsSheet().environment(store)
    }
  }

  private var shownCard: ChatJumpState.WaitingCard? {
    guard let card = controller.jumpState.waiting else { return nil }
    return card == .question && store.openQuestion == nil ? nil : card
  }

  private func chips(_ subagents: SubagentList, waiting: String?, card: ChatJumpState.WaitingCard?, words: Int)
    -> some View
  {
    let before = card == nil ? 0 : 1
    let subagentWords = words > before
    let waitingWords = words > before + (subagents.rows.isEmpty ? 0 : 1)
    return HStack(spacing: 8) {
      if let card {
        Chip(
          label: card == .question ? "The agent waits for your answer" : "A terminal waits for you",
          text: words > 0 ? (card == .question ? "Question" : "Terminal") : nil
        ) {
          controller.showWaitingCard()
        } icon: {
          Image(icon: card == .question ? .question : .job).foregroundStyle(.orange)
        }
        .accessibilityIdentifier("chip-question")
      }
      if !subagents.rows.isEmpty {
        Chip(
          label: subagents.summary.isEmpty ? subagents.total : "\(subagents.total): \(subagents.summary)",
          text: subagentWords ? subagents.title : "\(subagents.working > 0 ? subagents.working : subagents.rows.count)"
        ) {
          showSubagents = true
        } icon: {
          SubagentsIcon(status: subagents.liveStatus)
        }
        .accessibilityIdentifier("chip-subagents")
      }
      if let waiting {
        Chip(label: AgentWaiting.label(waiting), text: waitingWords ? AgentWaiting.text(waiting) : nil) {
          if AgentWaiting.isSubagents(waiting) && !subagents.rows.isEmpty { showSubagents = true } else { openPanel() }
        } icon: {
          Image(icon: .pending).foregroundStyle(.secondary)
        }
        .accessibilityIdentifier("chip-waiting")
      }
    }
  }
}

private struct Chip<Icon: View>: View {
  let label: String
  var text: String?
  let action: () -> Void
  @ViewBuilder let icon: () -> Icon

  var body: some View {
    Button(action: action) {
      HStack(spacing: 6) {
        icon().font(.subheadline)
        if let text {
          Text(text).font(.subheadline.weight(.medium)).monospacedDigit().lineLimit(1).frame(maxWidth: 180)
            .fixedSize()
        }
      }
      .padding(.horizontal, 12)
      .frame(minWidth: 38, minHeight: 38)
      .glassEffect(.regular.interactive(), in: .capsule)
      .shadow(color: .black.opacity(0.12), radius: 6, y: 2)
      .frame(minHeight: 44)
      .contentShape(.capsule)
    }
    .buttonStyle(.plain)
    .accessibilityElement(children: .ignore)
    .accessibilityLabel(label)
    .accessibilityAddTraits(.isButton)
  }
}

private struct SubagentsIcon: View {
  let status: AgentStatus?

  var body: some View {
    switch status {
    case .working: SmithSpinner(size: .xs, color: .green, label: "Working")
    case .waiting: Image(icon: .question).foregroundStyle(.orange)
    default: Image(icon: .agent).foregroundStyle(.secondary)
    }
  }
}

struct SubagentsSheet: View {
  @Environment(ConversationStore.self) private var store
  @Environment(AgentsStore.self) private var agents
  @Environment(\.openSubagent) private var openSubagent
  @Environment(\.dismiss) private var dismiss
  @State private var showsOlder = false
  @State private var stoppingAll = false

  var body: some View {
    let list = SubagentList(store.panel?.subagents ?? [], agents: agents.allAgents)
    let shown = list.shown(older: showsOlder)
    let busy = list.rows.filter(\.subagent.busy).map(\.subagent)
    NavigationStack {
      List {
        ForEach(shown.rows) { row in
          Button {
            dismiss()
            openSubagent(row.subagent.path)
          } label: {
            SubagentSheetRow(row: row)
          }
          .buttonStyle(.plain)
          .swipeActions(edge: .trailing) { action(row) }
          .contextMenu { action(row) }
        }
        if shown.older > 0 {
          Button("Show \(shown.older) older") { showsOlder = true }
            .font(.subheadline)
            .foregroundStyle(.secondary)
            .accessibilityIdentifier("subagents-older")
        }
      }
      .listStyle(.plain)
      .scrollEdgeEffectStyle(.soft, for: .all)
      .overlay {
        if list.rows.isEmpty { ContentUnavailableView("No Subagents", icon: .agent) }
      }
      .navigationTitle("Subagents")
      .navigationSubtitle(list.summary)
      .navigationBarTitleDisplayMode(.inline)
      .toolbar {
        if busy.count > 1 {
          ToolbarItem(placement: .cancellationAction) {
            Button("Stop all subagents", icon: .stopped, role: .destructive) { stoppingAll = true }
              .labelStyle(.iconOnly)
          }
        }
        ToolbarItem(placement: .confirmationAction) { Button("Done") { dismiss() } }
      }
      .confirmationDialog("Stop all \(busy.count) subagents?", isPresented: $stoppingAll, titleVisibility: .visible) {
        Button("Stop All", role: .destructive) { for subagent in busy { stop(subagent) } }
      }
    }
    .presentationDetents([.medium, .large])
    .presentationDragIndicator(.visible)
    .onAppear { store.refreshPanel() }
  }

  @ViewBuilder private func action(_ row: SubagentList.Row) -> some View {
    if row.subagent.busy {
      Button("Stop", icon: .stopped, role: .destructive) { stop(row.subagent) }
    } else if row.finished, let agent = agents.agent(path: row.subagent.path) {
      Button("Archive", icon: .archive) {
        Task {
          do {
            try await agents.archive(agent)
            store.refreshPanel()
          } catch { store.error = error.localizedDescription }
        }
      }
    }
  }

  private func stop(_ subagent: Subagent) {
    Task {
      do {
        try await store.childAPI(subagent).abort()
        store.refreshPanel()
      } catch { store.error = error.localizedDescription }
    }
  }
}

private struct SubagentSheetRow: View {
  let row: SubagentList.Row

  private var state: String {
    switch row.status {
    case .waiting: "Waiting for your answer"
    case .working: row.subagent.busy ? "Working" : "Its subagents work"
    case .pending: AgentWaiting.text(row.subagent.waiting ?? "")
    case .done, .idle: Format.plainText(row.subagent.lastMessagePreview ?? "")
    }
  }

  private var time: String {
    row.finished ? Format.relative(row.subagent.lastMessageAt.map { Date(timeIntervalSince1970: $0 / 1000) }) : ""
  }

  var body: some View {
    HStack(spacing: 10) {
      Group {
        if row.status == .working {
          SmithSpinner(size: .xs, color: .green, label: "Working")
        } else {
          StatusIndicator(status: row.status)
        }
      }
      .frame(width: 20)
      VStack(alignment: .leading, spacing: 2) {
        Text(row.subagent.title ?? row.subagent.id)
          .fontWeight(row.status == .done ? .semibold : .regular)
          .lineLimit(1)
        if !state.isEmpty {
          Text(state)
            .font(.footnote)
            .foregroundStyle(row.status == .waiting ? AnyShapeStyle(.orange) : AnyShapeStyle(.secondary))
            .lineLimit(1)
        }
      }
      Spacer(minLength: 8)
      if !time.isEmpty { Text(time).font(.footnote).foregroundStyle(.secondary).monospacedDigit() }
      Image(icon: .chevronRight).font(.caption.weight(.semibold)).foregroundStyle(.tertiary)
    }
    .contentShape(.rect)
    .accessibilityElement(children: .combine)
    .accessibilityValue(ConversationView.statusText(row.status))
    .accessibilityAddTraits(.isButton)
    .accessibilityIdentifier("subagent-row")
  }
}
