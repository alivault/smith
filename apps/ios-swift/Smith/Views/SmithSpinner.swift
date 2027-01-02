import SwiftUI
import UIKit

struct SmithSpinner: View {
  enum Size {
    case xs
    case sm
    case md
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

struct SpinnerArc: UIViewRepresentable {
  let color: UIColor
  let turning: Bool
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
    spin.timeOffset = CACurrentMediaTime().truncatingRemainder(dividingBy: 1)
    spin.beginTime = 0
    arc.add(spin, forKey: Self.key)
  }
}
