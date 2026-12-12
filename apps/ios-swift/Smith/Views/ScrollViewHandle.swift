import SwiftUI
import UIKit

/// The UIKit scroll view under a SwiftUI `ScrollView`, for what SwiftUI
/// cannot do: stop a fling, and move the content with the keyboard. Put
/// `ScrollViewHandle.Probe` in the background of the scroll view's content.
@MainActor
final class ScrollViewHandle {
  weak var scrollView: UIScrollView?

  /// Stop a fling (or the bounce) where the content is now. A programmatic
  /// scroll while the content still decelerates did nothing.
  func stopMoving() {
    guard let scrollView, scrollView.isDecelerating || scrollView.isDragging else { return }
    scrollView.setContentOffset(scrollView.contentOffset, animated: false)
  }

  // MARK: - Keyboard

  /// True when the view keeps to the end as the keyboard moves: it is
  /// placed, it was at the end before the change, and no message of yours
  /// is held at the top.
  var canFollowKeyboard: () -> Bool = { false }
  /// True when the content stays where it is as the keyboard moves (just
  /// after Send: the message moves to the top next).
  var holdForKeyboard: () -> Bool = { false }
  /// The height of the bar at the bottom (the composer), without the
  /// keyboard and the home indicator.
  var barHeight: () -> CGFloat = { 0 }
  /// How far the keyboard covers the scroll view now (0 when it is down).
  private var keyboardOverlap: CGFloat = 0
  private var observer: NSObjectProtocol?

  /// Start to follow the keyboard (when the scroll view is found).
  fileprivate func observeKeyboard() {
    guard observer == nil else { return }
    // `queue: nil`: the block runs at once, in the same run loop turn as the
    // keyboard's own animation starts.
    observer = NotificationCenter.default.addObserver(
      forName: UIResponder.keyboardWillChangeFrameNotification, object: nil, queue: nil
    ) { [weak self] note in
      let info = note.userInfo ?? [:]
      let end = (info[UIResponder.keyboardFrameEndUserInfoKey] as? NSValue)?.cgRectValue ?? .zero
      let duration = info[UIResponder.keyboardAnimationDurationUserInfoKey] as? TimeInterval ?? 0.25
      let curve = info[UIResponder.keyboardAnimationCurveUserInfoKey] as? UInt ?? 7
      MainActor.assumeIsolated {
        self?.keyboardWillChange(end: end, duration: duration, curve: curve)
      }
    }
  }

  /// The keyboard moves to `end` (screen coordinates). When the view keeps
  /// to the end, move the content to the new end in the same run loop turn,
  /// with the keyboard's duration and curve (as Messages does), so the last
  /// line keeps its distance to the composer all the way; a quick change
  /// back starts from where the content is (`.beginFromCurrentState`).
  /// Else nothing moves: the reading position stays.
  private func keyboardWillChange(end: CGRect, duration: TimeInterval, curve: UInt) {
    guard let scrollView, let window = scrollView.window else { return }
    let old = keyboardOverlap
    // The overlap of the keyboard with the scroll view, in window points.
    let keyboard = window.convert(end, from: window.screen.coordinateSpace)
    let frame = scrollView.convert(scrollView.bounds, to: window)
    let new = keyboard.intersects(frame) ? max(0, frame.maxY - keyboard.minY) : 0
    keyboardOverlap = new
    // An interactive dismissal moves with the finger: do not fight it.
    guard !scrollView.isTracking, abs(new - old) > 0.5 else { return }
    let hold = holdForKeyboard()
    guard hold || canFollowKeyboard() else { return }
    // Where the content is on screen now (also in the middle of a move).
    let from = scrollView.layer.presentation()?.bounds.origin.y ?? scrollView.contentOffset.y
    // SwiftUI applies the new insets in a layout pass after this
    // notification and sets its own offset (an offset set before that pass
    // was lost; a smaller inset pulls the offset in at once). Run that pass
    // now, put the content back where it is on screen, and then move it in
    // the keyboard's animation.
    window.layoutIfNeeded()
    UIView.performWithoutAnimation {
      scrollView.layer.removeAllAnimations()
      scrollView.contentOffset.y = from
    }
    if hold { return }
    let home = window.safeAreaInsets.bottom
    let bar = barHeight()
    let height = scrollView.contentSize.height
    let top = scrollView.adjustedContentInset.top
    // The new end, with the new keyboard. (Whether the view keeps to the
    // end is decided before, by `canFollowKeyboard`, not from the offset:
    // the lazy content's height changes as rows are measured.)
    let target = max(-top, height + bar + max(new, home) - scrollView.bounds.height)
    UIView.animate(
      withDuration: duration, delay: 0,
      options: [UIView.AnimationOptions(rawValue: curve << 16), .beginFromCurrentState, .allowUserInteraction]
    ) {
      scrollView.contentOffset.y = target
    }
  }

  /// Scroll to a content offset (UIKit's, from the top of the content
  /// with the inset below it), in a short animation; within the content.
  /// False when there is no scroll view yet.
  /// A jump: to `offset` (as `scroll(to:)`), in the scroll view's own
  /// animation, which lays out the lazy rows on the way at each frame; or
  /// at once.
  @discardableResult
  func jump(to offset: CGFloat, animated: Bool) -> Bool {
    guard let scrollView else { return false }
    let inset = scrollView.adjustedContentInset
    let end = max(-inset.top, scrollView.contentSize.height + inset.bottom - scrollView.bounds.height)
    let target = min(max(offset, -inset.top), end)
    guard abs(target - scrollView.contentOffset.y) > 0.5 else { return true }
    scrollView.setContentOffset(CGPoint(x: scrollView.contentOffset.x, y: target), animated: animated)
    return true
  }

  /// Auto-Scroll to Latest: down to `offset` (as `scroll(to:)`) in a short
  /// glide that starts from where the last one is now, so new lines in
  /// quick succession make one smooth movement; or at once.
  func follow(to offset: CGFloat, animated: Bool) {
    guard let scrollView, !scrollView.isTracking, !scrollView.isDecelerating else { return }
    let inset = scrollView.adjustedContentInset
    let end = max(-inset.top, scrollView.contentSize.height + inset.bottom - scrollView.bounds.height)
    let target = min(max(offset, -inset.top), end)
    guard target > scrollView.contentOffset.y + 0.5 else { return }
    guard animated else {
      scrollView.contentOffset.y = target
      return
    }
    UIView.animate(
      withDuration: 0.18, delay: 0, options: [.curveEaseOut, .beginFromCurrentState, .allowUserInteraction]
    ) {
      scrollView.contentOffset.y = target
    }
  }

  func scroll(to offset: CGFloat) -> Bool {
    guard let scrollView else { return false }
    let inset = scrollView.adjustedContentInset
    let end = max(-inset.top, scrollView.contentSize.height + inset.bottom - scrollView.bounds.height)
    let target = min(max(offset, -inset.top), end)
    guard abs(target - scrollView.contentOffset.y) > 0.5 else { return true }
    UIView.animate(withDuration: 0.3, delay: 0, options: [.curveEaseInOut, .beginFromCurrentState, .allowUserInteraction]) {
      scrollView.contentOffset.y = target
    }
    return true
  }

  #if DEBUG
    /// UIKit's geometry, for the placement log.
    var debugGeometry: String {
      guard let view = scrollView else { return "uikit=nil" }
      let inset = view.adjustedContentInset
      let maxOffset = max(-inset.top, view.contentSize.height + inset.bottom - view.bounds.height)
      return String(
        format: "uikit offset=%.0f max=%.0f size=%.0f bounds=%.0f inset=%.0f/%.0f", view.contentOffset.y, maxOffset,
        view.contentSize.height, view.bounds.height, inset.top, inset.bottom)
    }
  #endif

  struct Probe: UIViewRepresentable {
    let handle: ScrollViewHandle

    func makeUIView(context: Context) -> ProbeView {
      let view = ProbeView()
      view.handle = handle
      view.isUserInteractionEnabled = false
      return view
    }

    func updateUIView(_ view: ProbeView, context: Context) {
      view.handle = handle
    }
  }

  final class ProbeView: UIView {
    var handle: ScrollViewHandle?

    override func didMoveToWindow() {
      super.didMoveToWindow()
      var view = superview
      while let current = view, !(current is UIScrollView) { view = current.superview }
      handle?.scrollView = view as? UIScrollView
      if view != nil { handle?.observeKeyboard() }
    }
  }
}
