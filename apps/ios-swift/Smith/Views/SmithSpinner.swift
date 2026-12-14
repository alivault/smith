import SwiftUI
import UIKit

/// The web's spinner (`components/ui/spinner.tsx`): Lucide's
/// `loader-circle` (an arc of 288° with round caps, a 2 pt stroke on a
/// 24 pt box), in the accent color, one turn a second, linear. With Reduce
/// Motion it does not turn. VoiceOver reads "Loading" (or the caller's
/// label).
///
/// The turn is a Core Animation rotation of a shape layer, with its phase
/// taken from the clock: no SwiftUI body runs per frame (the conversation's
/// cells stay still while it turns), and a cell that is reused, measured
/// again, or put back in the window shows the same phase, with no restart.
struct SmithSpinner: View {
  enum Size {
    /// 12 pt (the web's `xs`; a system `.mini` indicator).
    case xs
    /// 14 pt (the web's default `sm`; a system `.small` indicator).
    case sm
    /// 16 pt (the web's `md`; a system indicator in a row or a button).
    case md
    /// 24 pt: a loader in the middle of a page.
    case large

    var points: CGFloat {
      switch self {
      case .xs: 12
      case .sm: 14
      case .md: 16
      case .large: 24
      }
    }
  }

  var size: Size = .sm
  var color: Color = .accentColor
  var label: String = "Loading"

  /// Scales with Dynamic Type, as the text next to it.
  @ScaledMetric(relativeTo: .body) private var scale: CGFloat = 1
  @Environment(\.accessibilityReduceMotion) private var reduceMotion

  var body: some View {
    let side = (size.points * scale).rounded()
    SpinnerArc(color: UIColor(color), turning: !reduceMotion)
      .frame(width: side, height: side)
      .accessibilityElement()
      .accessibilityLabel(label)
      .accessibilityAddTraits(.updatesFrequently)
  }
}

/// A page's loader: the spinner, and a text under it when there is one
/// (as `ProgressView("Loading agents…")` was).
struct SmithLoader: View {
  var text: String?

  var body: some View {
    VStack(spacing: 10) {
      SmithSpinner(size: .large, label: text ?? "Loading")
      if let text {
        Text(text)
          .font(.subheadline)
          .foregroundStyle(.secondary)
          .accessibilityHidden(true)
      }
    }
  }
}

/// The turning arc alone, for a caller that sizes it (the jump buttons'
/// spinner, as the web's: the icon 2 pt larger than the button, with a
/// 1.5 stroke). Hidden from VoiceOver: the caller's label says it.
struct SpinnerArc: UIViewRepresentable {
  let color: UIColor
  let turning: Bool
  /// The stroke on Lucide's 24 pt box (its `strokeWidth`).
  var stroke: CGFloat = 2

  func makeUIView(context: Context) -> SpinnerArcView { SpinnerArcView() }

  func updateUIView(_ view: SpinnerArcView, context: Context) {
    view.color = color
    view.turning = turning
    view.stroke = stroke
  }
}

final class SpinnerArcView: UIView {
  private let arc = CAShapeLayer()
  private static let key = "smith.spin"

  var color: UIColor = .tintColor {
    didSet { if color != oldValue { applyColor() } }
  }

  var turning = true {
    didSet { if turning != oldValue { updateTurn() } }
  }

  var stroke: CGFloat = 2 {
    didSet { if stroke != oldValue { setNeedsLayout() } }
  }

  override init(frame: CGRect) {
    super.init(frame: frame)
    isUserInteractionEnabled = false
    backgroundColor = .clear
    arc.fillColor = nil
    arc.lineCap = .round
    layer.addSublayer(arc)
    registerForTraitChanges([UITraitUserInterfaceStyle.self, UITraitAccessibilityContrast.self]) {
      (view: SpinnerArcView, _) in view.applyColor()
    }
    applyColor()
  }

  required init?(coder: NSCoder) { fatalError("init(coder:) is not used") }

  override func layoutSubviews() {
    super.layoutSubviews()
    let side = min(bounds.width, bounds.height)
    guard side > 0 else { return }
    // Lucide's path on its 24 pt box: `M21 12a9 9 0 1 1-6.219-8.56`, an
    // arc of radius 9 from 3 o'clock, clockwise, to 72° before it.
    let unit = side / 24
    CATransaction.begin()
    CATransaction.setDisableActions(true)
    arc.frame = CGRect(x: (bounds.width - side) / 2, y: (bounds.height - side) / 2, width: side, height: side)
    arc.lineWidth = stroke * unit
    arc.path =
      UIBezierPath(
        arcCenter: CGPoint(x: side / 2, y: side / 2), radius: 9 * unit, startAngle: 0,
        endAngle: 2 * .pi - 72 * .pi / 180, clockwise: true
      ).cgPath
    CATransaction.commit()
  }

  override func didMoveToWindow() {
    super.didMoveToWindow()
    // UIKit can take a layer's animations away out of the window (and in
    // the background); the phase comes from the clock, so it goes on.
    updateTurn()
  }

  private func applyColor() {
    CATransaction.begin()
    CATransaction.setDisableActions(true)
    arc.strokeColor = color.resolvedColor(with: traitCollection).cgColor
    CATransaction.commit()
  }

  private func updateTurn() {
    guard turning, window != nil else {
      arc.removeAnimation(forKey: Self.key)
      return
    }
    guard arc.animation(forKey: Self.key) == nil else { return }
    let spin = CABasicAnimation(keyPath: "transform.rotation.z")
    spin.fromValue = 0
    spin.toValue = 2 * Double.pi
    spin.duration = 1
    spin.repeatCount = .infinity
    spin.timingFunction = CAMediaTimingFunction(name: .linear)
    spin.isRemovedOnCompletion = false
    // The same phase for every spinner and every cell: from the clock.
    spin.timeOffset = CACurrentMediaTime().truncatingRemainder(dividingBy: 1)
    spin.beginTime = 0
    arc.add(spin, forKey: Self.key)
  }
}
