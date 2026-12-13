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
    rows.compactMap { if case .user = $0.item { $0.id } else { nil } }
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
  Button(action: action) {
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
  private var state = ConversationState()
  private var heights = HeightCache()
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

  /// The height of a row: measured for the width, and kept while the row
  /// does not change.
  func height(_ index: Int) -> CGFloat {
    let row = rows[index]
    return heights.height(row, width: width, state: state, store: store)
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
    if case .row = hold, let first = firstVisibleRow() { hold = first }
    rows = newRows
    state = newState
    guard view.bounds.width > 0 else { return }
    if insetsChanged {
      view.contentInset = UIEdgeInsets(top: top, left: 0, bottom: bottom, right: 0)
      view.verticalScrollIndicatorInsets = view.contentInset
    }
    if oldIDs == newIDs {
      // The same rows: a changed row (the streaming reply) gets its new
      // height; the visible cells show the new content.
      let changed = view.indexPathsForVisibleItems.filter { newRows[$0.item].key != oldRows[$0.item].key }
      layout.invalidateLayout()
      if !changed.isEmpty { view.reconfigureItems(at: changed) }
    } else {
      view.reloadData()
      layout.invalidateLayout()
    }
    view.layoutIfNeeded()
    if !opened, !rows.isEmpty {
      opened = true
      hold = .end
      apply(animated: false)
      logOpen()
      return
    }
    apply(animated: false)
  }

  /// Put the view where its hold says (exact frames, so no correction
  /// follows).
  private func apply(animated: Bool) {
    layout.invalidateLayout()
    view.layoutIfNeeded()
    let target: CGFloat
    switch hold {
    case .end:
      target = maxOffset
    case .pinned(let id):
      guard let frame = layout.frame(of: id) else { return }
      target = frame.minY - view.contentInset.top - Self.gap
    case .row(let id, let top):
      guard let frame = layout.frame(of: id) else { return }
      target = frame.minY - top
    }
    scroll(to: target, animated: animated)
  }

  private var maxOffset: CGFloat {
    max(-view.contentInset.top, layout.collectionViewContentSize.height + view.contentInset.bottom - view.bounds.height)
  }

  private func scroll(to y: CGFloat, animated: Bool) {
    let clamped = min(max(y, -view.contentInset.top), maxOffset)
    guard abs(clamped - view.contentOffset.y) > 0.25 else { return }
    if animated && !reduceMotion {
      UIView.animate(
        withDuration: 0.38, delay: 0, usingSpringWithDamping: 1, initialSpringVelocity: 0,
        options: [.allowUserInteraction, .beginFromCurrentState]
      ) {
        self.view.contentOffset.y = clamped
        self.view.layoutIfNeeded()
      }
    } else {
      view.contentOffset.y = clamped
    }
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
    guard case .pinned(let id) = hold, let index = rows.firstIndex(where: { $0.id == id }) else { return 0 }
    var used: CGFloat = 0
    for i in index..<rows.count { used += height(i) + Self.spacing }
    let visible = view.bounds.height - view.contentInset.top - view.contentInset.bottom
    return max(0, visible - Self.gap - used)
  }

  // MARK: Send and jumps

  func pin(_ id: String) {
    hold = .pinned(id)
    layout.invalidateLayout()
    view.layoutIfNeeded()
    apply(animated: true)
    logSend(id)
  }

  func jumpLatest() {
    hold = .end
    apply(animated: true)
  }

  func jumpFirst() {
    hold = .row(rows.first?.id ?? "", 0)
    scroll(to: -view.contentInset.top, animated: true)
  }

  /// To the previous or next message of yours: its frame is exact, so one
  /// spring to it.
  func jump(previous: Bool) {
    let ids = rows.compactMap { row -> String? in if case .user = row.item { row.id } else { nil } }
    let line = view.contentOffset.y + view.contentInset.top + Self.gap
    let current =
      jumpTarget
      ?? ids.min { a, b in
        abs((layout.frame(of: a)?.minY ?? .infinity) - line) < abs((layout.frame(of: b)?.minY ?? .infinity) - line)
      }
    guard let current, let index = ids.firstIndex(of: current) else { return }
    // Without a stop near the line, the previous one is the last above it.
    var next = previous ? index - 1 : index + 1
    if jumpTarget == nil, let frame = layout.frame(of: current) {
      if previous && frame.minY < line - 6 { next = index }
      if !previous && frame.minY > line + 6 { next = index }
    }
    guard ids.indices.contains(next) else { return }
    let id = ids[next]
    jumpTarget = id
    hold = .row(id, view.contentInset.top + Self.gap)
    let start = Date.now
    apply(animated: true)
    EngineLog.write(.collection, String(format: "jump start applied=%.1fms", Date.now.timeIntervalSince(start) * 1000))
    Task { @MainActor in
      try? await Task.sleep(for: .milliseconds(450))
      if jumpTarget == id { jumpTarget = nil }
      if let frame = layout.frame(of: id) {
        let error = frame.minY - (view.contentOffset.y + view.contentInset.top + Self.gap)
        EngineLog.write(.collection, String(format: "jump end error=%.1f", error))
      }
    }
  }

  // MARK: Scrolling

  func scrollViewWillBeginDragging(_ scrollView: UIScrollView) {
    jumpTarget = nil
    if let first = firstVisibleRow() { hold = first }
  }

  func scrollViewDidEndDecelerating(_ scrollView: UIScrollView) { settleHold() }
  func scrollViewDidEndDragging(_ scrollView: UIScrollView, willDecelerate: Bool) {
    if !willDecelerate { settleHold() }
  }

  private func settleHold() {
    if view.contentOffset.y >= maxOffset - 2 {
      hold = .end
    } else if let first = firstVisibleRow() {
      hold = first
    }
  }

  func scrollViewDidScroll(_ scrollView: UIScrollView) {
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
    cell.contentConfiguration = UIHostingConfiguration {
      ChatRowContent(row: row, state: state, store: store)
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

  var body: some View {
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

/// Measured row heights by row ID, width, and content.
@MainActor struct HeightCache {
  private var cache: [String: (key: Int, width: CGFloat, height: CGFloat)] = [:]
  private var sizer: UIHostingController<AnyView>?
  /// The total time spent measuring (for the log).
  private(set) var measureTime: Double = 0
  /// The longest single measurement and the number of measurements.
  private(set) var longest: Double = 0
  private(set) var count = 0

  mutating func height(_ row: ConversationView.Row, width: CGFloat, state: ConversationState, store: ConversationStore?)
    -> CGFloat
  {
    let key = row.key
    if let entry = cache[row.id], entry.key == key, abs(entry.width - width) < 0.5 { return entry.height }
    let start = Date.now
    let content = AnyView(ChatRowContent(row: row, state: state, store: store))
    let sizer = sizer ?? UIHostingController(rootView: content)
    sizer.rootView = content
    self.sizer = sizer
    let size = sizer.sizeThatFits(in: CGSize(width: width + 32, height: .greatestFiniteMagnitude))
    let took = Date.now.timeIntervalSince(start)
    measureTime += took
    longest = max(longest, took)
    count += 1
    cache[row.id] = (key, width, ceil(size.height))
    return ceil(size.height)
  }
}

extension ConversationView.Row {
  /// A hash of what the row shows: a new value is a new height.
  var key: Int {
    var hasher = Hasher()
    hasher.combine(id)
    hasher.combine(item)
    hasher.combine(assistants)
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
    let ids = shown.compactMap { row -> String? in if case .user = row.item { row.id } else { nil } }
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
