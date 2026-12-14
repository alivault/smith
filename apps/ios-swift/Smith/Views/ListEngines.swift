import SwiftUI
import UIKit

// Prototypes of the conversation list (branch `ios-list`), to compare with
// the current lazy stack. Debug only: `-listEngine current|inverted|
// collection|window`. `-logEngine YES` writes `Documents/engine.log`.

/// The list engine of the conversation.
enum ListEngine: String {
  case current, inverted, collection, window

  static var selected: ListEngine {
    // The collection list is the default; the old list stays behind
    // `-listEngine current` (Debug) until the switch is final.
    #if DEBUG
      UserDefaults.standard.string(forKey: "listEngine").flatMap(ListEngine.init(rawValue:)) ?? .collection
    #else
      .collection
    #endif
  }
}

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

  static func write(_ engine: ListEngine, _ text: String) {
    guard enabled else { return }
    let line = String(format: "%.3f %@ %@\n", Date.now.timeIntervalSince1970, engine.rawValue, text)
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

// MARK: - Inverted

/// The newest row at the scroll view's offset 0: the scroll view and each
/// row are flipped. The end is exact whatever the estimates of the rows
/// above are, and a page of older rows goes in at the far end without
/// moving the rows on screen.
///
/// After Send, room at the newest end (below the reply) holds your message
/// under the bar: the room is the visible height minus the measured heights
/// of the newest rows, and it shrinks as the reply grows. When the reply
/// is taller than the room, the view stays (Auto-Scroll off): the offset
/// grows by the reply's growth, an exact delta of a measured height.
struct InvertedConversationList<Bar: View>: View {
  let store: ConversationStore
  let rows: [ConversationView.Row]
  let autoScroll: Bool
  @ViewBuilder let bar: () -> Bar

  @Environment(\.accessibilityReduceMotion) private var reduceMotion
  @State private var position = ScrollPosition(edge: .top)
  @State private var heights: [String: CGFloat] = [:]
  @State private var frames: [String: CGRect] = [:]
  @State private var pinned: String?
  @State private var offset: CGFloat = 0
  @State private var container: CGFloat = 0
  @State private var insets = EdgeInsets()
  @State private var opened = false
  @State private var lastUserKey: String?
  @State private var sentAt: Date?
  @State private var jumpTarget: String?

  private static var spacing: CGFloat { 18 }
  /// Where a pinned message stops below the top bar (as `anchorGap`).
  private static var gap: CGFloat { 38 }

  /// The visible height between the bars.
  private var visible: CGFloat { max(0, container - insets.top - insets.bottom) }

  /// The room at the newest end that holds the pinned message at its
  /// place: the visible height minus the rows from the pinned one to the
  /// newest, the spacing between them, and the gap below the bar.
  private var room: CGFloat {
    guard let pinned, let index = rows.firstIndex(where: { $0.id == pinned }) else { return 0 }
    let newer = rows[index...]
    var used: CGFloat = 0
    for row in newer {
      guard let height = heights[row.id] else { return visible }
      used += height
    }
    used += CGFloat(newer.count) * Self.spacing
    return max(0, visible - Self.gap - used)
  }

  var body: some View {
    let room = room
    GeometryReader { proxy in
      ScrollView {
        LazyVStack(alignment: .leading, spacing: Self.spacing) {
          Color.clear.frame(height: room)
          ForEach(rows.reversed(), id: \.id) { row in
            ConversationRowView(
              row: row, hideThinking: store.state.hideThinkingBlock, models: store.state.availableModels,
              streaming: store.state.streaming
            )
            .scaleEffect(x: 1, y: -1)
            .id(row.id)
            .onGeometryChange(for: CGRect.self) { proxy in
              proxy.frame(in: .named("inverted"))
            } action: { frame in
              let old = heights[row.id]
              heights[row.id] = frame.height
              frames[row.id] = frame
              grew(row.id, from: old, to: frame.height)
            }
          }
          InvertedHistoryEdge(atStart: store.state.atStart)
            .scaleEffect(x: 1, y: -1)
            .onAppear { Task { await store.loadOlder() } }
        }
        .padding(.horizontal)
        .padding(.vertical, 16)
        .frame(maxWidth: 760)
        .frame(maxWidth: .infinity)
        .coordinateSpace(.named("inverted"))
      }
      // The insets by hand: in the flipped view, the bottom (the composer,
      // the keyboard) is the content's top.
      .contentMargins(.top, insets.bottom, for: .scrollContent)
      .contentMargins(.bottom, insets.top, for: .scrollContent)
      .contentMargins(.top, insets.bottom, for: .scrollIndicators)
      .contentMargins(.bottom, insets.top, for: .scrollIndicators)
      .ignoresSafeArea(.container, edges: .vertical)
      .ignoresSafeArea(.keyboard)
      .scrollPosition($position)
      .scrollDismissesKeyboard(.interactively)
      // The soft edges would be at the wrong ends in the flipped view.
      .scrollEdgeEffectHidden(true, for: .all)
      .scaleEffect(x: 1, y: -1)
      .onScrollGeometryChange(for: CGFloat.self) { geometry in
        geometry.contentOffset.y + geometry.contentInsets.top
      } action: { _, value in
        offset = value
      }
      .accessibilityIdentifier("conversation")
      .onAppear {
        container = proxy.size.height + proxy.safeAreaInsets.top + proxy.safeAreaInsets.bottom
        insets = proxy.safeAreaInsets
      }
      .onChange(of: proxy.safeAreaInsets) { _, value in insets = value }
      .onChange(of: proxy.size) { _, size in
        container = size.height + proxy.safeAreaInsets.top + proxy.safeAreaInsets.bottom
      }
    }
    .safeAreaBar(edge: .bottom, spacing: 0) {
      VStack(spacing: 0) {
        jumpButtons
          .padding(.horizontal, 10)
          .padding(.top, 4)
          .frame(maxWidth: 760)
        bar()
      }
    }
    .onAppear {
      lastUserKey = ConversationView.lastUserRowKey(store.state.shown)
      logOpen()
    }
    .onChange(of: ConversationView.lastUserRowKey(store.state.shown)) { old, new in
      guard let new, new != old, let sent = store.lastSendAt, Date.now.timeIntervalSince(sent) < 5 else { return }
      pin(ConversationView.lastUserRowID(store.state.shown) ?? new)
    }
  }

  // MARK: Send

  /// A message you sent goes under the bar: the room makes its place; the
  /// view goes to the newest end (offset 0) in one spring.
  private func pin(_ id: String) {
    pinned = id
    sentAt = .now
    withAnimation(reduceMotion ? nil : ConversationView.glide) { position.scrollTo(edge: .top) }
    logSend(id)
  }

  /// The pinned message stays when the reply grows past the room
  /// (Auto-Scroll off): the offset grows by the growth.
  private func grew(_ id: String, from old: CGFloat?, to new: CGFloat) {
    guard let old, abs(new - old) > 0.5, !autoScroll, let pinned, room <= 0, offset > -1 else { return }
    guard let pinnedIndex = rows.firstIndex(where: { $0.id == pinned }),
      let index = rows.firstIndex(where: { $0.id == id }), index > pinnedIndex
    else { return }
    // The rows newer than the pinned one grew: keep the pinned one still.
    position.scrollTo(y: offset + (new - old))
  }

  // MARK: Jumps

  private var jumpRowIDs: [String] {
    ConversationView.jumpStops(rows)
  }

  @ViewBuilder private var jumpButtons: some View {
    HStack(spacing: 8) {
      engineJumpButton(.jumpFirst, label: "Jump to first message") { jumpFirst() }
      engineJumpButton(.jumpPrevious, label: "Jump to your previous message") { jump(previous: true) }
      Spacer(minLength: 0)
      engineJumpButton(.jumpNext, label: "Jump to your next message") { jump(previous: false) }
      engineJumpButton(.jumpEnd, label: "Jump to latest message") {
        pinned = nil
        withAnimation(reduceMotion ? nil : ConversationView.glide) { position.scrollTo(edge: .top) }
      }
    }
  }

  /// The place of a row's top under the bar, in the flipped scroll view's
  /// offset: the row's bottom edge in content coordinates.
  private func place(_ frame: CGRect) -> CGFloat {
    max(0, frame.maxY + 16 - visible + Self.gap)
  }

  private func jump(previous: Bool) {
    let ids = jumpRowIDs
    // The current stop: the row nearest the line under the bar.
    let line = offset + visible - Self.gap
    let current = jumpTarget ?? ids.min { a, b in
      abs((frames[a]?.maxY ?? .infinity) - line) < abs((frames[b]?.maxY ?? .infinity) - line)
    }
    guard let current, let index = ids.firstIndex(of: current) else { return }
    let next = previous ? index - 1 : index + 1
    guard ids.indices.contains(next) else { return }
    let id = ids[next]
    jumpTarget = id
    pinned = nil
    if let frame = frames[id] {
      withAnimation(reduceMotion ? nil : ConversationView.glide) { position.scrollTo(y: place(frame)) }
      Task {
        try? await Task.sleep(for: .milliseconds(450))
        if let frame = frames[id], abs(place(frame) - offset) > 1 { position.scrollTo(y: place(frame)) }
        jumpTarget = nil
      }
    } else {
      position.scrollTo(id: id, anchor: .bottom)
      Task {
        try? await Task.sleep(for: .milliseconds(80))
        if let frame = frames[id] {
          withAnimation(reduceMotion ? nil : ConversationView.glide) { position.scrollTo(y: place(frame)) }
        }
        try? await Task.sleep(for: .milliseconds(450))
        jumpTarget = nil
      }
    }
  }

  private func jumpFirst() {
    pinned = nil
    withAnimation(reduceMotion ? nil : ConversationView.glide) { position.scrollTo(edge: .bottom) }
  }

  // MARK: Log

  private func logOpen() {
    guard EngineLog.enabled else { return }
    let start = Date.now
    Task {
      for time in EngineLog.checkTimes {
        let wait = time - Date.now.timeIntervalSince(start)
        if wait > 0 { try? await Task.sleep(for: .seconds(wait)) }
        let (any, last) = visibility(lastID: rows.last?.id)
        EngineLog.write(
          .inverted,
          String(
            format: "open t=%.1f blank=%@ lastVisible=%@ offset=%.1f rows=%d", time, any ? "no" : "yes",
            last ? "yes" : "no", offset, rows.count))
      }
    }
  }

  private func logSend(_ id: String) {
    guard EngineLog.enabled else { return }
    let start = Date.now
    Task {
      for time in EngineLog.checkTimes {
        let wait = time - Date.now.timeIntervalSince(start)
        if wait > 0 { try? await Task.sleep(for: .seconds(wait)) }
        let (any, shows) = visibility(lastID: id)
        // The message's top below the bar: its distance from its place.
        let error = frames[id].map { place($0) - offset }
        EngineLog.write(
          .inverted,
          String(
            format: "send t=%.1f blank=%@ messageVisible=%@ error=%@", time, any ? "no" : "yes", shows ? "yes" : "no",
            error.map { String(format: "%.1f", $0) } ?? "nil"))
      }
    }
  }

  /// Whether any row and the given row are on screen (in the flipped
  /// content: the visible span is offset ... offset + visible).
  private func visibility(lastID: String?) -> (Bool, Bool) {
    let low = offset
    let high = offset + visible
    let any = frames.values.contains { $0.maxY > low && $0.minY < high }
    let last = lastID.flatMap { frames[$0] }.map { $0.maxY > low && $0.minY < high } ?? false
    return (any, last)
  }
}

/// The spinner or the start line at the far end of the inverted list.
private struct InvertedHistoryEdge: View {
  let atStart: Bool

  var body: some View {
    Group {
      if atStart {
        Color.clear.frame(height: 1)
      } else {
        ProgressView().frame(maxWidth: .infinity).padding(.vertical, 12)
      }
    }
  }
}

/// A round jump button, as the current list's.
@MainActor func engineJumpButton(_ symbol: Icon, label: String, action: @escaping () -> Void) -> some View {
  Button {
    MotionProbe.mark(label)
    action()
  } label: {
    Image(icon: symbol)
      .font(.subheadline.weight(.medium))
      .foregroundStyle(.primary)
      .frame(width: ConversationView.downButtonSize, height: ConversationView.downButtonSize)
      .glassEffect(.regular.interactive(), in: .circle)
      .frame(width: 44, height: 44)
      .contentShape(.circle)
  }
  .buttonStyle(.plain)
  .accessibilityLabel(label)
  .modifier(AutoJumpTarget(label: label, action: action))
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
    EngineLog.write(
      .collection,
      String(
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
        EngineLog.write(
          ListEngine.selected,
          String(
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
        EngineLog.write(ListEngine.selected, "autoJumps done")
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

// MARK: - Window

/// A plain `VStack` (not lazy) over the newest rows: every row in it is
/// laid out, so its heights are exact. Older rows come in pages, as the
/// window grows at the top; the row on screen stays by its ID.
struct WindowConversationList<Bar: View>: View {
  let store: ConversationStore
  let rows: [ConversationView.Row]
  let autoScroll: Bool
  @ViewBuilder let bar: () -> Bar

  @Environment(\.accessibilityReduceMotion) private var reduceMotion
  @State private var size = 40
  @State private var position = ScrollPosition(edge: .bottom)
  @State private var frames: [String: CGRect] = [:]
  @State private var pinned: String?
  @State private var visible: CGFloat = 0
  @State private var offset: CGFloat = 0
  @State private var created = Date.now
  @State private var jumpTarget: String?

  private var shown: ArraySlice<ConversationView.Row> { rows.suffix(size) }

  private var room: CGFloat {
    guard let pinned, let frame = frames[pinned], let last = rows.last.flatMap({ frames[$0.id] }) else { return 0 }
    return max(0, visible - 38 - (last.maxY - frame.minY) - 18)
  }

  var body: some View {
    ScrollView {
      VStack(alignment: .leading, spacing: 18) {
        if shown.count < rows.count || store.state.olderToLoad > 0 {
          ProgressView().frame(maxWidth: .infinity).padding(.vertical, 12)
            .onAppear { grow() }
        }
        ForEach(shown, id: \.id) { row in
          ConversationRowView(
            row: row, hideThinking: store.state.hideThinkingBlock, models: store.state.availableModels,
            streaming: store.state.streaming
          )
          .id(row.id)
          .onGeometryChange(for: CGRect.self) { proxy in
            proxy.frame(in: .named("window"))
          } action: { frame in
            frames[row.id] = frame
          }
        }
        Color.clear.frame(height: room)
      }
      .scrollTargetLayout()
      .padding(.horizontal)
      .padding(.vertical, 16)
      .frame(maxWidth: 760)
      .frame(maxWidth: .infinity)
      .coordinateSpace(.named("window"))
    }
    .scrollPosition($position, anchor: .top)
    .defaultScrollAnchor(.bottom, for: .initialOffset)
    .scrollDismissesKeyboard(.interactively)
    .onScrollGeometryChange(for: CGFloat.self) { $0.containerSize.height } action: { _, value in visible = value }
    .onScrollGeometryChange(for: CGFloat.self) { geometry in
      geometry.contentOffset.y + geometry.contentInsets.top
    } action: { _, value in
      offset = value
    }
    .accessibilityIdentifier("conversation")
    .safeAreaBar(edge: .bottom, spacing: 0) {
      VStack(spacing: 0) {
        HStack(spacing: 8) {
          engineJumpButton(.jumpFirst, label: "Jump to first message") {
            withAnimation(reduceMotion ? nil : ConversationView.glide) { position.scrollTo(edge: .top) }
          }
          engineJumpButton(.jumpPrevious, label: "Jump to your previous message") { jump(previous: true) }
          Spacer(minLength: 0)
          engineJumpButton(.jumpNext, label: "Jump to your next message") { jump(previous: false) }
          engineJumpButton(.jumpEnd, label: "Jump to latest message") {
            pinned = nil
            withAnimation(reduceMotion ? nil : ConversationView.glide) { position.scrollTo(edge: .bottom) }
          }
        }
        .padding(.horizontal, 10)
        .padding(.top, 4)
        .frame(maxWidth: 760)
        bar()
      }
    }
    .onAppear { logOpen() }
    .onChange(of: ConversationView.lastUserRowKey(store.state.shown)) { old, new in
      guard let new, new != old, let sent = store.lastSendAt, Date.now.timeIntervalSince(sent) < 5 else { return }
      let id = ConversationView.lastUserRowID(store.state.shown) ?? new
      pinned = id
      Task {
        // One layout pass for the room.
        try? await Task.sleep(for: .milliseconds(16))
        if let frame = frames[id] {
          withAnimation(reduceMotion ? nil : ConversationView.glide) { position.scrollTo(y: frame.minY - 38) }
        }
        logSend(id)
      }
    }
  }

  private func grow() {
    guard size < rows.count || store.state.olderToLoad > 0 else { return }
    if size < rows.count {
      size += 20
    } else {
      Task { await store.loadOlder(); size += 20 }
    }
  }

  private func jump(previous: Bool) {
    let ids = ConversationView.jumpStops(Array(shown))
    let line = offset + 38
    let current = jumpTarget ?? ids.min { abs((frames[$0]?.minY ?? .infinity) - line) < abs((frames[$1]?.minY ?? .infinity) - line) }
    guard let current, let index = ids.firstIndex(of: current) else { return }
    var next = previous ? index - 1 : index + 1
    if jumpTarget == nil, let frame = frames[current] {
      if previous && frame.minY < line - 6 { next = index }
      if !previous && frame.minY > line + 6 { next = index }
    }
    guard ids.indices.contains(next), let frame = frames[ids[next]] else { return }
    jumpTarget = ids[next]
    pinned = nil
    withAnimation(reduceMotion ? nil : ConversationView.glide) { position.scrollTo(y: frame.minY - 38) }
    let id = ids[next]
    Task {
      try? await Task.sleep(for: .milliseconds(450))
      if jumpTarget == id { jumpTarget = nil }
      if let frame = frames[id] {
        EngineLog.write(.window, String(format: "jump end error=%.1f", frame.minY - 38 - offset))
      }
    }
  }

  private func logOpen() {
    guard EngineLog.enabled else { return }
    let start = Date.now
    let created = created
    Task {
      for time in EngineLog.checkTimes {
        let wait = time - Date.now.timeIntervalSince(start)
        if wait > 0 { try? await Task.sleep(for: .seconds(wait)) }
        let low = offset
        let high = offset + visible
        let any = frames.values.contains { $0.maxY > low && $0.minY < high }
        let last = rows.last.flatMap { frames[$0.id] }.map { $0.maxY > low && $0.minY < high } ?? false
        EngineLog.write(
          .window,
          String(
            format: "open t=%.1f blank=%@ lastVisible=%@ offset=%.1f rows=%d window=%d sinceCreateMs=%.0f", time,
            any ? "no" : "yes", last ? "yes" : "no", offset, rows.count, min(size, rows.count),
            start.timeIntervalSince(created) * 1000))
      }
    }
  }

  private func logSend(_ id: String) {
    guard EngineLog.enabled else { return }
    let start = Date.now
    Task {
      for time in EngineLog.checkTimes {
        let wait = time - Date.now.timeIntervalSince(start)
        if wait > 0 { try? await Task.sleep(for: .seconds(wait)) }
        let low = offset
        let high = offset + visible
        let any = frames.values.contains { $0.maxY > low && $0.minY < high }
        let shows = frames[id].map { $0.maxY > low && $0.minY < high } ?? false
        let error = frames[id].map { $0.minY - 38 - offset }
        EngineLog.write(
          .window,
          String(
            format: "send t=%.1f blank=%@ messageVisible=%@ error=%@", time, any ? "no" : "yes", shows ? "yes" : "no",
            error.map { String(format: "%.1f", $0) } ?? "nil"))
      }
    }
  }
}
