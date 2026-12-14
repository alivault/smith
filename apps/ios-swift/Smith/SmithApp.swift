import SwiftUI

@main
struct SmithApp: App {
  @State private var app = AppModel()
  @UIApplicationDelegateAdaptor(AppDelegate.self) private var delegate

  init() {
    // The demo's images load with the shared session.
    URLProtocol.registerClass(DemoServer.self)
    #if DEBUG
      KeyboardProbe.install()
    #endif
  }

  private static var appearance: ColorScheme? {
    #if DEBUG
      switch UserDefaults.standard.string(forKey: "appearance") {
      case "dark": .dark
      case "light": .light
      default: nil
      }
    #else
      nil
    #endif
  }

  var body: some Scene {
    WindowGroup {
      Group {
        if let client = app.client, let machines = app.machines {
          MainView(machines: machines)
            .defaultAppStorage(AppDefaults.for(client))
            .id(client)
        } else {
          ConnectView()
        }
      }
      .environment(app)
      // For the screenshots: `-appearance dark` or `light` (one run takes
      // both, without a change of the simulator).
      .preferredColorScheme(Self.appearance)
    }
  }
}
