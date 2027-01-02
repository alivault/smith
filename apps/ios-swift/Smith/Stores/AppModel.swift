import Foundation
import Observation

@MainActor
@Observable
final class AppModel {
  private static let serverKey = "smith.server"
  private static let installKey = "smith.install"
  private static let recentsKey = "smith.recentServers"

  private(set) var recents: [RecentServer] = []

  private(set) var client: SmithClient?
  private(set) var machines: MachinesStore?
  private(set) var health: Health?
  let installId: String

  @ObservationIgnored let defaults: UserDefaults

  init(defaults: UserDefaults = .standard) {
    self.defaults = defaults
    if let id = defaults.string(forKey: Self.installKey) {
      installId = id
    } else {
      let id = String(UUID().uuidString.lowercased().prefix(8))
      defaults.set(id, forKey: Self.installKey)
      installId = id
    }
    if let data = defaults.data(forKey: Self.recentsKey),
      let saved = try? JSONDecoder().decode([RecentServer].self, from: data)
    {
      recents = saved
    }
    if let saved = defaults.string(forKey: Self.serverKey), let url = URL(string: saved) {
      client = SmithClient(base: url)
      if !recents.contains(where: { $0.url == url }) { remember(url, at: .distantPast) }
    }
    #if DEBUG
      if let seed = defaults.string(forKey: "seedRecents") {
        for (index, value) in seed.split(separator: ",").enumerated().reversed() {
          if let url = URL(string: String(value)) { remember(url, at: .now.addingTimeInterval(-Double(index) * 60)) }
        }
      }
    #endif
    #if DEBUG
      if let override = defaults.string(forKey: "server"), let url = SmithClient.normalize(override) {
        client = SmithClient(base: url)
      }
      if defaults.bool(forKey: "demo") { client = SmithClient(base: DemoServer.base) }
    #endif
    machines = client.map { MachinesStore(client: $0, listContext: listContext) }
  }

  private func setClient(_ next: SmithClient?) {
    guard next != client else { return }
    machines?.stop()
    machines?.onNotice = nil
    Notifier.shared.onOpen = nil
    client = next
    machines = next.map { MachinesStore(client: $0, listContext: listContext) }
  }

  var isDemo: Bool { DemoServer.isDemo(client) }

  func startDemo() {
    DemoWorld.reset()
    setClient(SmithClient(base: DemoServer.base))
    health = nil
  }

  func exitDemo() {
    setClient(nil)
    health = nil
    DemoWorld.reset()
  }

  var listContext: String { "iosn-\(installId)-list" }
  var newAgentContext: String { "iosn-\(installId)-new" }
  func context(for agentPath: String) -> String {
    "iosn-\(installId)-" + agentPath.replacingOccurrences(of: "smith:", with: "")
  }

  func probe(_ input: String, trying: (URL) -> Void = { _ in }) async throws -> (URL, Health) {
    var canonical: String?
    if ServerAddress.needsLookup(input), let host = ServerAddress.bareHost(input) {
      canonical = await ServerAddress.canonicalName(host)
    }
    let candidates = ServerAddress.candidates(input, canonical: canonical)
    guard !candidates.isEmpty else {
      throw APIError(status: 0, message: "Enter a server address, for example http://127.0.0.1:3141.")
    }
    var lastError: Error?
    for url in candidates {
      trying(url)
      do {
        let health = try await SmithClient(base: url).health()
        if health.ok { return (url, health) }
        lastError = APIError(status: 0, message: "The server is not ready.")
      } catch {
        lastError = error
      }
    }
    if ServerAddress.needsLookup(input), let host = ServerAddress.bareHost(input) {
      throw APIError(
        status: 0,
        message:
          "Could not reach \(host). With Tailscale, use the full name, for example \(host).<tailnet>.ts.net, and check that Smith runs there with Tailscale Serve."
      )
    }
    throw lastError ?? APIError(status: 0, message: "Could not reach the server.")
  }

  func use(_ url: URL, health: Health) {
    remember(url)
    defaults.set(url.absoluteString, forKey: Self.serverKey)
    self.health = health
    setClient(SmithClient(base: url))
  }

  func remember(_ url: URL, at date: Date = .now) {
    recents.removeAll { $0.url == url }
    recents.insert(RecentServer(url: url, lastConnected: date), at: 0)
    recents.sort { $0.lastConnected > $1.lastConnected }
    if recents.count > 8 { recents = Array(recents.prefix(8)) }
    saveRecents()
  }

  func forget(_ server: RecentServer) {
    recents.removeAll { $0.url == server.url }
    saveRecents()
    PushManager.shared.forget(hub: server.url)
  }

  private func saveRecents() {
    if let data = try? JSONEncoder().encode(recents) { defaults.set(data, forKey: Self.recentsKey) }
  }

  func refreshHealth() async {
    guard let client else { return }
    health = try? await client.health()
  }

  func disconnect() {
    if let client, !isDemo { PushManager.shared.forget(hub: client.base) }
    defaults.removeObject(forKey: Self.serverKey)
    defaults.removeObject(forKey: "server")
    setClient(nil)
    health = nil
  }
}

nonisolated struct RecentServer: Codable, Sendable, Hashable, Identifiable {
  var url: URL
  var lastConnected: Date
  var id: String { url.absoluteString }

  var name: String {
    guard let host = url.host() else { return url.absoluteString }
    let isAddress = host == "localhost" || host.contains(":") || host.split(separator: ".").allSatisfy { Int($0) != nil }
    if isAddress { return url.port.map { "\(host):\($0)" } ?? host }
    return String(host.split(separator: ".").first ?? Substring(host))
  }
}
