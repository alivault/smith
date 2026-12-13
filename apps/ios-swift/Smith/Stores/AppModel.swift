import Foundation
import Observation

/// The saved server and this install's viewer contexts. The server keeps a
/// viewer context per client tab (its selected agent); the app uses one for
/// the agent list, one for each open conversation, and one for new agents.
@MainActor
@Observable
final class AppModel {
  private static let serverKey = "smith.server"
  private static let installKey = "smith.install"
  private static let recentsKey = "smith.recentServers"

  /// The servers this app connected to, newest first (at most 8).
  private(set) var recents: [RecentServer] = []

  private(set) var client: SmithClient?
  /// The agent lists of `client`'s machines and their streams. The app
  /// owns them, so a change of server (Change Server, Disconnect, Exit
  /// Demo) stops the old streams; a view that SwiftUI makes again does not
  /// make new ones.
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
      // The current server is a recent one too (also from before the list).
      if !recents.contains(where: { $0.url == url }) { remember(url, at: .distantPast) }
    }
    #if DEBUG
      // Checks of the Recent list: `-seedRecents url,url` remembers them.
      if let seed = defaults.string(forKey: "seedRecents") {
        for (index, value) in seed.split(separator: ",").enumerated().reversed() {
          if let url = URL(string: String(value)) { remember(url, at: .now.addingTimeInterval(-Double(index) * 60)) }
        }
      }
    #endif
    #if DEBUG
      // For screenshots and UI tests: `-server http://127.0.0.1:3263`.
      if let override = defaults.string(forKey: "server"), let url = SmithClient.normalize(override) {
        client = SmithClient(base: url)
      }
      // For screenshots: `-demo YES` opens the demo.
      if defaults.bool(forKey: "demo") { client = SmithClient(base: DemoServer.base) }
    #endif
    machines = client.map { MachinesStore(client: $0, listContext: listContext) }
  }

  /// Change the server: stop the old server's streams and notifications,
  /// and make the lists of the new one.
  private func setClient(_ next: SmithClient?) {
    guard next != client else { return }
    machines?.stop()
    machines?.onChange = nil
    Notifier.shared.onOpen = nil
    client = next
    machines = next.map { MachinesStore(client: $0, listContext: listContext) }
  }

  /// The built-in demo is open (`DemoServer`).
  var isDemo: Bool { DemoServer.isDemo(client) }

  /// Open the demo. It saves nothing: the saved server, the recent ones,
  /// and the settings stay as they are.
  func startDemo() {
    DemoWorld.reset()
    setClient(SmithClient(base: DemoServer.base))
    health = nil
  }

  /// Back to the Connect screen.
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

  /// Find the server for what the user typed: a short machine name or a
  /// Tailscale IP is looked up to its `.ts.net` name first, then each URL
  /// of `ServerAddress.candidates` is checked in order. The first that
  /// answers is the server (`use(_:health:)` saves it).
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

  /// Save the server that `probe` found, with its full URL, so the next
  /// launch needs no lookup.
  func use(_ url: URL, health: Health) {
    remember(url)
    defaults.set(url.absoluteString, forKey: Self.serverKey)
    self.health = health
    setClient(SmithClient(base: url))
  }

  /// Add a server to the recent ones, or move it to the top.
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
    // A server you forget stops its pushes to this iPhone.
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
    // The server you leave stops its pushes to this iPhone (as Forget).
    if let client, !isDemo { PushManager.shared.forget(hub: client.base) }
    defaults.removeObject(forKey: Self.serverKey)
    defaults.removeObject(forKey: "server")
    setClient(nil)
    health = nil
  }
}

/// A server the app connected to.
nonisolated struct RecentServer: Codable, Sendable, Hashable, Identifiable {
  var url: URL
  var lastConnected: Date
  var id: String { url.absoluteString }

  /// The first label of the host ("macbook-pro"); an IP address or
  /// localhost whole, with its port.
  var name: String {
    guard let host = url.host() else { return url.absoluteString }
    let isAddress = host == "localhost" || host.contains(":") || host.split(separator: ".").allSatisfy { Int($0) != nil }
    if isAddress { return url.port.map { "\(host):\($0)" } ?? host }
    return String(host.split(separator: ".").first ?? Substring(host))
  }
}
