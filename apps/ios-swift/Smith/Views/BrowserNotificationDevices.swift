import SwiftUI

/// Push subscriptions registered in browsers, independent of APNs registrations.
struct BrowserNotificationDevices: View {
  let client: SmithClient

  private struct Device: Decodable {
    let endpoint: String
    let label, origin: String?
    let addedAt: Double
  }
  private struct ListResponse: Decodable { let devices: [Device] }
  @State private var request = SettingsRequest<ListResponse>()
  @State private var selected: Device?

  var body: some View {
    Form {
      request.status(retry: load)
      if let result = request.value {
        if result.devices.isEmpty { Text("No browsers get push notifications.").foregroundStyle(.secondary) }
        ForEach(result.devices, id: \.endpoint) { device in
          VStack(alignment: .leading) {
            Text(device.label ?? "Browser")
            if let origin = device.origin { Text(origin).font(.footnote) }
            let date = Date(timeIntervalSince1970: device.addedAt / 1000)
            Text("Added \(date.formatted(date: .abbreviated, time: .shortened))")
              .font(.footnote).foregroundStyle(.secondary)
            Button("Remove Device", role: .destructive) { selected = device }
          }
        }
      }
    }
    .navigationTitle("Browser Devices")
    .disabled(request.busy)
    .task { await load() }
    .refreshable { await load() }
    .alert(
      "Stop notifications to \(selected?.label ?? "this browser")?",
      isPresented: Binding(get: { selected != nil }, set: { if !$0 { selected = nil } }), presenting: selected
    ) { device in
      Button("Remove Device", role: .destructive) {
        Task {
          await request.run {
            try await client.post("/api/push/unsubscribe", ["endpoint": .string(device.endpoint)])
            return try await client.get("/api/push/devices")
          }
        }
      }
      Button("Cancel", role: .cancel) {}
    }
  }

  private func load() async { await request.run { try await client.get("/api/push/devices") } }
}
