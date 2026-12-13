import SwiftUI
import UIKit

/// The UIKit scroll view under a SwiftUI `ScrollView`, for what SwiftUI
/// cannot do: stop a fling, and scroll in UIKit's own animation. Put
/// `ScrollViewHandle.Probe` in the background of the scroll view's content.
@MainActor
final class ScrollViewHandle {
  weak var scrollView: UIScrollView?

  /// Stop a fling (or the bounce) where the content is now. A programmatic
  /// scroll while the content still decelerates did nothing.
  /// A picture of the scroll view as it shows now, on top of it: the cut
  /// of a far jump happens under it, and `fadeAway` cross-fades it into
  /// the new place.
  func cover() -> UIView? {
    guard let scrollView, let superview = scrollView.superview,
      let picture = scrollView.snapshotView(afterScreenUpdates: false)
    else { return nil }
    // On the view's background: the picture of a clear scroll view lets
    // the content under it show through.
    let cover = UIView(frame: scrollView.frame)
    cover.backgroundColor = scrollView.backgroundColor ?? .systemBackground
    if cover.backgroundColor == .clear { cover.backgroundColor = .systemBackground }
    cover.isUserInteractionEnabled = false
    picture.frame = cover.bounds
    cover.addSubview(picture)
    superview.insertSubview(cover, aboveSubview: scrollView)
    return cover
  }

  static func fadeAway(_ cover: UIView?) {
    guard let cover else { return }
    UIView.animate(withDuration: 0.12, delay: 0, options: [.curveEaseOut]) {
      cover.alpha = 0
    } completion: { _ in
      cover.removeFromSuperview()
    }
  }

  func stopMoving() {
    guard let scrollView, scrollView.isDecelerating || scrollView.isDragging else { return }
    scrollView.setContentOffset(scrollView.contentOffset, animated: false)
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
    }
  }
}
