import Foundation
import Security

/// Device grants are independent of the extension's own pairing with Smith.
nonisolated struct RemoteTabs: Sendable {
  struct Browser: Decodable, Identifiable, Sendable {
    let id, name: String
    let connected: Bool
    let remoteTabs: Bool?
    var available: Bool { connected && remoteTabs == true }
  }

  struct Listing: Decodable, Sendable {
    struct Request: Decodable, Sendable {
      let machineId, agentId, title, reason: String
      let at: Int64
    }
    struct Tab: Decodable, Identifiable, Sendable {
      let id, title, origin: String

      // Untitled pages can use the URL itself as the tab title.
      var displayTitle: String {
        if title.isEmpty { return "Untitled" }
        if title.lowercased().hasPrefix("https://") || title.lowercased().hasPrefix("http://") {
          return String(title.prefix { $0 != "?" && $0 != "#" })
        }
        return title
      }
    }
    let request: Request
    let tabs: [Tab]
  }

  let client: SmithClient
  let agentId: String
  private let path = "/api/browser/extensions"

  init(client: SmithClient, agentId: String) {
    self.client = client
    self.agentId = agentId.hasPrefix("smith:") ? String(agentId.dropFirst(6)) : agentId
  }

  private func origin() throws -> String {
    let url = client.base
    guard let host = url.host()?.lowercased(), !host.isEmpty,
      let scheme = url.scheme?.lowercased(), url.user == nil, url.password == nil,
      url.query == nil, url.fragment == nil,
      scheme == "https" || (scheme == "http" && ["localhost", "127.0.0.1", "[::1]"].contains(host))
    else { throw APIError(status: 0, message: "Connect to Smith over HTTPS to share tabs remotely.") }
    let port = url.port ?? (scheme == "https" ? 443 : 80)
    return "\(scheme)://\(host):\(port)"
  }

  private func grant(_ id: String) throws -> DeviceGrant {
    DeviceGrant(origin: try origin(), id: id)
  }

  func browsers() async throws -> [Browser] {
    struct Status: Decodable { let extensions: [Browser] }
    _ = try origin()
    let status: Status = try await send(URLRequest(url: client.url(path)))
    return status.extensions
  }

  func paired(_ id: String) throws -> Bool { try grant(id).token() != nil }
  func forget(_ id: String) throws { try grant(id).delete() }

  private struct Body: Encodable {
    let action, extensionId, token: String
    var code, machineId, agentId, tabId: String?
    var at: Int64?
  }
  private struct Success: Decodable { let ok: Bool }

  func pair(_ id: String, code: String) async throws {
    let device = try grant(id)
    guard try device.token() == nil else {
      throw APIError(status: 0, message: "Already paired. Refresh to see tabs.")
    }
    var bytes = [UInt8](repeating: 0, count: 32)
    guard SecRandomCopyBytes(kSecRandomDefault, bytes.count, &bytes) == errSecSuccess else {
      throw APIError(status: 0, message: "Could not create a device token. Try again.")
    }
    let token = bytes.map { String(format: "%02x", $0) }.joined()
    let _: Success = try await post(Body(action: "pair", extensionId: id, token: token, code: code))
    try device.store(token)
  }

  private func authenticated(_ action: String, _ id: String) throws -> Body {
    guard let token = try grant(id).token() else {
      throw APIError(status: 0, message: "Pair this device first.")
    }
    return Body(action: action, extensionId: id, token: token, machineId: client.machine, agentId: agentId)
  }

  func list(_ id: String) async throws -> Listing {
    let listing: Listing = try await post(authenticated("list", id))
    guard listing.request.machineId == client.machine, listing.request.agentId == agentId else {
      throw APIError(status: 0, message: "The request no longer matches this agent. Refresh and try again.")
    }
    return listing
  }

  func share(_ id: String, listing: Listing, tab: Listing.Tab) async throws {
    var body = try authenticated("share", id)
    body.at = listing.request.at
    body.tabId = tab.id
    let _: Success = try await post(body)
  }

  private func post<T: Decodable>(_ body: Body) async throws -> T {
    var request = URLRequest(url: client.url(path + "/remote"))
    request.httpMethod = "POST"
    request.setValue("application/json", forHTTPHeaderField: "Content-Type")
    request.httpBody = try JSONEncoder().encode(body)
    return try await send(request)
  }

  // A 307 or 308 could otherwise forward the code or token in the request body.
  private final class NoRedirect: NSObject, URLSessionTaskDelegate {
    func urlSession(
      _ session: URLSession, task: URLSessionTask, willPerformHTTPRedirection response: HTTPURLResponse,
      newRequest request: URLRequest, completionHandler: @escaping @Sendable (URLRequest?) -> Void
    ) { completionHandler(nil) }
  }

  private static let session: URLSession = {
    let config = URLSessionConfiguration.ephemeral
    config.urlCache = nil
    config.timeoutIntervalForRequest = 30
    return URLSession(configuration: config, delegate: NoRedirect(), delegateQueue: nil)
  }()

  private struct Reply: Decodable { let ok: Bool?; let error, message: String? }

  private func send<T: Decodable>(_ request: URLRequest) async throws -> T {
    let (data, response) = try await Self.session.data(for: request)
    let status = (response as? HTTPURLResponse)?.statusCode ?? 0
    let reply = try? JSONDecoder().decode(Reply.self, from: data)
    guard (200..<300).contains(status), request.httpMethod != "POST" || reply?.ok == true,
      let result = try? JSONDecoder().decode(T.self, from: data)
    else {
      throw APIError(status: status, message: reply?.error ?? reply?.message ?? "Unexpected Smith response (HTTP \(status)).")
    }
    return result
  }
}

private nonisolated struct DeviceGrant {
  let origin, id: String
  private var query: [String: Any] {
    [
      kSecClass as String: kSecClassGenericPassword,
      kSecAttrService as String: "net.aliabbas.smith.remote-tabs:\(origin)",
      kSecAttrAccount as String: id,
      kSecAttrSynchronizable as String: false,
    ]
  }
  private var failure: APIError {
    APIError(status: 0, message: "Could not access the pairing in Keychain. Unlock this device and try again.")
  }

  func token() throws -> String? {
    var lookup = query
    lookup[kSecReturnData as String] = true
    var result: CFTypeRef?
    let status = SecItemCopyMatching(lookup as CFDictionary, &result)
    if status == errSecItemNotFound { return nil }
    guard status == errSecSuccess, let data = result as? Data else { throw failure }
    return String(decoding: data, as: UTF8.self)
  }

  func store(_ token: String) throws {
    var item = query
    item[kSecAttrAccessible as String] = kSecAttrAccessibleWhenUnlockedThisDeviceOnly
    item[kSecValueData as String] = Data(token.utf8)
    guard SecItemAdd(item as CFDictionary, nil) == errSecSuccess else { throw failure }
  }

  func delete() throws {
    let status = SecItemDelete(query as CFDictionary)
    guard status == errSecSuccess || status == errSecItemNotFound else { throw failure }
  }
}
