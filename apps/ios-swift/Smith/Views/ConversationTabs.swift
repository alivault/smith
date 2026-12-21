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

/// Keep the open tools and file paths, never file contents, browser sessions,
/// or live connections. Opening an agent always starts on Conversation.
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

/// Recognize only a deliberate horizontal pan. Give the tab pan priority
/// over iOS 26's full-width Back, never the separate edge gesture. This
/// requirement lasts for one touch, so pushed pages retain normal Back.
struct TabSwipe: UIGestureRecognizerRepresentable {
  let selection: ConversationTab
  let move: (Int) -> Void

  func makeCoordinator(converter: CoordinateSpaceConverter) -> Coordinator { Coordinator() }

  func makeUIGestureRecognizer(context: Context) -> UIPanGestureRecognizer {
    let pan = UIPanGestureRecognizer()
    pan.maximumNumberOfTouches = 1
    updateUIGestureRecognizer(pan, context: context)
    pan.delegate = context.coordinator
    return pan
  }

  func handleUIGestureRecognizerAction(_ pan: UIPanGestureRecognizer, context: Context) {
    guard pan.state == .ended, context.coordinator.start == selection else { return }
    let delta = pan.translation(in: nil)
    let speed = pan.velocity(in: nil).x
    guard abs(delta.x) > abs(delta.y) * 1.5,
      abs(delta.x) > 64 || (abs(delta.x) > 26 && abs(speed) > 480 && speed * delta.x > 0)
    else { return }
    move(delta.x < 0 ? 1 : -1)
  }

  func updateUIGestureRecognizer(_ pan: UIPanGestureRecognizer, context: Context) {
    context.coordinator.selection = selection
  }

  final class Coordinator: NSObject, UIGestureRecognizerDelegate {
    var selection: ConversationTab = .conversation
    var start: ConversationTab?
    weak var contentPop: UIGestureRecognizer?

    func gestureRecognizer(_ gesture: UIGestureRecognizer, shouldReceive touch: UITouch) -> Bool {
      guard let window = touch.window, touch.location(in: window).x > 24 else { return false }
      start = selection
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

    // Give list row swipe actions first refusal, but not the vertical scroll pan.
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
  let running: Int
  let changed: Int
  let githubAvailable: Bool
  @Namespace private var capsule
  @Environment(\.accessibilityReduceMotion) private var reduceMotion
  @Environment(\.colorSchemeContrast) private var contrast
  @State private var hidden = HiddenTabs()

  /// Whether tabs are scrolled out of view at each edge.
  private struct HiddenTabs: Equatable {
    var leading = false
    var trailing = false
  }

  /// The width of the soft edge of the row.
  private static let fade: CGFloat = 28

  var body: some View {
    // One glass bar for all tabs and a round glass button for "+", as the
    // system's tab bar: the labels stay readable over any content that
    // scrolls behind the row. The container draws both shapes together.
    GlassEffectContainer(spacing: 8) {
      HStack(spacing: 8) {
        row
          // The contrast setting first, so the glass can still take the
          // shape of the bar.
          .background { if contrast == .increased { Capsule().fill(.background) } }
          .clipShape(.capsule)
          .glassEffect(.regular, in: .capsule)
        Menu {
          ForEach(ConversationTab.tools, id: \.self) { tab in
            if tab != .github || githubAvailable || tabs.extra.contains(tab) {
              Button(tab.title, icon: tab.icon) { tabs.select(tab) }
            }
          }
        } label: {
          // The label color, as the tabs: the accent is lost on glass over
          // a message bubble of the same color.
          Image(icon: .add).font(.body.weight(.medium)).foregroundStyle(Color.primary)
            .frame(width: 44, height: 44).contentShape(.circle)
        }
        .background { if contrast == .increased { Circle().fill(.background) } }
        .glassEffect(.regular.interactive(), in: .circle)
        .accessibilityLabel("Open Tab")
        .accessibilityIdentifier("open-tab")
      }
    }
    .fixedSize(horizontal: false, vertical: true)
    // In line with the navigation bar's buttons.
    .padding(.horizontal, 16)
    .padding(.top, 2)
    .padding(.bottom, 6)
  }

  private var row: some View {
    ScrollViewReader { proxy in
      ScrollView(.horizontal) {
        HStack(spacing: 0) {
          ForEach(tabs.all, id: \.self) { tab in
            item(tab).id(tab)
          }
        }
        // One filled capsule takes the frame of the selected tab, so it
        // slides for a tap and for a swipe and never draws twice. A plain
        // fill, not glass: Liquid Glass does not sample other glass.
        .background {
          Capsule().fill(contrast == .increased ? AnyShapeStyle(.tertiary) : AnyShapeStyle(.quaternary))
            .matchedGeometryEffect(id: tabs.selected, in: capsule, isSource: false)
        }
        .animation(reduceMotion ? nil : .snappy(duration: 0.3), value: tabs.selected)
        .padding(.horizontal, 4)
        // Counts can arrive after selection and push a close button out of view.
        .onGeometryChange(for: CGFloat.self) { $0.size.width } action: { _ in
          proxy.scrollTo(tabs.selected, anchor: .center)
        }
      }
      .scrollIndicators(.hidden)
      // A soft edge only where tabs continue past it, so that the first
      // and the last tab stay sharp at the ends of the bar. It fades the
      // tabs only: the glass of the bar keeps its round ends.
      .onScrollGeometryChange(for: HiddenTabs.self) { geometry in
        HiddenTabs(
          leading: geometry.contentOffset.x > 1,
          trailing: geometry.contentOffset.x + geometry.containerSize.width < geometry.contentSize.width - 1)
      } action: { _, value in
        hidden = value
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
      }
      .animation(.easeOut(duration: 0.15), value: hidden)
      .onChange(of: tabs.selected, initial: true) { _, tab in
        proxy.scrollTo(tab, anchor: .center)
      }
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
    // The label color, not the accent: a tint has low contrast on glass.
    // Stronger than secondary, which is faint over busy content.
    .foregroundStyle(Color.primary.opacity(selected ? 1 : 0.7))
    // The selection is shorter than the 44 pt touch target.
    .background { Color.clear.matchedGeometryEffect(id: tab, in: capsule).padding(.vertical, 4) }
    .contextMenu {
      if case .file(let path) = tab { Text(path) }
      if closable { Button("Close Tab", icon: .close) { tabs.close(tab) } }
    }
  }
}

/// The branch line in Changes opens the current PR, or a draft for a new one.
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
      // The server caches branch summaries and invalidates them on a live change.
      let result: Result? = try? await hub.work.get("branch-prs", query: [("branches", branch)])
      if !Task.isCancelled, let result {
        let pr = result.prs[branch] ?? nil
        open = pr?.state == "CLOSED" ? nil : pr?.number
      }
      return false
    }
  }
}

/// One collector of the hub's existing dev servers, only while Preview is visible.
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
