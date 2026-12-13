import Foundation
import OSLog
import UIKit

let browserLog = Logger(subsystem: "net.aliabbas.smith.native", category: "browser")

/// The live view of an agent's browser: the WebSocket `/api/browser/ws`
/// (server `services/browser-view.ts`). It gets `state` (the pages, the
/// active one, a handoff) and `frame` (a JPEG of the active page, with the
/// page's size in CSS pixels) events, and it sends the user's input. It
/// connects again 1.5 s after a drop, as the web does. `stop()` closes it:
/// the server stops its screencast then.
@MainActor
@Observable
final class BrowserSession {
  private(set) var state: BrowserViewState?
  private(set) var frame: UIImage?
  /// The page's size in CSS pixels, for the mapping of input.
  private(set) var pageSize: CGSize = .zero
  private(set) var error: String?
  private(set) var connected = false
  /// Frames at most this often (0: each one), for a thumbnail.
  @ObservationIgnored var minFrameInterval: TimeInterval = 0

  @ObservationIgnored private let url: URL?
  @ObservationIgnored private var task: URLSessionWebSocketTask?
  @ObservationIgnored private var loop: Task<Void, Never>?
  @ObservationIgnored private var running = false
  @ObservationIgnored private var lastFrameAt = Date.distantPast
  /// Sent once the socket is open (a switch to the page that was asked).
  @ObservationIgnored private var onOpen: [[String: Any]] = []

  init(client: SmithClient, context: String, agent: String) {
    url = client.browserSocketURL(context: context, agent: agent)
  }

  static let reconnectDelay: Duration = .milliseconds(1500)

  func start() {
    guard !running, let url else { return }
    running = true
    loop = Task { [weak self] in
      while !Task.isCancelled {
        guard let self, self.running else { return }
        await self.run(url)
        guard !Task.isCancelled, self.running else { return }
        try? await Task.sleep(for: Self.reconnectDelay)
      }
    }
  }

  func stop() {
    running = false
    loop?.cancel()
    loop = nil
    task?.cancel(with: .goingAway, reason: nil)
    task = nil
    connected = false
  }

  /// The page to show once the first state comes: switched to only when
  /// the browser is open and has it (a closed browser answered "No tab").
  var wantedTab: String?

  /// Send a message once the socket is open (or now when it is).
  func sendWhenOpen(_ message: [String: Any]) {
    if connected { send(message) } else { onOpen.append(message) }
  }

  private func run(_ url: URL) async {
    let socket = URLSession.shared.webSocketTask(with: url)
    socket.maximumMessageSize = 16 * 1024 * 1024
    task = socket
    socket.resume()
    browserLog.debug("connect \(url.path(), privacy: .public)")
    var opened = false
    while !Task.isCancelled {
      let message: URLSessionWebSocketTask.Message
      do {
        message = try await socket.receive()
      } catch {
        browserLog.debug("closed: \(error.localizedDescription, privacy: .public)")
        break
      }
      if !opened {
        opened = true
        connected = true
        for pending in onOpen { send(pending) }
        onOpen = []
      }
      let data: Data
      switch message {
      case .string(let text): data = Data(text.utf8)
      case .data(let bytes): data = bytes
      @unknown default: continue
      }
      await handle(data)
    }
    connected = false
    if task === socket { task = nil }
  }

  private nonisolated struct Head: Decodable {
    var type: String
    var data: String?
    var width: Double?
    var height: Double?
    var error: String?
  }

  private func handle(_ data: Data) async {
    guard let head = try? JSONDecoder().decode(Head.self, from: data) else { return }
    switch head.type {
    case "state":
      guard let value = try? JSONDecoder().decode(BrowserViewState.self, from: data) else { return }
      if value != state { state = value }
      error = nil
      if let tab = wantedTab {
        wantedTab = nil
        if value.open, value.active != tab, value.tabs.contains(where: { $0.id == tab }) { switchTab(tab) }
      }
      if !value.open { frame = nil }
    case "frame":
      guard let base64 = head.data, let width = head.width, let height = head.height else { return }
      if minFrameInterval > 0 && Date.now.timeIntervalSince(lastFrameAt) < minFrameInterval { return }
      lastFrameAt = .now
      // Decoded off the main thread: frames come fast.
      let image = await Task.detached(priority: .userInitiated) { () -> UIImage? in
        guard let bytes = Data(base64Encoded: base64), let image = UIImage(data: bytes) else { return nil }
        return image.preparingForDisplay() ?? image
      }.value
      guard let image else { return }
      frame = image
      pageSize = CGSize(width: width, height: height)
    case "error":
      error = head.error
    default:
      break
    }
  }

  // MARK: - Input (server `BrowserViewInput`)

  func send(_ message: [String: Any]) {
    guard let task, connected, let data = try? JSONSerialization.data(withJSONObject: message),
      let text = String(data: data, encoding: .utf8)
    else { return }
    task.send(.string(text)) { error in
      if let error { browserLog.debug("send failed: \(error.localizedDescription, privacy: .public)") }
    }
  }

  /// A tap: a move, a down, and an up at the page point, as the web's tap.
  func click(_ point: CGPoint) {
    let x = Int(point.x)
    let y = Int(point.y)
    send(["type": "mouse", "action": "down", "x": x, "y": y])
    send(["type": "mouse", "action": "up", "x": x, "y": y])
  }

  func wheel(at point: CGPoint, dx: CGFloat, dy: CGFloat) {
    send(["type": "wheel", "x": Int(point.x), "y": Int(point.y), "dx": Double(dx), "dy": Double(dy)])
  }

  func text(_ text: String) { send(["type": "text", "text": text]) }
  /// A key as Playwright names it ("Enter", "ArrowLeft").
  func key(_ key: String) { send(["type": "key", "key": key]) }
  func navigate(_ url: String) { send(["type": "navigate", "url": url]) }
  func back() { send(["type": "back"]) }
  func forward() { send(["type": "forward"]) }
  func reload() { send(["type": "reload"]) }
  func switchTab(_ id: String) { send(["type": "switch_tab", "id": id]) }
  func closeTab(_ id: String) { send(["type": "close_tab", "id": id]) }
  /// Open the closed browser again, with its pages.
  func reopen() { send(["type": "start"]) }
}
