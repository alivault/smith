import CoreGraphics
import Foundation

/// A page of the agent's browser (server `services/browser.ts`,
/// `BrowserTab`): in the agent's extension state (`browser.tabs`) and in
/// the live view's `state` events.
nonisolated struct BrowserTab: Decodable, Sendable, Hashable, Identifiable {
  var id: String
  var url: String
  var title: String
  /// A small icon as a `data:image/…` URL.
  var favicon: String?

  private enum CodingKeys: String, CodingKey { case id, url, title, favicon }

  init(id: String, url: String, title: String, favicon: String? = nil) {
    self.id = id
    self.url = url
    self.title = title
    self.favicon = favicon
  }

  init(from decoder: any Decoder) throws {
    let c = try decoder.container(keyedBy: CodingKeys.self)
    id = try c.decode(String.self, forKey: .id)
    url = (try? c.decodeIfPresent(String.self, forKey: .url)) ?? ""
    title = (try? c.decodeIfPresent(String.self, forKey: .title)) ?? ""
    favicon = try? c.decodeIfPresent(String.self, forKey: .favicon)
  }

  /// The host ("example.com"), or the URL when it has none.
  var host: String { URL(string: url)?.host() ?? url }
  /// The title, else the host.
  var displayTitle: String { title.isEmpty ? (host.isEmpty ? "New Page" : host) : title }

  /// The icon's image bytes (only `data:image/…;base64,` URLs, as the web).
  var faviconData: Data? {
    guard let favicon, favicon.hasPrefix("data:image/"), let comma = favicon.firstIndex(of: ",") else { return nil }
    let meta = favicon[..<comma]
    let payload = String(favicon[favicon.index(after: comma)...])
    if meta.hasSuffix(";base64") { return Data(base64Encoded: payload) }
    return payload.removingPercentEncoding.map { Data($0.utf8) }
  }

  /// A public web page, which Safari can open too: not localhost, a
  /// private address, or a `.local` name.
  var isPublicWeb: Bool {
    guard let url = URL(string: url), let scheme = url.scheme?.lowercased(), scheme == "http" || scheme == "https",
      let host = url.host()?.lowercased(), !host.isEmpty
    else { return false }
    if host == "localhost" || host.hasSuffix(".localhost") || host.hasSuffix(".local") || host.hasSuffix(".internal") {
      return false
    }
    if host == "::1" || host.hasPrefix("[") || host.contains(":") { return false }
    let parts = host.split(separator: ".").compactMap { Int($0) }
    if parts.count == 4 {
      if parts[0] == 127 || parts[0] == 10 || parts[0] == 0 { return false }
      if parts[0] == 192 && parts[1] == 168 { return false }
      if parts[0] == 172 && (16...31).contains(parts[1]) { return false }
      if parts[0] == 169 && parts[1] == 254 { return false }
      if parts[0] == 100 && (64...127).contains(parts[1]) { return false }
    }
    return true
  }
}

/// The browser part of the agent's extension state (`browser`).
nonisolated struct AgentBrowserState: Decodable, Sendable, Equatable {
  var tabs: [BrowserTab] = []
  var active: String?

  private enum CodingKeys: String, CodingKey { case tabs, active }

  init(tabs: [BrowserTab] = [], active: String? = nil) {
    self.tabs = tabs
    self.active = active
  }

  init(from decoder: any Decoder) throws {
    let c = try decoder.container(keyedBy: CodingKeys.self)
    tabs = ((try? c.decodeIfPresent([Lenient<BrowserTab>].self, forKey: .tabs)) ?? []).compactMap(\.value)
    active = try? c.decodeIfPresent(String.self, forKey: .active)
  }

  /// The shown page: the active one, else the first (as the web).
  var activeTab: BrowserTab? { tabs.first { $0.id == active } ?? tabs.first }
}

/// A question that waits (the extension state's `questions`). A browser
/// handoff has `browser: true`: the agent waits until the user did
/// something in its browser.
nonisolated struct PendingQuestion: Decodable, Sendable, Equatable, Identifiable {
  var id: String
  var prompt: String
  var browser: Bool

  private enum CodingKeys: String, CodingKey { case id, prompt, browser }

  init(id: String, prompt: String, browser: Bool) {
    self.id = id
    self.prompt = prompt
    self.browser = browser
  }

  init(from decoder: any Decoder) throws {
    let c = try decoder.container(keyedBy: CodingKeys.self)
    id = try c.decode(String.self, forKey: .id)
    prompt = (try? c.decodeIfPresent(String.self, forKey: .prompt)) ?? ""
    browser = (try? c.decodeIfPresent(Bool.self, forKey: .browser)) ?? false
  }
}

/// A handoff of the live view (`state.handoff`): the question to answer
/// and what the user should do.
nonisolated struct BrowserHandoff: Decodable, Sendable, Equatable {
  var questionId: String
  var reason: String
}

/// The live view's `state` event (server `services/browser-view.ts`).
nonisolated struct BrowserViewState: Decodable, Sendable, Equatable {
  var open: Bool
  var tabs: [BrowserTab]
  var active: String?
  var handoff: BrowserHandoff?
  var fileChooser: FileChooser?
  var userTab: UserTab?

  nonisolated struct FileChooser: Decodable, Sendable, Equatable { var multiple: Bool? }
  nonisolated struct UserTab: Decodable, Sendable, Equatable {
    var title: String?
    var url: String?
  }

  var activeTab: BrowserTab? { tabs.first { $0.id == active } }
}

/// A request to show the live view: on a page, and whether it is for a
/// handoff (then it goes back after the answer).
nonisolated struct BrowserRequest: Identifiable, Hashable, Sendable {
  var id = UUID()
  /// The page to show (it becomes the active one); nil: the active page.
  var tabId: String?
  var handoff = false
}

/// The mapping between the frame on screen and the page.
nonisolated enum BrowserGeometry {
  /// The page point (CSS pixels, rounded) of a point in the shown image,
  /// as the web's `pagePoint`. Nil outside the image.
  static func pagePoint(_ point: CGPoint, imageSize: CGSize, pageSize: CGSize) -> CGPoint? {
    guard imageSize.width > 0, imageSize.height > 0, pageSize.width > 0, pageSize.height > 0,
      point.x >= 0, point.y >= 0, point.x <= imageSize.width, point.y <= imageSize.height
    else { return nil }
    return CGPoint(
      x: (point.x / imageSize.width * pageSize.width).rounded(),
      y: (point.y / imageSize.height * pageSize.height).rounded())
  }

  /// The image's size fitted to a width, with the page's aspect ratio.
  static func fitted(width: CGFloat, pageSize: CGSize) -> CGSize {
    guard pageSize.width > 0 else { return .zero }
    return CGSize(width: width, height: width * pageSize.height / pageSize.width)
  }
}

extension SmithClient {
  /// The WebSocket of the agent's live browser view (`/api/browser/ws`),
  /// routed to the agent's machine like the other requests.
  func browserSocketURL(context: String, agent: String) -> URL? {
    var components = URLComponents(url: url("/api/browser/ws", [("context", context), ("agent", agent)]), resolvingAgainstBaseURL: false)
    let secure = components?.scheme == "https"
    components?.scheme = secure ? "wss" : "ws"
    return components?.url
  }
}
