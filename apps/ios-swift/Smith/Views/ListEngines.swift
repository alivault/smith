import SwiftUI
import UIKit

// Prototypes of the conversation list (branch `ios-list`), to compare with
// the current lazy stack. Debug only: `-listEngine current|inverted|
// collection|window`. `-logEngine YES` writes `Documents/engine.log`.

/// The list engine of the conversation.
enum ListEngine: String {
  case current, inverted, collection, window

  static var selected: ListEngine {
    #if DEBUG
      UserDefaults.standard.string(forKey: "listEngine").flatMap(ListEngine.init(rawValue:)) ?? .current
    #else
      .current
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

// MARK: - Collection

/// A `UICollectionView` with SwiftUI rows (`UIHostingConfiguration`) and
/// its own layout. Each row's height is measured once for the width (a
/// sizing hosting controller) and kept by its ID and content: the layout's
/// frames are exact, not estimates. So the end at open, the pinned place
/// after Send, and the target of a jump are known before the scroll, and
/// a page of older rows goes in with the offset moved by its exact height.
struct CollectionConversationList<Bar: View>: View {
  let store: ConversationStore
  let rows: [ConversationView.Row]
  let autoScroll: Bool
  @ViewBuilder let bar: () -> Bar

  @Environment(\.accessibilityReduceMotion) private var reduceMotion
  @State private var controller = ChatListController()

  var body: some View {
    GeometryReader { proxy in
      ChatListRepresentable(
        controller: controller, store: store, rows: rows, insets: proxy.safeAreaInsets,
        state: store.state, reduceMotion: reduceMotion, autoScroll: autoScroll
      )
      .ignoresSafeArea()
      .accessibilityIdentifier("conversation")
    }
    .safeAreaBar(edge: .bottom, spacing: 0) {
      VStack(spacing: 0) {
        HStack(spacing: 8) {
          engineJumpButton(.jumpFirst, label: "Jump to first message") { controller.jumpFirst() }
          engineJumpButton(.jumpPrevious, label: "Jump to your previous message") { controller.jump(previous: true) }
          Spacer(minLength: 0)
          engineJumpButton(.jumpNext, label: "Jump to your next message") { controller.jump(previous: false) }
          engineJumpButton(.jumpEnd, label: "Jump to latest message") { controller.jumpLatest() }
        }
        .padding(.horizontal, 10)
        .padding(.top, 4)
        .frame(maxWidth: 760)
        bar()
      }
    }
    .onChange(of: ConversationView.lastUserRowKey(store.state.shown)) { old, new in
      guard let new, new != old, let sent = store.lastSendAt, Date.now.timeIntervalSince(sent) < 5 else { return }
      controller.pin(ConversationView.lastUserRowID(store.state.shown) ?? new)
    }
  }
}

private struct ChatListRepresentable: UIViewRepresentable {
  let controller: ChatListController
  let store: ConversationStore
  let rows: [ConversationView.Row]
  let insets: EdgeInsets
  let state: ConversationState
  let reduceMotion: Bool
  let autoScroll: Bool

  func makeUIView(context: Context) -> UICollectionView {
    controller.make(store: store)
  }

  func updateUIView(_ view: UICollectionView, context: Context) {
    controller.reduceMotion = reduceMotion
    controller.autoScroll = autoScroll
    controller.update(rows: rows, state: state, insets: insets)
  }
}

/// The list's rows, heights, and offset: one owner.
@MainActor final class ChatListController: NSObject, UICollectionViewDataSource, UICollectionViewDelegate {
  private(set) var view: UICollectionView!
  private let layout = ChatListLayout()
  private weak var store: ConversationStore?
  private var rows: [ConversationView.Row] = []
  /// Each row's version (`Row.version`), with the rows.
  private var versions: [Int] = []
  private var state = ConversationState()
  private let heights = HeightCache.shared
  private var fillTask: Task<Void, Never>?
  private var relayoutQueued = false
  var reduceMotion = false
  var autoScroll = false

  /// What holds the view in place when heights or rows change.
  enum Hold: Equatable {
    /// At the end: the end stays (open, Scroll to Bottom).
    case end
    /// A sent message under the bar, with room below.
    case pinned(String)
    /// Reading: the first row on screen stays.
    case row(String, CGFloat)
  }
  private var hold: Hold = .end
  private var opened = false
  private var jumpTarget: String?
  private var loadingOlder = false

  static let spacing: CGFloat = 18
  static let gap: CGFloat = 38

  func make(store: ConversationStore) -> UICollectionView {
    self.store = store
    let view = UICollectionView(frame: .zero, collectionViewLayout: layout)
    view.dataSource = self
    view.delegate = self
    view.backgroundColor = .clear
    view.contentInsetAdjustmentBehavior = .never
    view.keyboardDismissMode = .interactive
    view.alwaysBounceVertical = true
    view.selfSizingInvalidation = .disabled
    view.register(UICollectionViewCell.self, forCellWithReuseIdentifier: "row")
    layout.controller = self
    self.view = view
    return view
  }

  // MARK: Rows and heights

  private var width: CGFloat { min(view.bounds.width, 760) - 32 }

  private var sizeKey: String { view.traitCollection.preferredContentSizeCategory.rawValue }

  /// The height of a row: measured, or an estimate until it is.
  func height(_ index: Int) -> CGFloat {
    heights.height(rows[index], version: versions[index], width: width, size: sizeKey)
  }

  /// Measure the rows of `range` that have no exact height. True when one
  /// was measured.
  @discardableResult
  private func measure(_ range: Range<Int>) -> Bool {
    var changed = false
    for index in range.clamped(to: rows.indices)
    where heights.exactHeight(rows[index], version: versions[index], width: width, size: sizeKey) == nil {
      _ = heights.measure(rows[index], version: versions[index], width: width, size: sizeKey, state: state, store: store)
      changed = true
    }
    return changed
  }

  /// The rows from the end that fill `screens` screens, measured.
  private func measureEnd(screens: CGFloat) {
    var used: CGFloat = 0
    var index = rows.count - 1
    while index >= 0 && used < view.bounds.height * screens {
      measure(index..<index + 1)
      used += height(index) + Self.spacing
      index -= 1
    }
  }

  /// The rows on screen and one screen around, measured.
  private func measureAround() -> Bool {
    let low = view.contentOffset.y - view.bounds.height
    let high = view.contentOffset.y + 2 * view.bounds.height
    guard let first = layout.firstIndex(below: low) else { return false }
    var last = first
    while last < rows.count && layout.frame(at: last).minY < high { last += 1 }
    return measure(first..<last)
  }

  /// The other rows, a few in each frame, after the open: then the bar's
  /// size, a jump's distance, and Scroll to Top are exact too.
  private func fill() {
    fillTask?.cancel()
    fillTask = Task { @MainActor [weak self] in
      while let self, !Task.isCancelled {
        let missing = self.rows.indices.reversed().filter {
          self.heights.exactHeight(self.rows[$0], version: self.versions[$0], width: self.width, size: self.sizeKey) == nil
        }
        guard !missing.isEmpty else { return }
        let start = Date.now
        for index in missing {
          self.measure(index..<index + 1)
          if Date.now.timeIntervalSince(start) > 0.004 { break }
        }
        self.relayout()
        try? await Task.sleep(for: .milliseconds(16))
      }
    }
  }

  /// A cell's real height changed (a late image, a group opened).
  fileprivate func reported(_ id: String, version: Int, height: CGFloat) {
    guard heights.report(id, version: version, width: width, size: sizeKey, height: height), !relayoutQueued else {
      return
    }
    relayoutQueued = true
    DispatchQueue.main.async { [weak self] in
      self?.relayoutQueued = false
      self?.relayout()
    }
  }

  /// Lay out again with new heights, and keep the view: a glide goes on to
  /// its target; the end or a pinned message stays; else the first row on
  /// screen stays where it is (also during a drag).
  private var inRelayout = false

  private func relayout() {
    guard !inRelayout else { return }
    inRelayout = true
    defer { inRelayout = false }
    let anchor = glideLink == nil ? firstVisibleRow() : nil
    layout.invalidateLayout()
    view.layoutIfNeeded()
    guard glideLink == nil else { return }
    switch hold {
    case .end, .pinned:
      if let target = holdTarget() { setOffset(target) }
      if case .end = hold, abs(view.contentOffset.y - maxOffset) > 1 {
        EngineLog.write(.collection, String(format: "relayout missed end offset=%.1f max=%.1f", view.contentOffset.y, maxOffset))
      }
    case .row:
      if case .row(let id, let top) = anchor, let frame = layout.frame(of: id) {
        hold = .row(id, top)
        setOffset(min(max(frame.minY - top, -view.contentInset.top), maxOffset))
      }
    }
  }

  var rowCount: Int { rows.count }

  func update(rows newRows: [ConversationView.Row], state newState: ConversationState, insets: EdgeInsets) {
    guard view != nil else { return }
    let oldInsets = view.contentInset
    let top = insets.top
    let bottom = insets.bottom
    let insetsChanged = abs(oldInsets.top - top) > 0.5 || abs(oldInsets.bottom - bottom) > 0.5
    let oldRows = rows
    let oldIDs = oldRows.map(\.id)
    let newIDs = newRows.map(\.id)
    // The hold before the change: the first row on screen and its place.
    if case .row = hold, glideLink == nil, let first = firstVisibleRow() { hold = first }
    rows = newRows
    versions = newRows.map(\.version)
    state = newState
    guard view.bounds.width > 0 else { return }
    if insetsChanged {
      view.contentInset = UIEdgeInsets(top: top, left: 0, bottom: bottom, right: 0)
      view.verticalScrollIndicatorInsets = view.contentInset
    }
    if oldIDs == newIDs {
      // The same rows: a changed row (the streaming reply) gets its new
      // height; the visible cells show the new content.
      let changed = view.indexPathsForVisibleItems.filter { newRows[$0.item].version != oldRows[$0.item].version }
      layout.invalidateLayout()
      if !changed.isEmpty { view.reconfigureItems(at: changed) }
    } else {
      view.reloadData()
      layout.invalidateLayout()
    }
    if !opened, !rows.isEmpty {
      // The open: only the last screens are measured now; the rest come
      // in the background (`fill`).
      heights.resetStats()
      measureEnd(screens: 2.5)
      layout.invalidateLayout()
      view.layoutIfNeeded()
      opened = true
      hold = .end
      apply(animated: false)
      logOpen()
      fill()
      return
    }
    view.layoutIfNeeded()
    if measureAround() { fill() }
    relayout()
  }

  /// Put the view where its hold says (exact frames, so no correction
  /// follows).
  private func apply(animated: Bool) {
    layout.invalidateLayout()
    view.layoutIfNeeded()
    if animated && !reduceMotion {
      glide()
    } else if glideLink == nil, let target = holdTarget() {
      setOffset(target)
    }
  }

  /// The offset that the hold asks for, within the content.
  private func holdTarget() -> CGFloat? {
    let target: CGFloat
    switch hold {
    case .end:
      target = maxOffset
    case .pinned(let id):
      guard let frame = layout.frame(of: id) else { return nil }
      target = frame.minY - view.contentInset.top - Self.gap
    case .row(let id, let top):
      guard let frame = layout.frame(of: id) else { return nil }
      target = frame.minY - top
    }
    return min(max(target, -view.contentInset.top), maxOffset)
  }

  private var settingOffset = false

  private func setOffset(_ y: CGFloat) {
    guard abs(y - view.contentOffset.y) > 0.25 else { return }
    settingOffset = true
    view.contentOffset.y = y
    settingOffset = false
    view.layoutIfNeeded()
  }

  /// The offset for UIKit's layout: the hold's, unless you or a glide move
  /// the view.
  func layoutTarget(_ proposed: CGPoint) -> CGPoint {
    guard glideLink == nil, !view.isTracking, !view.isDecelerating else { return proposed }
    switch hold {
    case .end, .pinned: return holdTarget().map { CGPoint(x: proposed.x, y: $0) } ?? proposed
    case .row: return proposed
    }
  }

  // MARK: Glide

  /// One animated scroll, owned here: a display link steps a critically
  /// damped spring (0.38 s response, no bounce) toward the hold's target,
  /// read again on each frame. A row that changes height on the way moves
  /// the target, not the end: the glide ends exactly on it.
  private var glideLink: CADisplayLink?
  private var glideStart: CFTimeInterval = 0
  private var glideFrom: CGFloat = 0
  /// For the log: the tap, and the first frame that moved.
  private var glideTap: CFTimeInterval = 0
  private var glideMoved = false
  private(set) var glideLog: [String] = []

  private func glide() {
    glideLink?.invalidate()
    glideFrom = view.contentOffset.y
    glideTap = CACurrentMediaTime()
    glideStart = glideTap
    glideMoved = false
    let link = CADisplayLink(target: GlideTarget(self), selector: #selector(GlideTarget.step))
    link.preferredFrameRateRange = CAFrameRateRange(minimum: 60, maximum: 120, preferred: 120)
    link.add(to: .main, forMode: .common)
    glideLink = link
  }

  fileprivate func step(_ link: CADisplayLink) {
    guard let target = holdTarget() else { return stopGlide() }
    if !glideMoved {
      // The spring starts at the first frame: the time of the tap's work
      // is not part of the motion.
      glideStart = link.timestamp
      glideMoved = true
      EngineLog.write(.collection, String(format: "glide firstFrame=%.1fms", (CACurrentMediaTime() - glideTap) * 1000))
    }
    let t = link.targetTimestamp - glideStart
    let omega = 2 * Double.pi / 0.38
    let k = (1 + omega * t) * exp(-omega * t)
    let y = target + (glideFrom - target) * k
    if k < 0.001 || abs(y - target) < 0.2 {
      view.contentOffset.y = target
      stopGlide()
    } else {
      view.contentOffset.y = y
    }
  }

  private func stopGlide() {
    glideLink?.invalidate()
    glideLink = nil
  }

  private var maxOffset: CGFloat {
    max(-view.contentInset.top, layout.collectionViewContentSize.height + view.contentInset.bottom - view.bounds.height)
  }

  private func firstVisibleRow() -> Hold? {
    let top = view.contentOffset.y + view.contentInset.top
    guard let index = layout.firstIndex(below: top) else { return nil }
    let id = rows[index].id
    guard let frame = layout.frame(of: id) else { return nil }
    return .row(id, frame.minY - view.contentOffset.y)
  }

  /// The room below the end that holds a pinned message under the bar.
  var room: CGFloat {
    guard let id = roomFor, let index = rows.firstIndex(where: { $0.id == id }) else { return 0 }
    var used: CGFloat = 0
    for i in index..<rows.count { used += height(i) + Self.spacing }
    let visible = view.bounds.height - view.contentInset.top - view.contentInset.bottom
    return max(0, visible - Self.gap - used)
  }

  /// The sent message that the room below the end is for. It stays after
  /// Previous and Next (so a jump back to it can reach the line), until
  /// Latest; it shrinks by itself as the reply fills it.
  private var roomFor: String?

  // MARK: Send and jumps

  func pin(_ id: String) {
    hold = .pinned(id)
    roomFor = id
    layout.invalidateLayout()
    view.layoutIfNeeded()
    apply(animated: true)
    logSend(id)
  }

  func jumpLatest() {
    jumpTarget = nil
    roomFor = nil
    hold = .end
    apply(animated: true)
  }

  func jumpFirst() {
    jumpTarget = nil
    if measure(rows.indices) { relayout() }
    hold = .row(rows.first?.id ?? "", view.contentInset.top + 16)
    apply(animated: true)
  }

  /// To the previous or next message of yours: its frame is exact, so one
  /// spring to it.
  func jump(previous: Bool) {
    let ids = ConversationView.jumpStops(rows)
    // A jump's distance is exact: the rows on the way are measured first
    // (all rows, at most; usually `fill` has done it).
    if measure(rows.indices) { relayout() }
    // The line under the bar: where a jump puts a message. During a jump,
    // from its target (a second tap goes on from there).
    let place = { (id: String) -> CGFloat? in
      self.layout.frame(of: id).map { $0.minY - self.view.contentInset.top - Self.gap }
    }
    let from = jumpTarget.flatMap(place) ?? view.contentOffset.y
    let reachable = { (y: CGFloat) in min(max(y, -self.view.contentInset.top), self.maxOffset) }
    // As on the web: Previous is the last message above the line, Next the
    // first below it, each one that the view can still move to (a message
    // near the end cannot come up to the line).
    let current = reachable(from)
    let candidates = previous ? Array(ids.reversed()) : ids
    guard
      let id = candidates.first(where: { id in
        guard let y = place(id) else { return false }
        let target = reachable(y)
        return previous ? y < from - 6 && target < current - 1 : y > from + 6 && target > current + 1
      })
    else { return }
    let fromID = jumpTarget ?? "-"
    jumpTarget = id
    hold = .row(id, view.contentInset.top + Self.gap)
    let start = Date.now
    apply(animated: true)
    EngineLog.write(
      .collection,
      String(
        format: "jump start applied=%.1fms from=%@ to=%@ target=%.1f offset=%.1f max=%.1f", Date.now.timeIntervalSince(start) * 1000,
        fromID, id, (layout.frame(of: id)?.minY ?? -1) - view.contentInset.top - Self.gap, view.contentOffset.y, maxOffset))
    Task { @MainActor in
      try? await Task.sleep(for: .milliseconds(700))
      if jumpTarget == id { jumpTarget = nil }
      if let y = place(id) {
        let error = reachable(y) - view.contentOffset.y
        EngineLog.write(
          .collection,
          String(format: "jump end error=%.1f offset=%.1f max=%.1f hold=%@", error, view.contentOffset.y, maxOffset, "\(hold)"))
      }
    }
  }

  // MARK: Scrolling

  /// A drag of yours since the last settle: only that changes the hold
  /// (UIKit's own bounce after a content change ends a deceleration too).
  private var dragged = false

  func scrollViewWillBeginDragging(_ scrollView: UIScrollView) {
    dragged = true
    stopGlide()
    jumpTarget = nil
    if let first = firstVisibleRow() { hold = first }
  }

  func scrollViewDidEndDecelerating(_ scrollView: UIScrollView) { settleHold() }
  func scrollViewDidEndDragging(_ scrollView: UIScrollView, willDecelerate: Bool) {
    if !willDecelerate { settleHold() }
  }

  private func settleHold() {
    guard dragged else { return }
    dragged = false
    if view.contentOffset.y >= maxOffset - 2 {
      hold = .end
    } else if let first = firstVisibleRow() {
      hold = first
    }
  }

  private var lastSeenOffset: CGFloat = 0

  func scrollViewDidScroll(_ scrollView: UIScrollView) {
    #if DEBUG
      let y = scrollView.contentOffset.y
      if abs(y - lastSeenOffset) > 50, !inRelayout, glideLink == nil, !scrollView.isTracking, !scrollView.isDecelerating,
        !settingOffset
      {
        EngineLog.write(
          .collection,
          String(
            format: "external offset %.1f -> %.1f max=%.1f hold=%@ size=%.0f", lastSeenOffset, y, maxOffset, "\(hold)",
            scrollView.contentSize.height))
      }
      lastSeenOffset = y
    #endif
    // Only for your scrolls: an offset that the controller sets comes with
    // its own relayout (and this would run inside it).
    if opened, !inRelayout, scrollView.isTracking || scrollView.isDecelerating, measureAround() { relayout() }
    // Near the start: the next page of older rows.
    if scrollView.contentOffset.y + view.contentInset.top < view.bounds.height, !loadingOlder,
      (store?.state.olderToLoad ?? 0) > 0, opened
    {
      loadingOlder = true
      if let first = firstVisibleRow() { hold = first }
      Task { @MainActor in
        await store?.loadOlder()
        loadingOlder = false
      }
    }
  }

  // MARK: Data source

  func collectionView(_ collectionView: UICollectionView, numberOfItemsInSection section: Int) -> Int {
    rows.count
  }

  func collectionView(_ collectionView: UICollectionView, cellForItemAt indexPath: IndexPath) -> UICollectionViewCell {
    let cell = collectionView.dequeueReusableCell(withReuseIdentifier: "row", for: indexPath)
    let row = rows[indexPath.item]
    let state = state
    let store = store
    let version = row.version
    cell.contentConfiguration = UIHostingConfiguration {
      ChatRowContent(row: row, state: state, store: store) { [weak self] height in
        self?.reported(row.id, version: version, height: height)
      }
    }
    .margins(.all, 0)
    return cell
  }

  // MARK: Log

  private func visibility(of id: String?) -> (any: Bool, shows: Bool) {
    let low = view.contentOffset.y + view.contentInset.top
    let high = view.contentOffset.y + view.bounds.height - view.contentInset.bottom
    let any = !view.indexPathsForVisibleItems.isEmpty
      && view.indexPathsForVisibleItems.contains { layout.frame(at: $0.item).maxY > low && layout.frame(at: $0.item).minY < high }
    let shows = id.flatMap { layout.frame(of: $0) }.map { $0.maxY > low && $0.minY < high } ?? false
    return (any, shows)
  }

  private func logOpen() {
    guard EngineLog.enabled else { return }
    let start = Date.now
    Task { @MainActor in
      for time in EngineLog.checkTimes {
        let wait = time - Date.now.timeIntervalSince(start)
        if wait > 0 { try? await Task.sleep(for: .seconds(wait)) }
        let v = visibility(of: rows.last?.id)
        EngineLog.write(
          .collection,
          String(
            format: "open t=%.1f blank=%@ lastVisible=%@ offset=%.1f max=%.1f rows=%d measureMs=%.0f longestMs=%.0f measured=%d",
            time, v.any ? "no" : "yes", v.shows ? "yes" : "no", view.contentOffset.y, maxOffset, rows.count,
            heights.measureTime * 1000, heights.longest * 1000, heights.count))
      }
    }
  }

  private func logSend(_ id: String) {
    guard EngineLog.enabled else { return }
    let start = Date.now
    Task { @MainActor in
      for time in EngineLog.checkTimes {
        let wait = time - Date.now.timeIntervalSince(start)
        if wait > 0 { try? await Task.sleep(for: .seconds(wait)) }
        let v = visibility(of: id)
        let error = layout.frame(of: id).map { $0.minY - (view.contentOffset.y + view.contentInset.top + Self.gap) }
        EngineLog.write(
          .collection,
          String(
            format: "send t=%.1f blank=%@ messageVisible=%@ error=%@", time, v.any ? "no" : "yes",
            v.shows ? "yes" : "no", error.map { String(format: "%.1f", $0) } ?? "nil"))
      }
    }
  }
}

/// A row in a cell, with what the row views read from the environment.
private struct ChatRowContent: View {
  let row: ConversationView.Row
  let state: ConversationState
  let store: ConversationStore?
  /// In a cell: its own height, when it changes.
  var report: ((CGFloat) -> Void)?

  var body: some View {
    if let report {
      sized
        .fixedSize(horizontal: false, vertical: true)
        .onGeometryChange(for: CGFloat.self) { $0.size.height } action: { report($0) }
        .frame(maxHeight: .infinity, alignment: .top)
    } else {
      sized
    }
  }

  @ViewBuilder private var sized: some View {
    let content = ConversationRowView(
      row: row, hideThinking: state.hideThinkingBlock, models: state.availableModels, streaming: state.streaming
    )
    .padding(.horizontal, 16)
    .frame(maxWidth: 760, alignment: .leading)
    .frame(maxWidth: .infinity)
    if let store {
      content.environment(store)
    } else {
      content
    }
  }
}

/// Row heights by row ID, width, text size, and content version: shared
/// by every list, so an agent opened again (or another width) measures
/// only what changed. A row not measured yet has an estimate from its text;
/// the rows near the view are always measured.
@MainActor final class HeightCache {
  static let shared = HeightCache()

  private struct Entry {
    var version: Int
    var height: CGFloat
  }
  private var exact: [String: Entry] = [:]
  private var estimates: [String: Entry] = [:]
  private var sizer: UIHostingController<AnyView>?
  /// For the log: the time spent measuring, the longest measurement, and
  /// the number of measurements.
  private(set) var measureTime: Double = 0
  private(set) var longest: Double = 0
  private(set) var count = 0

  func resetStats() {
    measureTime = 0
    longest = 0
    count = 0
  }

  private static func key(_ id: String, width: CGFloat, size: String) -> String {
    "\(id)|\(Int(width.rounded()))|\(size)"
  }

  func exactHeight(_ row: ConversationView.Row, version: Int, width: CGFloat, size: String) -> CGFloat? {
    guard let entry = exact[Self.key(row.id, width: width, size: size)], entry.version == version else { return nil }
    return entry.height
  }

  func height(_ row: ConversationView.Row, version: Int, width: CGFloat, size: String) -> CGFloat {
    if let height = exactHeight(row, version: version, width: width, size: size) { return height }
    let key = Self.key(row.id, width: width, size: size)
    if let entry = estimates[key], entry.version == version { return entry.height }
    let value = Self.estimate(row, width: width)
    estimates[key] = Entry(version: version, height: value)
    return value
  }

  func measure(
    _ row: ConversationView.Row, version: Int, width: CGFloat, size: String, state: ConversationState,
    store: ConversationStore?
  ) -> CGFloat {
    let start = Date.now
    let content = AnyView(ChatRowContent(row: row, state: state, store: store))
    let sizer = sizer ?? UIHostingController(rootView: content)
    sizer.rootView = content
    self.sizer = sizer
    let height = ceil(sizer.sizeThatFits(in: CGSize(width: width + 32, height: .greatestFiniteMagnitude)).height)
    let took = Date.now.timeIntervalSince(start)
    measureTime += took
    longest = max(longest, took)
    count += 1
    exact[Self.key(row.id, width: width, size: size)] = Entry(version: version, height: height)
    return height
  }

  /// A cell's own height (an image that loaded, a folded group that
  /// opened): true when it differs from the cache.
  func report(_ id: String, version: Int, width: CGFloat, size: String, height: CGFloat) -> Bool {
    let key = Self.key(id, width: width, size: size)
    if let entry = exact[key], entry.version == version, abs(entry.height - height) <= 1 { return false }
    exact[key] = Entry(version: version, height: ceil(height))
    return true
  }

  /// A rough height from the text: about 45 characters a line of 22 pt.
  static func estimate(_ row: ConversationView.Row, width: CGFloat) -> CGFloat {
    let perLine = max(20, Double(width) / 8.5)
    func lines(_ text: String) -> Double {
      var newlines = 0
      for byte in text.utf8 where byte == 10 { newlines += 1 }
      return ceil(Double(text.utf8.count) / perLine) + Double(newlines)
    }
    switch row.item {
    case .user(let user):
      return CGFloat(24 + lines(user.text) * 22 + Double(user.images?.count ?? 0) * 120)
    default:
      var height = 40.0
      for item in row.assistants {
        for block in item.blocks {
          switch block {
          case .text(let text): height += lines(text.text) * 22 + 10
          case .tool: height += 4
          default: height += 30
          }
        }
      }
      return CGFloat(height)
    }
  }
}

extension ConversationView.Row {
  /// What the row shows, cheaply (each layout pass reads it): a new value
  /// is a new height. Lengths, not contents (a native string knows its
  /// UTF-8 length).
  var version: Int {
    var hasher = Hasher()
    hasher.combine(id)
    switch item {
    case .user(let user):
      hasher.combine(user.text.utf8.count)
      hasher.combine(user.images?.count ?? 0)
      hasher.combine(user.queued)
    default: break
    }
    hasher.combine(assistants.count)
    for item in assistants {
      hasher.combine(item.blocks.count)
      hasher.combine(item.isStreaming)
      hasher.combine(item.done)
      for block in item.blocks {
        switch block {
        case .text(let text): hasher.combine(text.text.utf8.count)
        case .thinking(let thinking): hasher.combine(thinking.text.utf8.count)
        case .tool(let tool):
          hasher.combine(tool.output.utf8.count)
          hasher.combine(tool.running)
        default: break
        }
      }
    }
    return hasher.finalize()
  }
}

/// A plain vertical list with frames from the controller's exact heights,
/// and the room for a pinned message at the end.
final class ChatListLayout: UICollectionViewLayout {
  weak var controller: ChatListController?
  private var frames: [CGRect] = []
  private var index: [String: Int] = [:]
  private var height: CGFloat = 0

  override func prepare() {
    super.prepare()
    MainActor.assumeIsolated {
      guard let controller, let view = collectionView else { return }
      let count = controller.rowCount
      frames = []
      frames.reserveCapacity(count)
      index = [:]
      var y: CGFloat = 16
      for i in 0..<count {
        let h = controller.height(i)
        frames.append(CGRect(x: 0, y: y, width: view.bounds.width, height: h))
        y += h + ChatListController.spacing
      }
      height = y + controller.room
      for i in 0..<count { index[controller.id(at: i)] = i }
    }
  }

  override var collectionViewContentSize: CGSize {
    CGSize(width: collectionView?.bounds.width ?? 0, height: height)
  }

  override func layoutAttributesForElements(in rect: CGRect) -> [UICollectionViewLayoutAttributes]? {
    guard !frames.isEmpty else { return [] }
    // The rows are in order: find the first that reaches the rect.
    var low = 0
    var high = frames.count - 1
    while low < high {
      let mid = (low + high) / 2
      if frames[mid].maxY < rect.minY { low = mid + 1 } else { high = mid }
    }
    var result: [UICollectionViewLayoutAttributes] = []
    var i = low
    while i < frames.count && frames[i].minY <= rect.maxY {
      let attributes = UICollectionViewLayoutAttributes(forCellWith: IndexPath(item: i, section: 0))
      attributes.frame = frames[i]
      result.append(attributes)
      i += 1
    }
    return result
  }

  override func layoutAttributesForItem(at indexPath: IndexPath) -> UICollectionViewLayoutAttributes? {
    guard frames.indices.contains(indexPath.item) else { return nil }
    let attributes = UICollectionViewLayoutAttributes(forCellWith: indexPath)
    attributes.frame = frames[indexPath.item]
    return attributes
  }

  /// UIKit's own offset changes (an update, a new content size) go to the
  /// controller's hold: one owner of the offset.
  override func targetContentOffset(forProposedContentOffset proposed: CGPoint) -> CGPoint {
    MainActor.assumeIsolated { controller?.layoutTarget(proposed) ?? proposed }
  }

  override func shouldInvalidateLayout(forBoundsChange newBounds: CGRect) -> Bool {
    newBounds.width != collectionView?.bounds.width
  }

  func frame(of id: String) -> CGRect? { index[id].map { frames[$0] } }
  func frame(at item: Int) -> CGRect { frames.indices.contains(item) ? frames[item] : .zero }

  func firstIndex(below y: CGFloat) -> Int? {
    frames.firstIndex { $0.maxY > y }
  }
}

extension ChatListController {
  func id(at index: Int) -> String { rows[index].id }
}

/// The display link's target (a link keeps its target; this one keeps the
/// controller weakly).
@MainActor private final class GlideTarget: NSObject {
  weak var controller: ChatListController?
  init(_ controller: ChatListController) { self.controller = controller }
  @objc func step(_ link: CADisplayLink) {
    guard let controller else { return link.invalidate() }
    controller.step(link)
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
