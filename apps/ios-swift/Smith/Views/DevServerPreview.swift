import SwiftUI
import WebKit

/// The Preview of a dev server: a web view on `http://localhost:<port>`
/// of this iPhone, which `LocalForwarder` sends through the hub to the
/// server's machine, so cookies and OAuth callbacks bound to localhost
/// work. The listener lives while the tab shows and the app is in the
/// foreground. When the tunnel fails, the page loads from the hub's preview
/// listener (Tailscale), with a note.
struct DevServerPreview: View {
  @State private var selected: DevServer
  let hub: SmithClient

  @Environment(\.dismiss) private var dismiss
  let close: (() -> Void)?

  init(server: DevServer, hub: SmithClient, close: (() -> Void)? = nil) {
    self.close = close
    _selected = State(initialValue: server)
    self.hub = hub
  }

  var body: some View {
    PreviewPage(server: selected, hub: hub, dismiss: close ?? { dismiss() }) { selected = $0 }.id(selected)
  }
}

private struct PreviewPage: View {
  let server: DevServer
  let hub: SmithClient

  let dismiss: () -> Void
  @Environment(\.openURL) private var openURL
  @Environment(\.scenePhase) private var scenePhase
  @State private var forwarder: LocalForwarder
  @State private var browser = PreviewBrowser()
  /// The hub's preview listener (Tailscale Serve), once the hub opened it.
  @State private var tailscaleURL: URL?
  @State private var tailscaleError: String?
  /// The page loads from Tailscale: why.
  @State private var fallback: String?
  @State private var copied = 0
  @State private var picking = false
  @State private var viewport: PreviewViewport
  @State private var sizing = false
  @State private var width = ""
  @State private var height = ""
  let select: (DevServer) -> Void

  init(server: DevServer, hub: SmithClient, dismiss: @escaping () -> Void, select: @escaping (DevServer) -> Void) {
    self.dismiss = dismiss
    self.select = select
    _viewport = State(initialValue: PreviewViewport.load(server, hub: hub))
    self.server = server
    self.hub = hub
    _forwarder = State(initialValue: LocalForwarder(hub: hub, machine: server.machineId, port: server.port, explicit: server.explicit))
  }

  private var localURL: URL? {
    forwarder.localPort.flatMap { URL(string: "http://localhost:\($0)\(server.path)") }
  }

  /// "localhost:3000 → MacBook-Pro:3000 (tiny-next)".
  private var routeText: String {
    "localhost:\(forwarder.localPort ?? server.port) → \(server.remoteText)"
  }

  var body: some View {
    NavigationStack {
      GeometryReader { proxy in
        let size = viewport.size ?? proxy.size
        let scale = min(1, proxy.size.width / max(1, size.width), proxy.size.height / max(1, size.height))
        PreviewWebView(browser: browser)
          .frame(width: size.width, height: size.height)
          .scaleEffect(scale)
          .position(x: proxy.size.width / 2, y: proxy.size.height / 2)
      }
        .background(Color(.secondarySystemBackground))
        .overlay {
          if let failure = browser.failure, !browser.loading {
            ContentUnavailableView("Could Not Load the Page", icon: .warning, description: Text(failure))
              .background(Color(.systemBackground))
          } else if browser.url == nil, fallback == nil {
            if case .failed(let message) = forwarder.state {
              ContentUnavailableView("Could Not Listen", icon: .warning, description: Text(message))
            } else {
              SmithLoader(text: "Connecting…")
            }
          }
        }
        .safeAreaInset(edge: .top, spacing: 0) { notes }
        .navigationBarTitleDisplayMode(.inline)
        .toolbar { toolbar }
        .toolbarBackground(.visible, for: .bottomBar)
    }
    .task { await open() }
    .onChange(of: viewport) { _, next in next.save(server, hub: hub) }
    .alert("Custom Viewport", isPresented: $sizing) {
      TextField("Width", text: $width).keyboardType(.numberPad)
      TextField("Height", text: $height).keyboardType(.numberPad)
      Button("Cancel", role: .cancel) {}
      Button("Apply") {
        if let w = Int(width), let h = Int(height) {
          viewport = PreviewViewport(mode: .custom, width: w, height: h)
        }
      }.disabled(!(200...3000).contains(Int(width) ?? 0) || !(200...3000).contains(Int(height) ?? 0))
    } message: { Text("Width and height in pixels, from 200 to 3000.") }
    .sheet(isPresented: $picking) {
      NavigationStack {
        DevServerPicker(client: hub, current: server) { next in
          picking = false
          if next == server { Task { await open() } } else { select(next) }
        }
        .toolbar {
          ToolbarItem(placement: .cancellationAction) { Button("Cancel") { picking = false } }
        }
      }
    }
    .onDisappear { forwarder.stop() }
    // The listener only while the app shows: closed in the background,
    // open again on return.
    .onChange(of: scenePhase) { _, phase in
      switch phase {
      case .background: forwarder.stop()
      case .active: Task { await forwarder.start() }
      default: break
      }
    }
    .onChange(of: browser.failure) { _, failure in
      guard let failure, fallback == nil, browser.loadingLocal else { return }
      // The tunnel did not carry the page: load it from Tailscale.
      let why = forwarder.lastError ?? failure
      Task { await loadFromTailscale(note: "The localhost tunnel failed (\(why)). The page loads from Tailscale.") }
    }
    .sensoryFeedback(.success, trigger: copied)
  }

  @ViewBuilder private var notes: some View {
    VStack(spacing: 0) {
      if forwarder.portMoved, fallback == nil, let local = forwarder.localPort {
        note(
          "Port \(server.port) is busy on this iPhone, so the page is on localhost:\(local). A login that is bound to localhost:\(server.port) may fail.",
          id: "preview-port-note")
      }
      if let fallback {
        note(fallback, id: "preview-fallback-note")
      }
    }
  }

  private func note(_ text: String, id: String) -> some View {
    Label(text, icon: .warning)
      .font(.footnote)
      .foregroundStyle(.secondary)
      .frame(maxWidth: .infinity, alignment: .leading)
      .padding(.horizontal, 16)
      .padding(.vertical, 8)
      .background(.bar)
      .accessibilityIdentifier(id)
  }

  @ToolbarContentBuilder private var toolbar: some ToolbarContent {
    ToolbarItem(placement: .cancellationAction) {
      Button("Done", icon: .close) { dismiss() }
    }
    ToolbarItem(placement: .principal) {
      Button { picking = true } label: { address }.buttonStyle(.plain).accessibilityHint("Changes the preview address")
    }
    ToolbarItem(placement: .primaryAction) { moreMenu }
    ToolbarItemGroup(placement: .bottomBar) {
      Button("Back", icon: .back) { browser.webView.goBack() }
        .disabled(!browser.canGoBack)
      Button("Forward", icon: .chevronRight) { browser.webView.goForward() }
        .disabled(!browser.canGoForward)
      Spacer()
      routeMenu
      Spacer()
      Button("Reload", icon: .reload) { browser.webView.reload() }
        .disabled(browser.url == nil)
    }
  }

  /// The host and port stay; the path shortens.
  private var address: some View {
    // The page that loads (also one that did not load), else the shown one.
    let url = browser.target ?? browser.url
    let host =
      url.map { "\($0.host() ?? "")\($0.port.map { ":\($0)" } ?? "")" } ?? "localhost:\(forwarder.localPort ?? server.port)"
    let path = url.map { $0.path() + ($0.query().map { "?\($0)" } ?? "") } ?? server.path
    return HStack(spacing: 0) {
      Text(host).fontWeight(.semibold).layoutPriority(1)
      Text(path == "/" ? "" : path).foregroundStyle(.secondary).truncationMode(.middle)
    }
    .font(.subheadline)
    .lineLimit(1)
    .accessibilityElement(children: .combine)
    .accessibilityLabel("Address, \(host)\(path == "/" ? "" : path)")
    .accessibilityIdentifier("preview-address")
  }

  /// ⇄: where localhost goes.
  private var routeMenu: some View {
    Menu {
      Section(fallback == nil ? "Forwarded Port" : "Loaded from Tailscale") {
        Text(routeText)
        if forwarder.open > 0 {
          Text(forwarder.open == 1 ? "1 open connection" : "\(forwarder.open) open connections")
        }
      }
    } label: {
      Label("Forwarded Port", icon: .forwardedPort)
    }
    .accessibilityValue(routeText)
    .accessibilityIdentifier("preview-route")
  }

  private var moreMenu: some View {
    Menu {
      Button("Switch Dev Server", icon: .devServer) { picking = true }
      Menu("Viewport", systemImage: "rectangle.dashed") {
        ForEach(PreviewViewport.Mode.allCases, id: \.self) { mode in
          Button {
            if mode == .custom {
              width = String(viewport.width)
              height = String(viewport.height)
              sizing = true
            } else { viewport.mode = mode }
          } label: {
            if viewport.mode == mode { Label(mode.rawValue, systemImage: "checkmark") }
            else { Text(mode.rawValue) }
          }
        }
        if let size = viewport.size {
          Button("Rotate · \(Int(size.width)) × \(Int(size.height))") { viewport.rotate() }
        }
      }
      Button("Open in Safari", icon: .openWeb) {
        Task {
          if let url = await ensureTailscale() {
            openURL(url)
          }
        }
      }
      Button("Copy URL", icon: .copy) {
        Task {
          if let url = await ensureTailscale() {
            UIPasteboard.general.string = url.absoluteString
            copied += 1
          }
        }
      }
      Button("Reload from Tailscale", icon: .reconnect) {
        Task { await loadFromTailscale(note: "The page loads from Tailscale, not localhost.") }
      }
      if fallback != nil, localURL != nil {
        Button("Load from localhost", icon: .forwardedPort) {
          fallback = nil
          if let url = localURL { browser.load(url, local: true) }
        }
      }
      if let tailscaleError {
        Section { Text(tailscaleError) }
      }
    } label: {
      Label("More", icon: .more)
    }
    .accessibilityIdentifier("preview-more")
  }

  private func open() async {
    // The hub's listener first, so Open in Safari and the fallback are ready.
    if let port = await forwarder.start(), let url = URL(string: "http://localhost:\(port)\(server.path)") {
      browser.load(url, local: true)
    } else {
      await loadFromTailscale(note: "This \(UIDevice.current.model) could not listen on localhost. The page loads from Tailscale.")
    }
  }

  private func refreshTailscale() async {
    do {
      tailscaleURL = try await hub.previewURL(server)
      tailscaleError = nil
    } catch {
      tailscaleError = error.localizedDescription
    }
  }

  /// The hub's listener for the server (opened again: the hub can drop it).
  private func ensureTailscale() async -> URL? {
    await refreshTailscale()
    return tailscaleError == nil ? tailscaleURL : nil
  }

  private func loadFromTailscale(note: String) async {
    guard let url = await ensureTailscale() else {
      fallback = "\(note) The hub did not open it: \(tailscaleError ?? "no answer")."
      return
    }
    fallback = note
    browser.load(url, local: false)
  }
}

/// Keep the viewport with the project on this machine.
private struct PreviewViewport: Codable, Equatable {
  enum Mode: String, Codable, CaseIterable {
    case fit = "Fit", mobile = "Mobile", tablet = "Tablet", custom = "Custom…"
  }
  var mode: Mode = .fit
  var width = 1280
  var height = 800
  var rotated = false

  var size: CGSize? {
    let size: CGSize
    switch mode {
    case .fit: return nil
    case .mobile: size = CGSize(width: 390, height: 844)
    case .tablet: size = CGSize(width: 820, height: 1180)
    case .custom: return CGSize(width: CGFloat(width), height: CGFloat(height))
    }
    return rotated ? CGSize(width: size.height, height: size.width) : size
  }

  mutating func rotate() {
    if mode == .custom { (width, height) = (height, width) }
    else { rotated.toggle() }
  }

  private static func key(_ server: DevServer, hub: SmithClient) -> String {
    "viewport:\(hub.base.absoluteString):\(server.machineId):\(server.cwd)"
  }

  static func load(_ server: DevServer, hub: SmithClient) -> Self {
    guard let data = AppDefaults.for(hub).data(forKey: key(server, hub: hub)),
      let value = try? JSONDecoder().decode(Self.self, from: data),
      (200...3000).contains(value.width), (200...3000).contains(value.height)
    else { return Self() }
    return value
  }

  func save(_ server: DevServer, hub: SmithClient) {
    AppDefaults.for(hub).set(try? JSONEncoder().encode(self), forKey: Self.key(server, hub: hub))
  }
}

@MainActor @Observable
final class PreviewBrowser: NSObject, WKNavigationDelegate {
  /// The default data store: persistent, so logins stay.
  @ObservationIgnored let webView: WKWebView
  private(set) var url: URL?
  private(set) var canGoBack = false
  private(set) var canGoForward = false
  private(set) var loading = false
  /// The last page that did not load.
  private(set) var failure: String?
  /// The page loads from localhost (not from Tailscale).
  private(set) var loadingLocal = false
  /// The URL that loads, until its page shows (it stays when it fails).
  private(set) var target: URL?
  @ObservationIgnored private var observations: [NSKeyValueObservation] = []

  override init() {
    let configuration = WKWebViewConfiguration()
    configuration.websiteDataStore = .default()
    webView = WKWebView(frame: .zero, configuration: configuration)
    super.init()
    webView.navigationDelegate = self
    webView.allowsBackForwardNavigationGestures = true
    #if DEBUG
      webView.isInspectable = true
    #endif
    observations = [
      webView.observe(\.url, options: [.initial, .new]) { [weak self] view, _ in
        MainActor.assumeIsolated { self?.url = view.url }
      },
      webView.observe(\.canGoBack, options: [.initial, .new]) { [weak self] view, _ in
        MainActor.assumeIsolated { self?.canGoBack = view.canGoBack }
      },
      webView.observe(\.canGoForward, options: [.initial, .new]) { [weak self] view, _ in
        MainActor.assumeIsolated { self?.canGoForward = view.canGoForward }
      },
      webView.observe(\.isLoading, options: [.initial, .new]) { [weak self] view, _ in
        MainActor.assumeIsolated { self?.loading = view.isLoading }
      },
    ]
  }

  func load(_ url: URL, local: Bool) {
    loadingLocal = local
    failure = nil
    target = url
    webView.load(URLRequest(url: url))
  }

  func webView(_ webView: WKWebView, didFailProvisionalNavigation navigation: WKNavigation!, withError error: any Error) {
    let error = error as NSError
    // A new load stopped this one: not a failure.
    if error.domain == NSURLErrorDomain, error.code == NSURLErrorCancelled { return }
    failure = error.localizedDescription
  }

  func webView(_ webView: WKWebView, didCommit navigation: WKNavigation!) {
    target = nil
    failure = nil
  }

  func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) {
    failure = nil
  }
}

private struct PreviewWebView: UIViewRepresentable {
  let browser: PreviewBrowser

  func makeUIView(context: Context) -> WKWebView { browser.webView }
  func updateUIView(_ view: WKWebView, context: Context) {}
}
