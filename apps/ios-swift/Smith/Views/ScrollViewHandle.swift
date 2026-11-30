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
