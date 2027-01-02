import Foundation

nonisolated enum AppDefaults {
  static let demoSuite = "net.aliabbas.smith.demo"
  nonisolated(unsafe) static let demo = UserDefaults(suiteName: demoSuite) ?? .standard

  static func `for`(_ client: SmithClient?) -> UserDefaults {
    DemoServer.isDemo(client) ? demo : .standard
  }

  static func resetDemo() {
    demo.removePersistentDomain(forName: demoSuite)
  }
}
