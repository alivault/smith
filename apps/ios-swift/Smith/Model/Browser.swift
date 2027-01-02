import CoreGraphics
import Foundation

nonisolated struct BrowserTab: Decodable, Sendable, Hashable, Identifiable {
  var id: String
  var url: String
  var title: String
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

  var host: String { URL(string: url)?.host() ?? url }
  var displayTitle: String { title.isEmpty ? (host.isEmpty ? "New Page" : host) : title }

  var faviconData: Data? {
    guard let favicon, favicon.hasPrefix("data:image/"), let comma = favicon.firstIndex(of: ",") else { return nil }
    let meta = favicon[..<comma]
    let payload = String(favicon[favicon.index(after: comma)...])
    if meta.hasSuffix(";base64") { return Data(base64Encoded: payload) }
    return payload.removingPercentEncoding.map { Data($0.utf8) }
  }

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

  var activeTab: BrowserTab? { tabs.first { $0.id == active } ?? tabs.first }
}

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

nonisolated struct BrowserHandoff: Decodable, Sendable, Equatable {
  var questionId: String
  var reason: String
}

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

nonisolated struct BrowserRequest: Identifiable, Hashable, Sendable {
  var id = UUID()
  var tabId: String?
  var handoff = false
}

nonisolated enum BrowserGeometry {
  static func pagePoint(_ point: CGPoint, imageSize: CGSize, pageSize: CGSize) -> CGPoint? {
    guard imageSize.width > 0, imageSize.height > 0, pageSize.width > 0, pageSize.height > 0,
      point.x >= 0, point.y >= 0, point.x <= imageSize.width, point.y <= imageSize.height
    else { return nil }
    return CGPoint(
      x: (point.x / imageSize.width * pageSize.width).rounded(),
      y: (point.y / imageSize.height * pageSize.height).rounded())
  }

  static func fitted(width: CGFloat, pageSize: CGSize) -> CGSize {
    guard pageSize.width > 0 else { return .zero }
    return CGSize(width: width, height: width * pageSize.height / pageSize.width)
  }
}

extension SmithClient {
  func browserSocketURL(context: String, agent: String) -> URL? {
    var components = URLComponents(url: url("/api/browser/ws", [("context", context), ("agent", agent)]), resolvingAgainstBaseURL: false)
    let secure = components?.scheme == "https"
    components?.scheme = secure ? "wss" : "ws"
    return components?.url
  }
}
