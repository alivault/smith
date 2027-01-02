import SwiftUI

struct InboxView: View {
  @Environment(MachinesStore.self) private var machines
  @Environment(\.dismiss) private var dismiss
  let shown: AgentRef?
  let open: (AgentRef) -> Void

  var body: some View {
    let items = machines.inbox(shown: shown)
    let waiting = items.filter { $0.group == .waiting }
    let done = items.filter { $0.group == .done }
    NavigationStack {
      List {
        if !waiting.isEmpty {
          Section("Waiting for You") { ForEach(waiting, content: row) }
        }
        if !done.isEmpty {
          Section("Done") { ForEach(done, content: row) }
        }
      }
      .listStyle(.plain)
      .animation(.snappy(duration: 0.25), value: items.map(\.id))
      .overlay {
        if items.isEmpty { ContentUnavailableView("No Agent Needs You", icon: .inbox) }
      }
      .navigationTitle("Inbox")
      .navigationBarTitleDisplayMode(.inline)
      .scrollEdgeEffectStyle(.soft, for: .all)
      .toolbar {
        ToolbarItem(placement: .cancellationAction) {
          Button(role: .close) { dismiss() }
        }
        if done.count > 1 {
          ToolbarItem(placement: .primaryAction) {
            Button("Read All") { done.forEach(markRead) }
          }
        }
      }
    }
    .presentationDetents([.medium, .large])
  }

  private func row(_ item: InboxItem) -> some View {
    Button {
      dismiss()
      open(item.id)
    } label: {
      InboxRow(item: item, place: machines.place(of: item.agent, on: item.machine))
    }
    .buttonStyle(.plain)
    .environment(machines.store(item.machine))
    .swipeActions(edge: .trailing, allowsFullSwipe: true) {
      if item.group == .done { readButton(item).tint(.blue) }
    }
    .contextMenu {
      if item.group == .done { readButton(item) }
    }
    .accessibilityIdentifier("inbox-row")
  }

  private func readButton(_ item: InboxItem) -> some View {
    Button("Mark as Read", icon: .markRead) { markRead(item) }
  }

  private func markRead(_ item: InboxItem) {
    Task { await machines.store(item.machine).setUnread(item.agent, false) }
  }
}

private struct InboxRow: View {
  let item: InboxItem
  let place: String
  @Environment(\.dynamicTypeSize) private var typeSize
  @ScaledMetric(relativeTo: .body) private var gap: CGFloat = 12

  var body: some View {
    HStack(alignment: .top, spacing: gap) {
      AgentIcon(agent: item.agent)
        .padding(.top, 2)
      VStack(alignment: .leading, spacing: 2) {
        HStack(spacing: 8) {
          Text(item.agent.displayTitle)
            .font(.body.weight(.medium))
            .lineLimit(typeSize.isAccessibilitySize ? 3 : 1)
            .frame(maxWidth: .infinity, alignment: .leading)
          TimelineView(.periodic(from: .now, by: 60)) { context in
            Text(Format.relative(item.time, now: context.date))
              .font(.footnote)
              .foregroundStyle(.secondary)
              .monospacedDigit()
          }
          .fixedSize()
          StatusIndicator(status: item.group == .waiting ? .waiting : .done)
            .accessibilityHidden(true)
        }
        if !item.text.isEmpty {
          Text(item.text)
            .font(.subheadline)
            .lineLimit(typeSize.isAccessibilitySize ? 4 : 2)
        }
        Text(place)
          .font(.subheadline)
          .foregroundStyle(.secondary)
          .lineLimit(1)
      }
    }
    .contentShape(.rect)
    .accessibilityElement(children: .combine)
  }
}
