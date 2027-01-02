import SwiftUI

struct AgentRowView: View {
  @Environment(MachinesStore.self) private var machines
  let row: AgentRow
  var showPreview = false
  @Environment(\.dynamicTypeSize) private var typeSize
  @ScaledMetric(relativeTo: .body) private var gap: CGFloat = 12

  private var agent: AgentSummary { row.agent }

  var body: some View {
    HStack(spacing: gap) {
      AgentIcon(agent: agent, fallback: row.isPinned ? .avatar : .initials)
      VStack(alignment: .leading, spacing: 2) {
        Text(agent.displayTitle)
          .font(.body.weight(.medium))
          .lineLimit(typeSize.isAccessibilitySize ? 3 : 1)
        Text(place)
          .font(.subheadline)
          .foregroundStyle(.secondary)
          .lineLimit(1)
        if showPreview, let preview = agent.lastMessagePreview, !preview.isEmpty {
          Text(NoticeText.plainWords(preview))
            .font(.subheadline)
            .foregroundStyle(.secondary)
            .lineLimit(1)
        }
      }
      .frame(maxWidth: .infinity, alignment: .leading)
      .alignmentGuide(.listRowSeparatorLeading) { $0[.leading] }
      if let subagents = row.subagents { SubagentCountLabel(subagents: subagents) }
      AgentStateLabel(status: row.status, activity: agent.activity)
    }
    .padding(.vertical, 2)
    .accessibilityElement(children: .ignore)
    .accessibilityLabel(agent.displayTitle)
    .accessibilityValue(spokenValue)
    .accessibilityIdentifier("agent-row")
  }

  private var place: String { machines.place(of: agent, on: row.machine) }

  private var spokenValue: String {
    let time = Format.relative(agent.activity)
    return [row.status.spoken ?? (time.isEmpty ? nil : time), place, row.subagents?.label]
      .compactMap { $0 }.joined(separator: ", ")
  }
}

extension MachinesStore {
  func place(of agent: AgentSummary, on machine: String) -> String {
    [Format.projectName(agent.cwd ?? ""), machineName(machine)].compactMap { $0 }.filter { !$0.isEmpty }
      .joined(separator: " · ")
  }
}

private extension AgentStatus {
  var spoken: String? {
    switch self {
    case .waiting: "Waits for your answer"
    case .working: "Working"
    case .pending: "Waiting"
    case .done: "Done"
    case .idle: nil
    }
  }
}

private struct SubagentCountLabel: View {
  let subagents: SubagentCount

  var body: some View {
    HStack(spacing: 3) {
      Image(icon: .agent)
      Text(subagents.count, format: .number).monospacedDigit()
    }
    .font(.footnote)
    .foregroundStyle(subagents.asks ? AnyShapeStyle(.orange) : AnyShapeStyle(.secondary))
    .fixedSize()
  }
}

private struct AgentStateLabel: View {
  let status: AgentStatus
  let activity: Date?
  @ScaledMetric(relativeTo: .footnote) private var width: CGFloat = 30

  var body: some View {
    Group {
      if status == .idle {
        TimelineView(.periodic(from: .now, by: 60)) { context in
          Text(Format.relative(activity, now: context.date))
            .font(.footnote)
            .foregroundStyle(.secondary)
            .monospacedDigit()
        }
      } else {
        StatusIndicator(status: status)
      }
    }
    .fixedSize()
    .frame(minWidth: width, alignment: .trailing)
  }
}

struct StatusIndicator: View {
  let status: AgentStatus

  var body: some View {
    switch status {
    case .working:
      SmithSpinner(size: .sm, color: .green, label: "Working")
    case .waiting:
      Image(icon: .waitingForYou)
        .foregroundStyle(.orange)
        .font(.subheadline)
    case .pending:
      Image(icon: .pending)
        .foregroundStyle(.secondary)
        .font(.footnote)
    case .done:
      Circle()
        .fill(.tint)
        .frame(width: 9, height: 9)
    case .idle:
      Color.clear.frame(width: 9, height: 9)
    }
  }
}
