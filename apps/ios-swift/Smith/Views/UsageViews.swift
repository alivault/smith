import SwiftUI

// The usage button of the composer and its sheet, as on the web
// (`ContextUsageRings`, `ContextUsageWindowDetails`,
// `ContextUsageQuotaDetails` in `features/smith/context-usage.tsx`).

/// The color of a usage ring or bar. With a pace (how much of the window
/// passed), usage is yellow only when it is ahead of the pace, never red.
private func usageColor(_ percent: Double, pace: Double?) -> Color {
  if let pace { return percent <= pace ? .primary : .yellow }
  if percent >= 90 { return .red }
  if percent >= 80 { return .orange }
  return .primary
}

/// One button with small rings side by side: the context window, then the
/// 5h and the weekly usage. Styled like the model button.
struct UsageButton: View {
  let view: UsageView
  let height: CGFloat
  let action: () -> Void
  @ScaledMetric(relativeTo: .footnote) private var ring: CGFloat = 14

  var body: some View {
    Button(action: action) {
      HStack(spacing: 6) {
        ForEach(view.rings) { item in
          UsageRing(
            percent: item.percent, pace: item.pacePercent,
            mark: item.id == "context" ? view.compactAtPercent : item.pacePercent
          )
          .frame(width: ring, height: ring)
        }
      }
      .padding(.horizontal, 10)
      .frame(height: height)
      .background(Color(.tertiarySystemFill), in: .capsule)
      .contentShape(.capsule)
    }
    .buttonStyle(.plain)
    .fixedSize()
    .accessibilityLabel("Usage")
    .accessibilityValue(view.accessibilityLabel)
    .accessibilityHint("Shows the context and the usage limits")
  }
}

/// A small ring: the track, the used part, and a dot at the mark (the
/// compaction point, or how much of the window passed).
private struct UsageRing: View {
  let percent: Double?
  let pace: Double?
  let mark: Double?

  var body: some View {
    ZStack {
      Circle().stroke(Color(.separator), lineWidth: 2.4)
      if let percent {
        Circle()
          .trim(from: 0, to: max(percent / 100, 0.01))
          .stroke(usageColor(percent, pace: pace), style: StrokeStyle(lineWidth: 2.4, lineCap: .round))
          .rotationEffect(.degrees(-90))
      }
      if let mark {
        GeometryReader { proxy in
          let radius = proxy.size.width / 2
          let angle = min(max(mark, 0), 100) / 100 * 2 * Double.pi
          Circle()
            .fill(Color.primary.opacity(0.7))
            .frame(width: 3, height: 3)
            .position(x: radius + radius * sin(angle), y: radius - radius * cos(angle))
        }
      }
    }
  }
}

/// The details: the context window, compactions, and the 5h and weekly
/// usage with the time to their reset.
struct UsageSheet: View {
  @Environment(ConversationStore.self) private var store
  @Environment(\.dismiss) private var dismiss

  var body: some View {
    NavigationStack {
      Group {
        if let view = UsageView(store.state.contextUsage, windows: store.providerUsage) {
          List {
            Section {
              UsageRow(
                label: "Context", detail: "\(view.tokens.map(UsageView.compact) ?? "?") / \(UsageView.compact(view.contextWindow))",
                percent: view.percent, percentText: view.percent == nil ? nil : view.displayPercent,
                marks: view.compactAtPercent.map { [$0] } ?? [], pace: nil)
              LabeledContent("Compactions", value: view.compactions.formatted())
                .font(.subheadline)
            } footer: {
              if let text = view.compactionText { Text(text) }
            }
            let quotas = quotaRows(view)
            if !quotas.isEmpty {
              Section {
                ForEach(quotas, id: \.label) { row in
                  UsageRow(
                    label: row.label, detail: row.detail, percent: row.percent, percentText: row.percentText,
                    marks: row.marks, pace: row.pace)
                }
              } footer: {
                if view.providerWindows.contains(where: { $0.elapsedPercent != nil }) {
                  Text("The mark shows how much of the time passed. Usage left of it is on pace.")
                }
              }
            }
          }
        } else {
          ContentUnavailableView(
            "No Usage Yet", systemImage: "gauge.with.dots.needle.0percent",
            description: Text("The usage shows after the agent's first turn."))
        }
      }
      .navigationTitle("Usage")
      .scrollEdgeEffectStyle(.soft, for: .all)
      .navigationBarTitleDisplayMode(.inline)
      .toolbar {
        ToolbarItem(placement: .confirmationAction) {
          Button("Done") { dismiss() }
        }
      }
    }
    .onAppear { store.refreshProviderUsage() }
  }

  struct QuotaRow {
    var label: String
    var detail: String?
    var percent: Double?
    var percentText: String?
    var marks: [Double]
    var pace: Double?
  }

  /// The provider's windows, or else the quotas in the context usage.
  private func quotaRows(_ view: UsageView) -> [QuotaRow] {
    if !view.providerWindows.isEmpty {
      return view.providerWindows.map { window in
        QuotaRow(
          label: window.label, detail: window.resetsIn.map { "Resets in \($0)" }, percent: window.usedPercent,
          percentText: "\(Int(window.usedPercent.rounded()))%", marks: window.elapsedPercent.map { [$0] } ?? [],
          pace: window.elapsedPercent)
      }
    }
    return [view.fiveHour, view.weekly].compactMap { quota in
      guard let quota else { return nil }
      var value: String?
      if let used = quota.used, let limit = quota.limit {
        value = "\(UsageView.compact(used)) / \(UsageView.compact(limit))"
      }
      let detail = [value, quota.timeLeft.map { "Resets in \($0)" }].compactMap { $0 }.joined(separator: " · ")
      return QuotaRow(
        label: quota.label.replacingOccurrences(of: " usage", with: ""), detail: detail.isEmpty ? nil : detail,
        percent: quota.percent, percentText: quota.percent.map { "\(Int($0.rounded()))%" }, marks: [], pace: nil)
    }
  }
}

/// One usage line: the label, details, and the percent, with a bar below.
private struct UsageRow: View {
  let label: String
  let detail: String?
  let percent: Double?
  let percentText: String?
  let marks: [Double]
  let pace: Double?

  var body: some View {
    VStack(alignment: .leading, spacing: 6) {
      HStack(alignment: .firstTextBaseline, spacing: 8) {
        Text(label).fontWeight(.medium)
        Spacer(minLength: 4)
        if let detail {
          Text(detail).foregroundStyle(.secondary).lineLimit(1).monospacedDigit()
        }
        if let percentText {
          Text(percentText).fontWeight(.semibold).monospacedDigit()
        }
      }
      .font(.subheadline)
      if let percent {
        UsageBar(percent: percent, marks: marks, color: usageColor(percent, pace: pace))
      }
    }
    .padding(.vertical, 2)
    .accessibilityElement(children: .ignore)
    .accessibilityLabel(label)
    .accessibilityValue([percentText.map { "\($0) used" }, detail].compactMap { $0 }.joined(separator: ", "))
  }
}

/// A thin bar with marks (the compaction point, or the pace).
private struct UsageBar: View {
  let percent: Double
  let marks: [Double]
  let color: Color

  var body: some View {
    GeometryReader { proxy in
      let width = proxy.size.width
      ZStack(alignment: .leading) {
        Capsule().fill(Color(.tertiarySystemFill))
        Capsule().fill(color).frame(width: max(4, width * min(max(percent, 0), 100) / 100))
        ForEach(Array(marks.enumerated()), id: \.offset) { _, mark in
          Rectangle()
            .fill(Color.primary.opacity(0.7))
            .frame(width: 2, height: 10)
            .offset(x: width * min(max(mark, 0), 100) / 100 - 1)
        }
      }
    }
    .frame(height: 6)
  }
}
