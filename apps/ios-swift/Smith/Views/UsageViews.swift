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

/// The usage under the composer: small labeled bars for the context
/// window, the 5h, and the weekly usage, each with its percent. A mark on a
/// bar is the compaction point, or how much of the window passed (usage
/// left of it is on pace).
extension VerticalAlignment {
  /// The middle of the capitals and digits of a line of text.
  private enum CapCenter: AlignmentID {
    static func defaultValue(in context: ViewDimensions) -> CGFloat { context[VerticalAlignment.center] }
  }

  static let capCenter = VerticalAlignment(CapCenter.self)
}

struct UsageGauges: View {
  /// Labels, bars, and percents; bars and percents; or only the bars, in
  /// one line. `stacked`: one meter under the other, with the web's full
  /// labels ("Context", "5h", "Week") and full-width bars (the Agent tab).
  enum Style { case full, bars, barsOnly, stacked }

  let view: UsageView
  let style: Style
  @Environment(\.dynamicTypeSize) private var typeSize

  /// The cap height of the footnote font at the current text size: the
  /// bars line up with the middle of the capitals and digits, not with the
  /// middle of the text's line (which has room for descenders).
  private var capHeight: CGFloat {
    let traits = UITraitCollection(preferredContentSizeCategory: UIContentSizeCategory(typeSize))
    return UIFont.preferredFont(forTextStyle: .footnote, compatibleWith: traits).capHeight
  }

  var body: some View {
    if style == .stacked {
      stacked
    } else {
      line
    }
  }

  private var stacked: some View {
    VStack(alignment: .leading, spacing: 10) {
      ForEach(view.rings) { ring in
        VStack(alignment: .leading, spacing: 5) {
          HStack(alignment: .firstTextBaseline) {
            Text(fullLabel(ring))
              .foregroundStyle(.secondary)
            Spacer(minLength: 8)
            Text(ring.percent.map { "\(Int($0.rounded()))%" } ?? "–")
              .monospacedDigit()
          }
          UsageBar(
            percent: ring.percent ?? 0,
            marks: [ring.id == "context" ? view.compactAtPercent : nil, ring.pacePercent].compactMap { $0 },
            color: ring.percent.map { usageColor($0, pace: ring.pacePercent) } ?? .secondary, height: 5
          )
          .frame(maxWidth: .infinity)
        }
        .accessibilityElement(children: .ignore)
        .accessibilityLabel(spoken(ring))
        .accessibilityValue(ring.percent.map { "\(Int($0.rounded())) percent used" } ?? "Unknown")
      }
    }
    .accessibilityElement(children: .contain)
    .accessibilityLabel("Usage")
  }

  private var line: some View {
    let cap = capHeight
    return HStack(alignment: .capCenter, spacing: 8) {
      ForEach(view.rings) { ring in
        HStack(alignment: .capCenter, spacing: 4) {
          if style == .full {
            Text(label(ring))
              .foregroundStyle(.secondary)
              .alignmentGuide(.capCenter) { $0[.firstTextBaseline] - cap / 2 }
          }
          UsageBar(
            percent: ring.percent ?? 0,
            marks: [ring.id == "context" ? view.compactAtPercent : nil, ring.pacePercent].compactMap { $0 },
            color: ring.percent.map { usageColor($0, pace: ring.pacePercent) } ?? .secondary, height: 4
          )
          .frame(width: 36)
          .alignmentGuide(.capCenter) { $0[VerticalAlignment.center] }
          if style != .barsOnly {
            Text(ring.percent.map { "\(Int($0.rounded()))%" } ?? "–")
              .monospacedDigit()
              .alignmentGuide(.capCenter) { $0[.firstTextBaseline] - cap / 2 }
          }
        }
        .lineLimit(1)
        .accessibilityElement(children: .ignore)
        .accessibilityLabel(spoken(ring))
        .accessibilityValue(ring.percent.map { "\(Int($0.rounded())) percent used" } ?? "Unknown")
      }
    }
    .accessibilityElement(children: .contain)
    .accessibilityLabel("Usage")
  }

  private func label(_ ring: UsageView.Ring) -> String {
    switch ring.id {
    case "context": "C"
    case "five-hour": "5h"
    default: "W"
    }
  }

  /// The web's long labels (`context-usage.tsx`).
  private func fullLabel(_ ring: UsageView.Ring) -> String {
    switch ring.id {
    case "context": "Context"
    case "five-hour": "5h"
    default: "Week"
    }
  }

  private func spoken(_ ring: UsageView.Ring) -> String {
    switch ring.id {
    case "context": "Context"
    case "five-hour": "5-hour usage"
    default: "Weekly usage"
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
        if let view = UsageView(store.state.contextUsage, windows: store.providerUsage, model: store.state.model) {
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
            // The setting behind the mark on the Context bar, as the web's
            // usage menu opens it. It belongs to the agent's machine.
            CompactAtSection(client: store.client, header: false).id(store.client)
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
            "No Usage Yet", icon: .usage,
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
  var height: CGFloat = 6

  var body: some View {
    GeometryReader { proxy in
      let width = proxy.size.width
      ZStack(alignment: .leading) {
        // Strong enough to read on glass, in light and dark.
        Capsule().fill(Color.primary.opacity(0.16)).frame(height: height)
        Capsule().fill(color).frame(width: max(4, width * min(max(percent, 0), 100) / 100), height: height)
        ForEach(Array(marks.enumerated()), id: \.offset) { _, mark in
          Rectangle()
            .fill(Color.primary.opacity(0.7))
            .frame(width: height > 5 ? 2 : 1.5, height: height + 4)
            .offset(x: width * min(max(mark, 0), 100) / 100 - 1)
        }
      }
      // Centered in the bar's height: a GeometryReader puts its content at
      // the top, and the marks make the stack taller than the bar, so the
      // bar was drawn lower than its frame (2 pt for a 4 pt bar).
      .frame(width: width, height: proxy.size.height)
    }
    .frame(height: height)
  }
}
