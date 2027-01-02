import SwiftUI

@main
struct SmithApp: App {
  @State private var app = AppModel()
  @UIApplicationDelegateAdaptor(AppDelegate.self) private var delegate

  init() {
    URLProtocol.registerClass(DemoServer.self)
    #if DEBUG
      KeyboardProbe.install()
    #endif
  }

  @AppStorage("appearance") private var theme = "system"

  private var appearance: ColorScheme? {
    switch theme {
    case "dark": .dark
    case "light": .light
    default: nil
    }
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
      .preferredColorScheme(appearance)
    }
  }
}
