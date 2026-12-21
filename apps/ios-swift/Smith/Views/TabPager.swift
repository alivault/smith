import QuartzCore
import SwiftUI

/// Where the tab pages are: side by side, one page wide each. A drag sets
/// the position directly; a release, a tap on a tab, or a tab that the app
/// selects moves it to that page with a spring that starts at the finger's
/// speed.
///
/// Only the small views that place a page (`PagerSlot`) and the selection
/// capsule of the tab bar read `position`, so a frame of a drag moves
/// layers and builds neither the conversation nor a page again. The spring
/// runs on a display link, not a SwiftUI animation: a touch during the
/// slide takes the pages where they are, with no jump.
@MainActor @Observable final class TabPager {
  /// The page in the middle of the workspace, in pages: 1.5 is half way
  /// from the second page to the third.
  private(set) var position: CGFloat = 0
  /// A drag or a slide is under way.
  private(set) var moving = false

  @ObservationIgnored private var target: CGFloat = 0
  /// In pages each second.
  @ObservationIgnored private var velocity: CGFloat = 0
  @ObservationIgnored private var base: CGFloat = 0
  @ObservationIgnored private var dragging = false
  @ObservationIgnored private var link: CADisplayLink?
  @ObservationIgnored private var last: CFTimeInterval = 0

  /// The spring: no bounce, about a third of a second.
  private static let stiffness: CGFloat = 420
  private static let damping: CGFloat = 2 * 420.0.squareRoot()

  /// Show a page at once.
  func jump(to index: Int) {
    guard !dragging else { return }
    stop()
    target = CGFloat(index)
    velocity = 0
    if position != target { position = target }
    if moving { moving = false }
  }

  /// Slide to a page. `speed` is in pages each second.
  func settle(to index: Int, speed: CGFloat = 0, animated: Bool = true) {
    guard !dragging else { return }
    guard animated else { return jump(to: index) }
    let end = CGFloat(index)
    // The release of a drag selects the tab, and the selection asks for
    // the same page again: keep the speed of the release.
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

  /// A drag takes the pages where they are, also in the middle of a slide.
  func beginDrag() {
    stop()
    dragging = true
    base = position
    velocity = 0
    if !moving { moving = true }
  }

  /// Move with the finger: `delta` pages from where the drag began. Past
  /// the first and the last page the pages resist. Gives the position
  /// with no resistance.
  @discardableResult func drag(by delta: CGFloat, pages: Int) -> CGFloat {
    let raw = base + delta
    let end = CGFloat(max(pages - 1, 0))
    var value = min(max(raw, 0), end)
    if raw < 0 { value = -Self.resist(-raw) }
    if raw > end { value = end + Self.resist(raw - end) }
    if value != position { position = value }
    return raw
  }

  /// The end of a drag. The caller then calls `settle`.
  func endDrag() { dragging = false }

  /// The pull of a scroll view past its end: it follows less and less.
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
    // Small steps keep the spring stable after a dropped frame.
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

  /// The display link keeps its target: a weak link to the pager.
  private final class Tick: NSObject {
    weak var pager: TabPager?
    init(pager: TabPager) { self.pager = pager }
    @MainActor @objc func tick(_ link: CADisplayLink) {
      guard let pager else { return link.invalidate() }
      pager.step(link.targetTimestamp)
    }
  }
}

/// Puts one page at its place for the pager's position. `distance` gives
/// how far the page is from the middle, in pages (0: it shows). A page
/// that is a whole page away is hidden, so it costs no drawing.
///
/// With Reduce Motion nothing slides: the page nearest to the position
/// shows, with a cross-fade.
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

/// Runs `action` when a drag or a slide of the pager ends. A view of its
/// own, so the conversation is not built again for it.
struct PagerRest: ViewModifier {
  let pager: TabPager
  let action: () -> Void

  func body(content: Content) -> some View {
    content.onChange(of: pager.moving) { _, moving in
      if !moving { action() }
    }
  }
}

/// Fixed side margins for a list on a tab page. By default a list takes
/// its margins from its host's edges (UIKit's
/// `preservesSuperviewLayoutMargins`). The pager moves the page, so while
/// it is off its place its rows are laid out wider, and laid out again
/// as it lands: text wraps in another way in the middle of a drag. The
/// safe area comes from the layout, which the pager's offset does not
/// change.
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
  /// See `PageMargins`.
  func pageMargins() -> some View { modifier(PageMargins()) }
}
