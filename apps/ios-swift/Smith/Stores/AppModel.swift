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

  /// Check a server and save it.
  func connect(_ input: String) async throws -> Health {
    guard let url = SmithClient.normalize(input) else {
      throw APIError(status: 0, message: "Enter a server address, for example http://127.0.0.1:3141.")
    }
    let candidate = SmithClient(base: url)
    let health = try await candidate.health()
    guard health.ok else { throw APIError(status: 0, message: "The server is not ready.") }
    defaults.set(url.absoluteString, forKey: Self.serverKey)
    self.health = health
    client = candidate
    return health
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
