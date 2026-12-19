import SwiftUI
import WebKit
import os

private let previewLog = Logger(subsystem: "net.aliabbas.smith", category: "forward")

/// The Preview of a dev server: a web view on `http://localhost:<port>`
/// of this iPhone, which `LocalForwarder` sends through the hub to the
/// server's machine, so cookies and OAuth callbacks bound to localhost
/// work. The listener lives while the tab shows and the app is in the
/// foreground. When the tunnel fails, the page loads from the hub's preview
/// listener (Tailscale), with a note.
struct DevServerPreview: View {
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

  init(server: DevServer, hub: SmithClient, dismiss: @escaping () -> Void) {
    self.dismiss = dismiss
    self.server = server
    self.hub = hub
    _forwarder = State(initialValue: LocalForwarder(hub: hub, machine: server.machineId, port: server.port))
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
      PreviewWebView(browser: browser)
        .ignoresSafeArea(edges: .bottom)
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
    ToolbarItem(placement: .principal) { address }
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
      Button("Open in Safari", icon: .openWeb) {
        Task {
          if let url = await ensureTailscale() {
            previewLog.notice("open in Safari \(url.absoluteString, privacy: .public)")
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
    async let tailscale: Void = refreshTailscale()
    if let port = await forwarder.start(), let url = URL(string: "http://localhost:\(port)\(server.path)") {
      browser.load(url, local: true)
    } else {
      _ = await tailscale
      await loadFromTailscale(note: "This \(UIDevice.current.model) could not listen on localhost. The page loads from Tailscale.")
    }
    _ = await tailscale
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
    return tailscaleURL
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

/// The web view and what the toolbar shows of it.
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
