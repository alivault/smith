import SwiftUI

@main
struct SmithApp: App {
  @State private var app = AppModel()

  var body: some Scene {
    WindowGroup {
      Group {
        if let client = app.client {
          MainView(client: client, listContext: app.listContext)
            .id(client)
        } else {
          ConnectView()
        }
      }
      .environment(app)
    }
  }
}
