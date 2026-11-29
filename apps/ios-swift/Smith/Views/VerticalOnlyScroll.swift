import SwiftUI
import UIKit

/// Keeps the enclosing scroll view from moving sideways. SwiftUI sometimes
/// set the conversation's horizontal offset to its side padding (16 pt) while
/// the content grew, so the whole conversation moved left. Put it in the
/// background of the scroll view's content.
struct VerticalOnlyScroll: UIViewRepresentable {
  func makeUIView(context: Context) -> Probe { Probe() }
  func updateUIView(_ view: Probe, context: Context) {}

  final class Probe: UIView {
    private var observation: NSKeyValueObservation?

    override func didMoveToWindow() {
      super.didMoveToWindow()
      observation = nil
      guard window != nil else { return }
      var view = superview
      while let current = view, !(current is UIScrollView) { view = current.superview }
      guard let scrollView = view as? UIScrollView else { return }
      observation = scrollView.observe(\.contentOffset, options: [.new]) { scrollView, _ in
        let x = -scrollView.adjustedContentInset.left
        guard abs(scrollView.contentOffset.x - x) > 0.5 else { return }
        MainActor.assumeIsolated {
          scrollView.contentOffset.x = x
        }
      }
    }
  }
}
