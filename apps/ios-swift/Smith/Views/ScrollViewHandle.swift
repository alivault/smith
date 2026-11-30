import SwiftUI
import UIKit

/// The UIKit scroll view under a SwiftUI `ScrollView`, for what SwiftUI
/// cannot do: stop a fling. Put `ScrollViewHandle.Probe` in the background
/// of the scroll view's content.
@MainActor
final class ScrollViewHandle {
  weak var scrollView: UIScrollView?

  /// Stop a fling (or the bounce) where the content is now. A programmatic
  /// scroll while the content still decelerates did nothing.
  func stopMoving() {
    guard let scrollView, scrollView.isDecelerating || scrollView.isDragging else { return }
    scrollView.setContentOffset(scrollView.contentOffset, animated: false)
  }

  /// The keyboard's last animation (duration and curve), from its
  /// notifications. One observer for the app.
  private static var keyboardDuration: TimeInterval = 0.35
  private static var keyboardCurve: UInt = 7
  private static let observer = NotificationCenter.default.addObserver(
    forName: UIResponder.keyboardWillChangeFrameNotification, object: nil, queue: .main
  ) { note in
    let duration = note.userInfo?[UIResponder.keyboardAnimationDurationUserInfoKey] as? TimeInterval
    let curve = note.userInfo?[UIResponder.keyboardAnimationCurveUserInfoKey] as? UInt
    MainActor.assumeIsolated {
      if let duration, duration > 0 { keyboardDuration = duration }
      if let curve { keyboardCurve = curve }
    }
  }

  init() { _ = Self.observer }

  /// Scroll to the end of the content with the keyboard's duration and
  /// curve, so the text moves with the keyboard as it comes up. A second
  /// call while it moves goes on from where the content is. False when there
  /// is no scroll view yet.
  func scrollToEndWithKeyboard() -> Bool {
    guard let scrollView else { return false }
    let inset = scrollView.adjustedContentInset
    let end = max(-inset.top, scrollView.contentSize.height + inset.bottom - scrollView.bounds.height)
    guard abs(end - scrollView.contentOffset.y) > 0.5 else { return true }
    UIView.animate(
      withDuration: Self.keyboardDuration, delay: 0,
      options: [UIView.AnimationOptions(rawValue: Self.keyboardCurve << 16), .beginFromCurrentState, .allowUserInteraction]
    ) {
      scrollView.contentOffset.y = end
    }
    return true
  }

  /// Scroll to a content offset (UIKit's, from the top of the content
  /// with the inset below it), in a short animation; within the content.
  /// False when there is no scroll view yet.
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
