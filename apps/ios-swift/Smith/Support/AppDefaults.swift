import Foundation

/// The defaults that hold a server's list state (folds, hidden projects,
/// open subagents) and the settings (`defaultAppStorage`). The demo has its
/// own domain, emptied when it starts, so it changes nothing of the real
/// servers or the settings: "the demo saves nothing".
nonisolated enum AppDefaults {
  static let demoSuite = "net.aliabbas.smith.demo"
  nonisolated(unsafe) static let demo = UserDefaults(suiteName: demoSuite) ?? .standard

  static func `for`(_ client: SmithClient?) -> UserDefaults {
    DemoServer.isDemo(client) ? demo : .standard
  }

  /// Empty the demo's domain (a new demo starts with the defaults).
  static func resetDemo() {
    demo.removePersistentDomain(forName: demoSuite)
  }
}
