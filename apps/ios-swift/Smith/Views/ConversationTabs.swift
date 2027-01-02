import SwiftUI
import WebKit

enum ConversationTab: Hashable, Codable {
  case conversation, agent, changes
  case browser, preview, files, github, file(String)
  case terminal, linear

  static let fixed: [Self] = [.conversation, .agent, .changes]
  static let tools: [Self] = [.browser, .terminal, .preview, .files, .github, .linear]

  var title: String {
    switch self {
    case .conversation: "Conversation"
    case .agent: "Agent"
    case .changes: "Changes"
    case .browser: "Browser"
    case .preview: "Preview"
    case .files: "Files"
    case .github: "GitHub"
    case .file(let path): (path as NSString).lastPathComponent
    case .terminal: "Terminal"
    case .linear: "Linear"
    }
  }

  var icon: Icon {
    switch self {
    case .conversation: .conversation
    case .agent: .agent
    case .changes: .changes
    case .browser: .browser
    case .preview: .devServer
    case .files: .filesTab
    case .github: .github
    case .file: .file
    case .terminal: .job
    case .linear: .tag
    }
  }
}

@MainActor
struct ConversationTabs {
  private(set) var selected = ConversationTab.conversation
  private(set) var extra: [ConversationTab] = []
  var all: [ConversationTab] { ConversationTab.fixed + extra }

  mutating func select(_ tab: ConversationTab) {
    if !all.contains(tab) { extra.append(tab) }
    selected = tab
  }

  mutating func close(_ tab: ConversationTab) {
    guard let index = extra.firstIndex(of: tab) else { return }
    extra.remove(at: index)
    if selected == tab {
      selected = extra.isEmpty ? .conversation : extra[min(index, extra.count - 1)]
    }
  }

  private static func key(_ store: ConversationStore) -> String {
    let parts = [store.client.base.absoluteString, store.client.machine, store.api.agentPath]
    return "smith.tabs." + parts.map { "\($0.utf8.count):\($0)" }.joined()
  }

  mutating func restore(_ store: ConversationStore) {
    self = Self()
    guard let data = AppDefaults.for(store.client).data(forKey: Self.key(store)),
      let saved = try? JSONDecoder().decode([ConversationTab].self, from: data)
    else { return }
    for tab in saved where !all.contains(tab) {
      if case .file = tab { extra.append(tab) }
      else if ConversationTab.tools.contains(tab) { extra.append(tab) }
    }
  }

  func save(_ store: ConversationStore) {
    AppDefaults.for(store.client).set(try? JSONEncoder().encode(extra), forKey: Self.key(store))
  }
}

struct TabSwipe: UIGestureRecognizerRepresentable {
  enum Event {
    case began
    case moved(CGFloat)
    case ended(CGSize, speed: CGFloat)
    case cancelled
  }

  let selection: ConversationTab
  let handle: (Event) -> Void

  func makeCoordinator(converter: CoordinateSpaceConverter) -> Coordinator { Coordinator() }

  func makeUIGestureRecognizer(context: Context) -> UIPanGestureRecognizer {
    let pan = UIPanGestureRecognizer()
    pan.maximumNumberOfTouches = 1
    updateUIGestureRecognizer(pan, context: context)
    pan.delegate = context.coordinator
    return pan
  }

  func handleUIGestureRecognizerAction(_ pan: UIPanGestureRecognizer, context: Context) {
    switch pan.state {
    case .began:
      pan.setTranslation(.zero, in: nil)
      handle(.began)
    case .changed:
      handle(.moved(pan.translation(in: nil).x))
    case .ended:
      let delta = pan.translation(in: nil)
      handle(.ended(CGSize(width: delta.x, height: delta.y), speed: pan.velocity(in: nil).x))
    case .cancelled, .failed:
      handle(.cancelled)
    default: break
    }
  }

  func updateUIGestureRecognizer(_ pan: UIPanGestureRecognizer, context: Context) {
    context.coordinator.selection = selection
  }

  final class Coordinator: NSObject, UIGestureRecognizerDelegate {
    var selection: ConversationTab = .conversation
    weak var contentPop: UIGestureRecognizer?

    func gestureRecognizer(_ gesture: UIGestureRecognizer, shouldReceive touch: UITouch) -> Bool {
      guard let window = touch.window, touch.location(in: window).x > 24 else { return false }
      contentPop = nil
      var responder: UIResponder? = touch.view
      while let current = responder {
        if current is WKWebView || current is BrowserFrameView.FrameScrollView { return false }
        if current is UITextField || (current as? UITextView)?.isEditable == true { return false }
        if let scroll = current as? UIScrollView, scroll.isScrollEnabled {
          let inset = scroll.adjustedContentInset
          if scroll.alwaysBounceHorizontal || scroll.contentSize.width + inset.left + inset.right > scroll.bounds.width + 1 {
            return false
          }
        }
        if let nav = current as? UINavigationController, nav.viewControllers.count > 1 {
          contentPop = nav.interactiveContentPopGestureRecognizer
          break
        }
        responder = current.next
      }
      return true
    }

    func gestureRecognizerShouldBegin(_ gesture: UIGestureRecognizer) -> Bool {
      guard let pan = gesture as? UIPanGestureRecognizer else { return false }
      let speed = pan.velocity(in: nil)
      return abs(speed.x) > abs(speed.y) * 1.5 && (speed.x < 0 || selection != .conversation)
    }

    func gestureRecognizer(_ gesture: UIGestureRecognizer, shouldRequireFailureOf other: UIGestureRecognizer) -> Bool {
      guard let list = other.view as? UICollectionView else { return false }
      return other is UIPanGestureRecognizer && other !== list.panGestureRecognizer
    }

    func gestureRecognizer(_ gesture: UIGestureRecognizer, shouldBeRequiredToFailBy other: UIGestureRecognizer) -> Bool {
      other === contentPop
    }
  }
}

struct ConversationTabStrip: View {
  @Binding var tabs: ConversationTabs
  let pager: TabPager
  let running: Int
  let changed: Int
  let githubAvailable: Bool
  @Environment(\.colorSchemeContrast) private var contrast
  @State private var hidden = HiddenTabs()
  @State private var scroll = ScrollPosition(edge: .leading)
  @State private var viewport: CGFloat = 0
  @State private var actualOffset: CGFloat = 0

  private struct HiddenTabs: Equatable {
    var leading = false
    var trailing = false
  }

  private static let fade: CGFloat = 28

  var body: some View {
    HStack(spacing: 0) {
      row
      Menu {
        ForEach(ConversationTab.tools, id: \.self) { tab in
          if tab != .github || githubAvailable || tabs.extra.contains(tab) {
            Button(tab.title, icon: tab.icon) { tabs.select(tab) }
          }
        }
      } label: {
        Image(icon: .add).font(.body.weight(.medium)).foregroundStyle(Color.primary)
          .frame(width: 44, height: 44).contentShape(.rect)
      }
      .accessibilityLabel("Open Tab")
      .accessibilityIdentifier("open-tab")
    }
    .background { if contrast == .increased { Capsule().fill(.background) } }
    .clipShape(.capsule)
    .glassEffect(.regular, in: .capsule)
    .fixedSize(horizontal: false, vertical: true)
    .padding(.horizontal, 16)
    .padding(.top, 2)
    .padding(.bottom, 6)
  }

  private var row: some View {
    ScrollView(.horizontal) {
      HStack(spacing: 0) {
        ForEach(tabs.all, id: \.self) { tab in
          item(tab)
        }
      }
      .padding(.horizontal, 4)
      .backgroundPreferenceValue(TabFrames.self) { anchors in
        GeometryReader { proxy in
          SelectionCapsule(pager: pager, frames: tabs.all.map { tab in anchors[tab].map { proxy[$0] } },
            overflow: max(proxy.size.width - viewport, 0), viewport: viewport, scroll: $scroll, actualOffset: $actualOffset,
            style: contrast == .increased ? AnyShapeStyle(.tertiary) : AnyShapeStyle(.quaternary))
        }
      }
    }
    .scrollPosition($scroll)
    .scrollIndicators(.hidden)
    .onScrollGeometryChange(for: ScrollGeometry.self) { $0 } action: { _, geometry in
      actualOffset = geometry.contentOffset.x
      viewport = geometry.containerSize.width
      hidden = HiddenTabs(
        leading: geometry.contentOffset.x > 1,
        trailing: geometry.contentOffset.x + geometry.containerSize.width < geometry.contentSize.width - 1)
    }
    .mask {
      HStack(spacing: 0) {
        LinearGradient(colors: [.black.opacity(hidden.leading ? 0 : 1), .black],
          startPoint: .leading, endPoint: .trailing)
          .frame(width: Self.fade)
        Color.black
        LinearGradient(colors: [.black, .black.opacity(hidden.trailing ? 0 : 1)],
          startPoint: .leading, endPoint: .trailing)
          .frame(width: Self.fade)
      }
      .animation(.easeOut(duration: 0.15), value: hidden)
    }
  }

  private func item(_ tab: ConversationTab) -> some View {
    let selected = tabs.selected == tab
    let count = tab == .agent ? running : tab == .changes ? changed : 0
    let closable = !ConversationTab.fixed.contains(tab)
    return HStack(spacing: 0) {
      Button {
        tabs.select(tab)
      } label: {
        HStack(spacing: 5) {
          Image(icon: tab.icon)
          Text(tab.title).lineLimit(1).truncationMode(.middle).frame(maxWidth: 180)
          if count > 0 {
            Text(count, format: .number).font(.caption2.bold()).monospacedDigit()
              .padding(.horizontal, 5).padding(.vertical, 2).background(.quaternary, in: Capsule())
          }
        }
        .padding(.leading, 12).padding(.trailing, closable ? 0 : 12)
        .frame(minHeight: 44).contentShape(.rect)
      }
      .accessibilityLabel(tab.title)
      .accessibilityValue(count > 0 ? "\(count)" : "")
      .accessibilityAddTraits(selected ? .isSelected : [])
      .accessibilityIdentifier("tab-" + tab.title)
      if closable {
        Button { tabs.close(tab) } label: {
          Image(icon: .close).font(.caption).frame(width: 40, height: 44).contentShape(.rect)
        }
        .foregroundStyle(.secondary)
        .accessibilityLabel("Close \(tab.title)")
      }
    }
    .font(.subheadline.weight(.medium))
    .buttonStyle(.plain)
    .foregroundStyle(Color.primary.opacity(selected ? 1 : 0.7))
    .anchorPreference(key: TabFrames.self, value: .bounds) { [tab: $0] }
    .contextMenu {
      if case .file(let path) = tab { Text(path) }
      if closable { Button("Close Tab", icon: .close) { tabs.close(tab) } }
    }
  }
}

private struct TabFrames: PreferenceKey {
  static let defaultValue: [ConversationTab: Anchor<CGRect>] = [:]
  static func reduce(value: inout [ConversationTab: Anchor<CGRect>], nextValue: () -> [ConversationTab: Anchor<CGRect>]) {
    value.merge(nextValue()) { $1 }
  }
}

private struct SelectionCapsule: View {
  let pager: TabPager
  let frames: [CGRect?]
  let overflow: CGFloat
  let viewport: CGFloat
  @Binding var scroll: ScrollPosition
  @Binding var actualOffset: CGFloat
  let style: AnyShapeStyle
  @State private var origin: (index: Int, x: CGFloat)?

  private struct Placement: Equatable {
    let position: CGFloat
    let moving: Bool
    let viewport: CGFloat
    let overflow: CGFloat
    let count: Int
  }

  var body: some View {
    if !frames.isEmpty {
      let position = min(max(pager.position, 0), CGFloat(frames.count - 1))
      let index = Int(position)
      if let from = frames[index], let to = frames[min(index + 1, frames.count - 1)] {
        let part = position - CGFloat(index)
        Capsule().fill(style)
          .frame(width: from.width + (to.width - from.width) * part, height: max(from.height - 8, 0))
          .offset(x: from.minX + (to.minX - from.minX) * part, y: from.minY + 4)
          .onChange(of: Placement(position: position, moving: pager.moving,
            viewport: viewport, overflow: overflow, count: frames.count), initial: true) { old, new in
            guard viewport > 0 else { return }
            if !old.moving {
              origin = new.moving ? (Int(old.position.rounded()), actualOffset) : nil
            }
            if let origin, abs(position - CGFloat(origin.index)) >= 1 {
              self.origin = nil
            }
            let start = destination(from, at: index)
            let end = destination(to, at: index + 1)
            scroll.scrollTo(x: start + (end - start) * part)
          }
      }
    }
  }

  private func destination(_ frame: CGRect, at index: Int) -> CGFloat {
    let x = if let origin, origin.index == index { origin.x } else { frame.midX - viewport / 2 }
    return min(max(x, 0), overflow)
  }
}

struct BranchPullRequest: View {
  let hub: GitHubRuns
  let branch: String
  let select: () -> Void
  @State private var open: Int?

  private struct Result: Decodable {
    struct PR: Decodable { let number: Int; let state: String }
    let prs: [String: PR?]
  }

  var body: some View {
    Button(open.map { "Open Pull Request #\($0)" } ?? "Create Pull Request", icon: .github) {
      if let open { hub.showPR(open) } else { hub.createPR() }
      select()
    }
    .onChange(of: branch) { open = nil }
    .ghRefresh(hub, key: [branch]) {
      let result: Result? = try? await hub.work.get("branch-prs", query: [("branches", branch)])
      if !Task.isCancelled, let result {
        let pr = result.prs[branch] ?? nil
        open = pr?.state == "CLOSED" ? nil : pr?.number
      }
      return false
    }
  }
}

struct PreviewTab: View {
  let hub: SmithClient
  @Binding var selection: DevServer?
  @State private var model = DevServersModel()
  @State private var loaded = false

  var body: some View {
    if let selection {
      DevServerPreview(server: selection, hub: hub) { self.selection = nil }
        .id(selection)
    } else {
      List(model.servers) { server in
        Button { selection = server } label: {
          Label(server.remoteText, icon: .devServer)
        }
        .disabled(!server.listening)
      }
      .overlay {
        if !loaded { SmithLoader() }
        else if model.servers.isEmpty {
          ContentUnavailableView("No Dev Servers", icon: .devServer,
            description: Text("Start a dev server in Smith to preview it here."))
        }
      }
      .pageMargins()
      .refreshable { await model.load(hub) }
      .task {
        while !Task.isCancelled {
          await model.load(hub)
          loaded = true
          try? await Task.sleep(for: .seconds(5))
        }
      }
    }
  }
}
