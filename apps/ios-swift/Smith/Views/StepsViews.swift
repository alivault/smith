import SwiftUI
import UIKit

enum RowMetrics {
  static let line: CGFloat = 28
  static let slot: CGFloat = 16
}

struct RowTime {
  var text: String?
  var start: Double = 0
  var end: Double?
  var title: String?

  init(text: String) { self.text = text }

  init?(start: Double?, end: Double?, title: String? = nil) {
    guard let start else { return nil }
    self.start = start
    self.end = end
    self.title = title
  }

  init?(_ block: ToolBlock) {
    guard let span = ToolDuration.span(block) else { return nil }
    self.init(start: span.start, end: span.end, title: ToolDuration.title(block))
  }

  @MainActor var spoken: String {
    if let text { return ", took \(text)" }
    let ms = (end ?? Date.now.timeIntervalSince1970 * 1000) - start
    return end == nil ? ", running for \(TimeText.spoken(ms))" : ", took \(TimeText.spoken(ms))"
  }
}

struct RowTail: View {
  var time: RowTime?
  let open: Bool

  var body: some View {
    HStack(spacing: 4) {
      if let time {
        if let text = time.text {
          Text(text).monospacedDigit().fixedSize()
        } else {
          Elapsed(start: time.start, end: time.end, title: time.title)
        }
      }
      Image(icon: .chevronRight)
        .font(.system(size: 11, weight: .semibold))
        .frame(width: 16, height: 16)
        .rotationEffect(.degrees(open ? 90 : 0))
    }
    .foregroundStyle(.secondary)
    .layoutPriority(1)
  }
}

struct StepsToggleAction {
  var run: (String) -> Void = { _ in }
}

extension EnvironmentValues {
  @Entry var toggleSteps = StepsToggleAction()
}

struct StepsRow: View {
  let segmentID: String
  let group: StepsGroup
  @Environment(\.toggleSteps) private var toggle
  @Environment(ConversationStore.self) private var store: ConversationStore?

  private static let summaryID = "summary"

  private var failed: Bool { !group.live && group.single?.tool?.isError == true }

  private var lineID: String {
    group.open && group.single == nil ? Self.summaryID : group.current?.id ?? Self.summaryID
  }

  private var time: RowTime? {
    group.live ? RowTime(start: group.start, end: nil) : group.end.flatMap { RowTime(start: group.start, end: $0) }
  }

  var body: some View {
    Button {
      toggle.run(segmentID)
    } label: {
      HStack(spacing: 6) {
        icon.stepSlot()
        RollingLine(id: lineID, exists: { id in id == Self.summaryID || group.steps.contains { $0.id == id } }) { id in
          line(id)
        }
        RowTail(time: time, open: group.open)
          .animation(.easeInOut(duration: 0.2), value: group.open)
      }
      .font(.subheadline)
      .foregroundStyle(failed ? AnyShapeStyle(.red) : AnyShapeStyle(.secondary))
      .frame(minHeight: RowMetrics.line)
      .contentShape(.rect)
    }
    .buttonStyle(.plain)
    .accessibilityElement(children: .ignore)
    .accessibilityLabel(spoken)
    .accessibilityValue(group.open ? "Open" : "Closed")
    .accessibilityHint(group.open ? "Hides the steps" : "Shows the steps")
    .accessibilityAddTraits(.isButton)
    .accessibilityIdentifier("steps")
  }

  @ViewBuilder private var icon: some View {
    if group.live {
      SmithSpinner(size: .xs, color: .green, label: "Working")
    } else {
      Image(icon: failed ? .close : .check).font(.footnote)
    }
  }

  @ViewBuilder private func line(_ id: String) -> some View {
    let entry = id == Self.summaryID ? nil : group.steps.first { $0.id == id }
    if let tool = entry?.tool {
      ToolLine(block: tool, withoutCd: true).modifier(Shimmer(active: group.live && tool.running))
    } else if let entry, case .thinking(let thinking) = entry.block {
      Text(BlockView.thinkingTitle(thinking)).lineLimit(1)
        .modifier(Shimmer(active: group.live && entry.streaming))
    } else {
      Text(group.summary).lineLimit(1).monospacedDigit()
    }
  }

  private var spoken: String {
    let text =
      if group.live, let tool = group.current?.tool { "Working. \(ToolLine.spoken(tool, store: store))" }
      else { group.summary }
    return text + (time?.spoken ?? "")
  }
}

private struct StepSlot: ViewModifier {
  @ScaledMetric(relativeTo: .body) private var side = RowMetrics.slot

  func body(content: Content) -> some View {
    content.frame(width: side, height: side)
  }
}

extension View {
  func stepSlot() -> some View { modifier(StepSlot()) }
}

struct WorkingRow: View {
  let message: String?
  var startedAt: Double?

  var body: some View {
    HStack(spacing: 6) {
      SmithSpinner(size: .xs, color: .green, label: message ?? "Working").stepSlot()
      if let message {
        Text(message).lineLimit(1).modifier(Shimmer(active: true))
        Spacer(minLength: 4)
        if let startedAt { Elapsed(start: startedAt) }
      } else {
        Text(verbatim: " ").accessibilityHidden(true)
      }
    }
    .font(.subheadline)
    .foregroundStyle(.secondary)
    .frame(minHeight: RowMetrics.line)
    .accessibilityElement(children: .combine)
    .accessibilityIdentifier("working")
  }
}

struct RollingLine<Line: View>: View {
  let id: String
  let exists: (String) -> Bool
  @ViewBuilder let line: (String) -> Line
  @State private var shown: String?
  @State private var shownAt = Date.distantPast
  @Environment(\.accessibilityReduceMotion) private var reduceMotion

  private static var hold: TimeInterval { 0.5 }

  var body: some View {
    let current = shown.flatMap { exists($0) ? $0 : nil } ?? id
    ZStack(alignment: .leading) {
      line(current)
        .id(current)
        .transition(
          reduceMotion
            ? .identity
            : .asymmetric(
              insertion: .move(edge: .bottom).combined(with: .opacity),
              removal: .move(edge: .top).combined(with: .opacity)))
    }
    .frame(maxWidth: .infinity, alignment: .leading)
    .clipped()
    .task(id: id) {
      if let shown, shown != id, exists(shown) {
        let wait = shownAt.timeIntervalSinceNow + Self.hold
        if wait > 0 { try? await Task.sleep(for: .seconds(wait)) }
        guard !Task.isCancelled else { return }
        withAnimation(reduceMotion ? nil : .easeOut(duration: 0.3)) { self.shown = id }
      } else {
        guard shown != id else { return }
        shown = id
      }
      shownAt = .now
    }
  }
}

struct ToolLine: View {
  let block: ToolBlock
  var withoutCd = false
  @Environment(ConversationStore.self) private var store: ConversationStore?

  @MainActor static func title(_ block: ToolBlock) -> String {
    ToolRenderers.renderer(block.name)?.label?(block) ?? ToolText.displayName(block.name)
  }

  @MainActor static func summary(_ block: ToolBlock) -> String {
    ToolRenderers.renderer(block.name)?.summary?(block) ?? ToolText.summary(block)
  }

  @MainActor static func spoken(_ block: ToolBlock, store: ConversationStore?) -> String {
    let summary = ToolRenderers.renderer(block.name)?.spoken?(block, store) ?? summary(block)
    return "\(title(block)): \(summary)"
  }

  var body: some View {
    HStack(spacing: 8) {
      Text(Self.title(block))
        .fontWeight(.medium)
        .lineLimit(1)
        .layoutPriority(1)
      if let summaryView = ToolRenderers.renderer(block.name)?.summaryView {
        summaryView(block)
      } else {
        defaultSummary
      }
    }
  }

  @ViewBuilder private var defaultSummary: some View {
    let stats = block.name == "edit" && !block.running ? ToolText.diffStats(ToolText.patch(block)) : nil
    let summary = Self.summary(block)
    summaryText(
      withoutCd && block.name == "bash" ? StepsSummary.withoutLeadingCd(summary) : summary,
      file: withoutCd ? nil : ToolText.filePath(block)
    )
    .lineLimit(1)
    .truncationMode(.tail)
    .monospacedDigit()
    if let stats, stats.added + stats.removed > 0 {
      HStack(spacing: 8) {
        Text("+\(stats.added)").foregroundStyle(.green)
        Text("−\(stats.removed)").foregroundStyle(.red)
      }
      .font(.system(.subheadline, design: .monospaced))
      .fixedSize()
      .accessibilityLabel("\(stats.added) lines added, \(stats.removed) lines removed")
    }
  }

  private func summaryText(_ summary: String, file: String?) -> Text {
    guard let file, summary.hasPrefix(file) else { return Text(summary) }
    let rest = summary.dropFirst(file.count)
    let end = rest.firstIndex(of: " ") ?? rest.endIndex
    let fileText = file + rest[rest.startIndex..<end]
    let link = Text(fileText).foregroundStyle(Color.primary.opacity(0.85)).underline(color: .secondary.opacity(0.5))
    return Text("\(link)\(String(rest[end...]))")
  }
}

struct Shimmer: ViewModifier {
  let active: Bool
  @Environment(\.accessibilityReduceMotion) private var reduceMotion

  func body(content: Content) -> some View {
    content.overlay {
      if active && !reduceMotion {
        ShimmerBand()
          .mask(alignment: .leading) { content }
          .allowsHitTesting(false)
          .accessibilityHidden(true)
      }
    }
  }
}

private struct ShimmerBand: UIViewRepresentable {
  func makeUIView(context: Context) -> ShimmerBandView { ShimmerBandView() }
  func updateUIView(_ view: ShimmerBandView, context: Context) {}
}

private final class ShimmerBandView: UIView {
  override static var layerClass: AnyClass { CAGradientLayer.self }
  private static let key = "smith.shimmer"
  private static let period = 2.0

  override init(frame: CGRect) {
    super.init(frame: frame)
    isUserInteractionEnabled = false
    registerForTraitChanges([UITraitUserInterfaceStyle.self]) { (view: ShimmerBandView, _) in view.applyColors() }
    applyColors()
  }

  required init?(coder: NSCoder) { fatalError("init(coder:) is not used") }

  private func applyColors() {
    guard let gradient = layer as? CAGradientLayer else { return }
    let color = UIColor.label.resolvedColor(with: traitCollection)
    gradient.startPoint = CGPoint(x: 0, y: 0.5)
    gradient.endPoint = CGPoint(x: 1, y: 0.5)
    gradient.colors = [0, 0.85, 0].map { color.withAlphaComponent($0).cgColor }
    gradient.locations = [-0.6, -0.3, 0]
  }

  override func didMoveToWindow() {
    super.didMoveToWindow()
    guard window != nil, layer.animation(forKey: Self.key) == nil else { return }
    let sweep = CABasicAnimation(keyPath: "locations")
    sweep.fromValue = [-0.6, -0.3, 0]
    sweep.toValue = [1, 1.3, 1.6]
    sweep.duration = Self.period
    sweep.repeatCount = .infinity
    sweep.isRemovedOnCompletion = false
    sweep.timeOffset = CACurrentMediaTime().truncatingRemainder(dividingBy: Self.period)
    layer.add(sweep, forKey: Self.key)
  }
}
