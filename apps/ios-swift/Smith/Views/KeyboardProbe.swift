import UIKit

#if DEBUG
  @MainActor final class KeyboardProbe: NSObject {
    static let shared = KeyboardProbe()
    private var link: CADisplayLink?
    private var until: CFTimeInterval = 0
    private var start: CFTimeInterval = 0
    private var tracker: UIView?
    private var lastKeyboard: CGFloat?
    private var lastOffset: CGFloat?
    private var lastGap: CGFloat?
    private var lastMove: CFTimeInterval = 0

    static func install() {
      guard UserDefaults.standard.bool(forKey: "logKeyboard") else { return }
      for name in [UIResponder.keyboardWillChangeFrameNotification, UIResponder.keyboardDidChangeFrameNotification] {
        NotificationCenter.default.addObserver(forName: name, object: nil, queue: .main) { note in
          let duration = note.userInfo?[UIResponder.keyboardAnimationDurationUserInfoKey] as? Double ?? 0
          let end = (note.userInfo?[UIResponder.keyboardFrameEndUserInfoKey] as? CGRect)?.minY ?? 0
          let name = note.name.rawValue
          MainActor.assumeIsolated {
            EngineLog.write(String(format: "keyboard %@ end=%.1f duration=%.3f", name, end, duration))
            shared.run(for: duration + 0.3)
          }
        }
      }
      shared.run(for: .infinity)
    }

    private func run(for seconds: Double) {
      let now = CACurrentMediaTime()
      until = max(until, now + seconds)
      guard link == nil else { return }
      start = now
      lastKeyboard = nil
      lastOffset = nil
      lastGap = nil
      let link = CADisplayLink(target: self, selector: #selector(frame))
      link.add(to: .main, forMode: .common)
      self.link = link
    }

    private var window: UIWindow? {
      UIApplication.shared.connectedScenes.compactMap { ($0 as? UIWindowScene)?.keyWindow }.first
    }

    private func keyboardTop(in window: UIWindow) -> CGFloat {
      if tracker?.window !== window, let root = window.rootViewController?.view {
        let view = UIView()
        view.isUserInteractionEnabled = false
        view.translatesAutoresizingMaskIntoConstraints = false
        root.addSubview(view)
        root.keyboardLayoutGuide.followsUndockedKeyboard = true
        NSLayoutConstraint.activate([
          view.bottomAnchor.constraint(equalTo: root.keyboardLayoutGuide.topAnchor),
          view.leadingAnchor.constraint(equalTo: root.leadingAnchor),
          view.widthAnchor.constraint(equalToConstant: 1),
          view.heightAnchor.constraint(equalToConstant: 1),
        ])
        tracker = view
      }
      guard let tracker else { return 0 }
      let layer = tracker.layer.presentation() ?? tracker.layer
      return tracker.superview.map { $0.convert(layer.frame, to: window).maxY } ?? 0
    }

    private func composerText(in view: UIView) -> UITextView? {
      if let t = view as? UITextView, t.isEditable, t.window != nil { return t }
      for v in view.subviews { if let t = composerText(in: v) { return t } }
      return nil
    }

    private func list(in view: UIView) -> UIScrollView? {
      var best: UIScrollView?
      func walk(_ v: UIView) {
        if let s = v as? UIScrollView, s.bounds.height > 300, s.contentSize.width <= s.bounds.width + 1,
          s.window != nil
        {
          if best == nil || s.bounds.height * s.bounds.width > best!.bounds.height * best!.bounds.width { best = s }
        }
        v.subviews.forEach(walk)
      }
      walk(view)
      return best
    }

    @objc private func frame() {
      let now = CACurrentMediaTime()
      guard let window, let list = list(in: window) else { return }
      let keyboard = keyboardTop(in: window)
      if lastKeyboard.map({ abs($0 - keyboard) > 0.05 }) ?? false { lastMove = now }
      guard now - lastMove < 0.3 else {
        lastKeyboard = keyboard
        lastGap = nil
        return
      }
      let windowLayer = window.layer.presentation() ?? window.layer
      let layer = list.layer.presentation() ?? list.layer
      let offset = layer.bounds.origin.y
      let end = layer.convert(CGPoint(x: 0, y: list.contentSize.height), to: windowLayer).y
      guard let composer = composerText(in: window) else { return }
      let composerLayer = composer.layer.presentation() ?? composer.layer
      let composerTop = composerLayer.convert(CGPoint.zero, to: windowLayer).y
      let gap = composerTop - end
      let moved =
        lastKeyboard.map { abs($0 - keyboard) > 0.05 } ?? true || lastOffset.map { abs($0 - offset) > 0.05 } ?? true
      if moved {
        let step = lastGap.map { gap - $0 } ?? 0
        EngineLog.write(String(
            format: "kbframe t=%.3f keyboardTop=%.1f offset=%.1f contentEnd=%.1f composerTop=%.1f gap=%.1f step=%.1f", now,
            keyboard, offset, end, composerTop, gap, step))
      }
      lastKeyboard = keyboard
      lastOffset = offset
      lastGap = gap
    }
  }

#endif
