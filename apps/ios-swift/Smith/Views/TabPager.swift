import QuartzCore
import SwiftUI

@MainActor @Observable final class TabPager {
  private(set) var position: CGFloat = 0
  private(set) var moving = false

  @ObservationIgnored private var target: CGFloat = 0
  @ObservationIgnored private var velocity: CGFloat = 0
  @ObservationIgnored private var base: CGFloat = 0
  @ObservationIgnored private var dragging = false
  @ObservationIgnored private var link: CADisplayLink?
  @ObservationIgnored private var last: CFTimeInterval = 0

  private static let stiffness: CGFloat = 420
  private static let damping: CGFloat = 2 * 420.0.squareRoot()

  func jump(to index: Int) {
    guard !dragging else { return }
    stop()
    target = CGFloat(index)
    velocity = 0
    if position != target { position = target }
    if moving { moving = false }
  }

  func settle(to index: Int, speed: CGFloat = 0, animated: Bool = true) {
    guard !dragging else { return }
    guard animated else { return jump(to: index) }
    let end = CGFloat(index)
    if link != nil, target == end { return }
    target = end
    velocity = speed
    guard abs(position - end) > 0.0005 || abs(speed) > 0.01 else { return jump(to: index) }
    if !moving { moving = true }
    if link == nil {
      let link = CADisplayLink(target: Tick(pager: self), selector: #selector(Tick.tick))
      link.preferredFrameRateRange = CAFrameRateRange(minimum: 80, maximum: 120, preferred: 120)
      link.add(to: .main, forMode: .common)
      self.link = link
      last = 0
    }
  }

  func beginDrag() {
    stop()
    dragging = true
    base = position
    velocity = 0
    if !moving { moving = true }
  }

  @discardableResult func drag(by delta: CGFloat, pages: Int) -> CGFloat {
    let raw = base + delta
    let end = CGFloat(max(pages - 1, 0))
    var value = min(max(raw, 0), end)
    if raw < 0 { value = -Self.resist(-raw) }
    if raw > end { value = end + Self.resist(raw - end) }
    if value != position { position = value }
    return raw
  }

  func endDrag() { dragging = false }

  private static func resist(_ distance: CGFloat) -> CGFloat {
    (1 - 1 / (distance * 0.55 + 1))
  }

  private func stop() {
    link?.invalidate()
    link = nil
  }

  private func step(_ time: CFTimeInterval) {
    defer { last = time }
    guard last > 0 else { return }
    var left = min(CGFloat(time - last), 0.05)
    var value = position
    while left > 0 {
      let dt = min(left, 0.004)
      velocity += (-Self.stiffness * (value - target) - Self.damping * velocity) * dt
      value += velocity * dt
      left -= dt
    }
    if abs(value - target) < 0.0005, abs(velocity) < 0.02 {
      stop()
      velocity = 0
      position = target
      moving = false
    } else {
      position = value
    }
  }

  private final class Tick: NSObject {
    weak var pager: TabPager?
    init(pager: TabPager) { self.pager = pager }
    @MainActor @objc func tick(_ link: CADisplayLink) {
      guard let pager else { return link.invalidate() }
      pager.step(link.targetTimestamp)
    }
  }
}

struct PagerSlot: ViewModifier {
  let pager: TabPager
  let width: CGFloat
  let reduceMotion: Bool
  let distance: (CGFloat) -> CGFloat

  func body(content: Content) -> some View {
    let distance = distance(pager.position)
    let shows = abs(distance) < (reduceMotion ? 0.5 : 1)
    content
      .offset(x: reduceMotion ? 0 : distance * width)
      .opacity(shows ? 1 : 0)
      .animation(reduceMotion ? .easeInOut(duration: 0.2) : nil, value: shows)
  }
}

struct PagerRest: ViewModifier {
  let pager: TabPager
  let action: () -> Void

  func body(content: Content) -> some View {
    content.onChange(of: pager.moving) { _, moving in
      if !moving { action() }
    }
  }
}

private struct PageMargins: ViewModifier {
  @State private var sideInsets = EdgeInsets()

  func body(content: Content) -> some View {
    content
      .contentMargins(.leading, 20 + sideInsets.leading, for: .scrollContent)
      .contentMargins(.trailing, 20 + sideInsets.trailing, for: .scrollContent)
      .onGeometryChange(for: EdgeInsets.self) { $0.safeAreaInsets } action: { sideInsets = $0 }
  }
}

extension View {
  func pageMargins() -> some View { modifier(PageMargins()) }
}
