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

  private(set) var client: SmithClient?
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
    if let saved = defaults.string(forKey: Self.serverKey), let url = URL(string: saved) {
      client = SmithClient(base: url)
    }
    // For screenshots and UI tests: `-server http://127.0.0.1:3263`.
    if let override = defaults.string(forKey: "server"), let url = SmithClient.normalize(override) {
      client = SmithClient(base: url)
    }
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
    defaults.set(url.absoluteString, forKey: Self.serverKey)
    self.health = health
    client = SmithClient(base: url)
  }

  func refreshHealth() async {
    guard let client else { return }
    health = try? await client.health()
  }

  func disconnect() {
    defaults.removeObject(forKey: Self.serverKey)
    defaults.removeObject(forKey: "server")
    client = nil
    health = nil
  }
}
