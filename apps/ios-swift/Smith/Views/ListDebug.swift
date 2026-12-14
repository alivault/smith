import SwiftUI
import UIKit

// Debug tools of the conversation list (`ChatList.swift`): `-logEngine YES`
// writes `Documents/engine.log`; `-autoJumps "prev next …"` taps the jump
// buttons; the probes measure motion and streaming.

/// The same counters for every engine: at open, whether the first shown
/// frame and the next seconds show rows and the last row; after Send,
/// whether your message shows and how far it is from its place.
enum EngineLog {
  static let enabled: Bool = {
    #if DEBUG
      UserDefaults.standard.bool(forKey: "logEngine")
    #else
      false
    #endif
  }()

  static func write(_ text: String) {
    guard enabled else { return }
    let line = String(format: "%.3f list %@\n", Date.now.timeIntervalSince1970, text)
    let url = URL.documentsDirectory.appending(path: "engine.log")
    if let handle = try? FileHandle(forWritingTo: url) {
      handle.seekToEndOfFile()
      handle.write(Data(line.utf8))
      try? handle.close()
    } else {
      try? Data(line.utf8).write(to: url)
    }
  }

  /// Checks at these times after an event (seconds).
  static let checkTimes: [Double] = [0, 0.1, 0.3, 1, 2, 4]
}

// MARK: - Motion probe

/// Debug measures of a jump's motion, for any engine (`-logEngine YES`):
/// from the tap, each display frame reads the list's scroll view. It logs
/// the time to the first frame that moved, the motion's length, the frames
/// that took longer than 25 ms (dropped frames), and the longest frame.
/// The cost of a stream, for the log: the main thread's CPU time over the
/// stream's span (its share of the wall time), the frames and dropped
/// frames of a display link, and the time in the list's updates.
@MainActor final class StreamProbe: NSObject {
  static let shared = StreamProbe()
  private var link: CADisplayLink?
  private var start: CFTimeInterval = 0
  private var cpuStart: Double = 0
  private var last: CFTimeInterval = 0
  private var frames = 0
  private var dropped = 0
  private var longest: CFTimeInterval = 0
  private var updates = 0
  private var updateTime: CFTimeInterval = 0
  private var longestUpdate: CFTimeInterval = 0
  private var label = ""

  var running: Bool { link != nil }

  func begin(_ label: String) {
    guard EngineLog.enabled, link == nil else { return }
    self.label = label
    start = CACurrentMediaTime()
    lastReport = start
    cpuStart = Self.mainCPU()
    last = 0
    frames = 0
    dropped = 0
    longest = 0
    updates = 0
    parts = [:]
    updateTime = 0
    longestUpdate = 0
    let link = CADisplayLink(target: self, selector: #selector(tick(_:)))
    link.add(to: .main, forMode: .common)
    self.link = link
  }

  private var parts: [String: CFTimeInterval] = [:]

  /// Time of one part of the work, by name.
  func add(_ name: String, since start: CFTimeInterval) {
    guard link != nil else { return }
    parts[name, default: 0] += CACurrentMediaTime() - start
  }

  func update(_ time: CFTimeInterval) {
    guard link != nil else { return }
    updates += 1
    updateTime += time
    longestUpdate = max(longestUpdate, time)
  }

  @objc private func tick(_ link: CADisplayLink) {
    let now = link.timestamp
    if last > 0 {
      let gap = now - last
      let frame = link.targetTimestamp - link.timestamp
      if gap > max(frame, 1.0 / 120) * 1.5 { dropped += Int((gap / max(frame, 1.0 / 120)).rounded()) - 1 }
      longest = max(longest, gap)
    }
    frames += 1
    last = now
    if now - lastReport > 10 {
      lastReport = now
      write("so-far")
    }
  }

  private var lastReport: CFTimeInterval = 0

  func end() {
    guard let link else { return }
    link.invalidate()
    self.link = nil
    write("end")
  }

  private func write(_ kind: String) {
    let span = CACurrentMediaTime() - start
    let cpu = Self.mainCPU() - cpuStart
    EngineLog.write(String(
        format:
          "stream %@ %@ span=%.1fs mainCPU=%.0f%% frames=%d dropped=%d (%.1f%%) longestFrame=%.1fms updates=%d updateMs=%.0f longestUpdateMs=%.1f",
        kind, label, span, span > 0 ? cpu / span * 100 : 0, frames, dropped,
        frames + dropped > 0 ? Double(dropped) / Double(frames + dropped) * 100 : 0, longest * 1000, updates, updateTime * 1000,
        longestUpdate * 1000) + " "
        + parts.sorted { $0.key < $1.key }.map { String(format: "%@=%.0fms", $0.key, $0.value * 1000) }.joined(
          separator: " "))
  }

  /// The main thread's CPU time (user and system), in seconds.
  private static func mainCPU() -> Double {
    let thread = pthread_mach_thread_np(pthread_self())
    var info = thread_basic_info()
    var count = mach_msg_type_number_t(MemoryLayout<thread_basic_info>.size / MemoryLayout<integer_t>.size)
    let result = withUnsafeMutablePointer(to: &info) {
      $0.withMemoryRebound(to: integer_t.self, capacity: Int(count)) {
        thread_info(thread, thread_flavor_t(THREAD_BASIC_INFO), $0, &count)
      }
    }
    guard result == KERN_SUCCESS else { return 0 }
    return Double(info.user_time.seconds + info.system_time.seconds)
      + Double(info.user_time.microseconds + info.system_time.microseconds) / 1e6
  }
}

@MainActor enum MotionProbe {
  private static var link: CADisplayLink?
  private static var target: ProbeTarget?

  static func mark(_ label: String) {
    #if DEBUG
      guard EngineLog.enabled, let scroll = listScrollView() else { return }
      link?.invalidate()
      let probe = ProbeTarget(label: label, scroll: scroll)
      let link = CADisplayLink(target: probe, selector: #selector(ProbeTarget.step))
      link.preferredFrameRateRange = CAFrameRateRange(minimum: 60, maximum: 120, preferred: 120)
      link.add(to: .main, forMode: .common)
      self.link = link
      target = probe
    #endif
  }

  /// The tallest vertical scroll view on screen with more than two screens
  /// of content: the conversation.
  static func listScrollView() -> UIScrollView? {
    let window = UIApplication.shared.connectedScenes.compactMap { ($0 as? UIWindowScene)?.keyWindow }.first
    var best: UIScrollView?
    func walk(_ view: UIView) {
      if let scroll = view as? UIScrollView, scroll.window != nil, !scroll.isHidden,
        scroll.contentSize.height > scroll.bounds.height * 2,
        scroll.bounds.height > (best?.bounds.height ?? 0)
      {
        best = scroll
      }
      view.subviews.forEach(walk)
    }
    if let window { walk(window) }
    return best
  }

  @MainActor final class ProbeTarget: NSObject {
    let label: String
    weak var scroll: UIScrollView?
    let tap = CACurrentMediaTime()
    let start: CGFloat
    var last: CGFloat
    var lastTime: CFTimeInterval = 0
    var firstMove: CFTimeInterval?
    var lastMove: CFTimeInterval?
    var still = 0
    var frames = 0
    var dropped = 0
    var longest: CFTimeInterval = 0

    init(label: String, scroll: UIScrollView) {
      self.label = label
      self.scroll = scroll
      start = scroll.contentOffset.y
      last = start
    }

    @MainActor @objc func step(_ link: CADisplayLink) {
      guard let scroll else { return link.invalidate() }
      let now = CACurrentMediaTime()
      let y = scroll.contentOffset.y
      if lastTime > 0, firstMove != nil {
        let frame = now - lastTime
        longest = max(longest, frame)
        if frame > 0.025 { dropped += 1 }
      }
      lastTime = now
      if abs(y - last) > 0.25 {
        if firstMove == nil { firstMove = now }
        lastMove = now
        still = 0
        frames += 1
      } else {
        still += 1
      }
      last = y
      let waited = now - tap
      if (firstMove != nil && still >= 15) || waited > 3 {
        link.invalidate()
        let first = firstMove.map { String(format: "%.0f", ($0 - tap) * 1000) } ?? "none"
        let length = (firstMove != nil && lastMove != nil) ? (lastMove! - firstMove!) * 1000 : 0
        EngineLog.write(String(
            format: "motion %@ firstMove=%@ms length=%.0fms frames=%d dropped=%d longestFrame=%.1fms distance=%.0f",
            label.replacingOccurrences(of: " ", with: "_"), first, length, frames, dropped, longest * 1000, y - start))
      }
    }
  }
}

/// `-autoJumps "prev prev next latest first latest"` (Debug): taps the
/// jump buttons by itself, 2.5 s apart, 4 s after the open, for device
/// measures without a UI test. Each button listens for its step.
extension Notification.Name {
  static let engineJump = Notification.Name("engineJump")
}

@MainActor enum AutoJumps {
  private static var started = false

  static func start() {
    #if DEBUG
      guard !started, let script = UserDefaults.standard.string(forKey: "autoJumps") else { return }
      started = true
      Task { @MainActor in
        try? await Task.sleep(for: .seconds(4))
        for step in script.split(whereSeparator: { $0 == " " || $0 == "_" }) {
          if let wait = Double(step) {
            try? await Task.sleep(for: .seconds(wait))
            continue
          }
          NotificationCenter.default.post(name: .engineJump, object: String(step))
          try? await Task.sleep(for: .seconds(2.5))
        }
        EngineLog.write("autoJumps done")
      }
    #endif
  }

  /// The step of a jump button, from its label.
  static func step(_ label: String) -> String? {
    if label.hasPrefix("Jump to first") { return "first" }
    if label.hasPrefix("Jump to your previous") { return "prev" }
    if label.hasPrefix("Jump to your next") { return "next" }
    if label.hasPrefix("Jump to latest") { return "latest" }
    return nil
  }
}

/// A jump button that `AutoJumps` can tap.
struct AutoJumpTarget: ViewModifier {
  let label: String
  let action: () -> Void

  func body(content: Content) -> some View {
    #if DEBUG
      content.onReceive(NotificationCenter.default.publisher(for: .engineJump)) { note in
        guard let step = note.object as? String, step == AutoJumps.step(label) else { return }
        MotionProbe.mark(label)
        action()
      }
    #else
      content
    #endif
  }
}

