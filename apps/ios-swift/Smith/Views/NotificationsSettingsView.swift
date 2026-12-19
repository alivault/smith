import SwiftUI
import UserNotifications

/// Settings → Notifications: push from the hub to this iPhone (APNs), the
/// hub's key, when the hub notifies (the web's Settings → Notifications,
/// `agent-settings.tsx`), a test, and the hub's iOS devices.
struct NotificationsSettingsView: View {
  let client: SmithClient
  @Environment(\.openURL) private var openURL
  @Environment(\.scenePhase) private var scenePhase
  private var push = PushManager.shared

  @State private var hub: HubSettings?
  @State private var saving = false
  @State private var presence: Presence?

  private struct Presence: Decodable {
    let active: Int
    let lastActiveAt: Double?
    var summary: String {
      if active > 0 { return "A computer is active now." }
      guard let lastActiveAt, lastActiveAt > 0 else { return "No computer active." }
      let date = Date(timeIntervalSince1970: lastActiveAt / 1000)
      return "No computer active. Last active \(date.formatted(date: .abbreviated, time: .shortened))."
    }
  }
  @State private var hubError: String?
  @State private var testing = false
  @State private var testResult: (text: String, failed: Bool)?
  @State private var removing: PushManager.Device?

  init(client: SmithClient) { self.client = client }

  /// The hub's `notifyTurnDone` and `notifyNeedsInput`
  /// (`/api/settings/agent`): they apply to every channel.
  struct HubSettings: Decodable, Equatable {
    var notifyTurnDone: Bool?
    var notifyNeedsInput: Bool?
    var silencePhoneAtComputer: Bool?
  }

  private var allowed: Bool { push.authorization == .authorized || push.authorization == .provisional }

  var body: some View {
    Form {
      thisDevice
      hubKey
      notifyWhen
      test
      devices
      Section { NavigationLink("Browser Devices") { BrowserNotificationDevices(client: client) } }
    }
    .navigationTitle("Notifications")
    .navigationBarTitleDisplayMode(.inline)
    .scrollEdgeEffectStyle(.soft, for: .all)
    .task {
      await push.refreshAuthorization()
      await push.refresh()
      await loadHub()
    }
    .refreshable {
      await push.refresh()
      await loadHub()
    }
    .task(id: scenePhase) {
      while scenePhase == .active && !Task.isCancelled {
        presence = try? await client.get("/api/presence")
        try? await Task.sleep(for: .seconds(15))
      }
    }
    .onChange(of: scenePhase) { _, phase in
      // Back from the system's Settings.
      if phase == .active { Task { await push.resume() } }
    }
    .confirmationDialog(
      removing.map { "Stop notifications to \($0.label ?? "this device")?" } ?? "",
      isPresented: Binding(get: { removing != nil }, set: { if !$0 { removing = nil } }),
      titleVisibility: .visible, presenting: removing
    ) { device in
      Button("Remove Device", role: .destructive) {
        Task {
          do { try await push.remove(device) } catch { testResult = (error.localizedDescription, true) }
        }
      }
    } message: { _ in
      Text("The hub stops sending push notifications to it. The Smith app on it registers again when it opens.")
    }
  }

  // MARK: - Sections

  private var thisDevice: some View {
    Section {
      if push.authorization == .denied {
        LabeledContent("Allow Notifications", value: "Off")
        Button("Turn On in Settings") {
          if let url = URL(string: UIApplication.openNotificationSettingsURLString) { openURL(url) }
        }
      } else {
        Toggle(
          "Allow Notifications",
          isOn: Binding(get: { push.enabled && allowed }, set: { on in Task { await push.setEnabled(on) } }))
      }
      NavigationLink {
        SoundPicker()
      } label: {
        LabeledContent("Sound", value: push.sound.title)
      }
      .accessibilityIdentifier("push-sound")
      LabeledContent("Status") {
        Text(statusText)
          .multilineTextAlignment(.trailing)
      }
      .accessibilityIdentifier("push-status")
    } header: {
      Text("This \(UIDevice.current.model)")
    } footer: {
      if let error = push.error {
        Text(error).foregroundStyle(.red)
      } else if push.authorization == .denied {
        Text("Notifications for Smith are off in the system's Settings.")
      } else {
        Text("Get a notification when an agent finishes its turn or asks a question, also when Smith is closed.")
      }
    }
  }

  private var statusText: String {
    guard push.enabled, allowed else { return "Off" }
    guard let registration = push.registration, registration.hub == client.base, push.token != nil else {
      return push.token == nil ? "Registering…" : "Not registered"
    }
    let environment = registration.environment == "development" ? "Development" : "Production"
    return "Registered with \(client.base.host() ?? client.base.absoluteString) · \(environment)"
  }

  private var hubKey: some View {
    Section {
      LabeledContent("APNs Key") {
        if let status = push.status {
          if status.configured {
            Text("Ready (key \(status.keyId ?? "?"))")
          } else {
            Text("Not Set").foregroundStyle(.red)
          }
        } else {
          SmithSpinner(size: .md)
        }
      }
      .accessibilityIdentifier("push-key")
    } header: {
      Text("Hub")
    } footer: {
      if let status = push.status, !status.configured {
        Text(
          "\(status.error.map { "\($0). " } ?? "")The hub has no APNs key. Run `smith push apns` on the hub."
        )
      }
    }
  }

  private var notifyWhen: some View {
    Section {
      Toggle("An Agent Finishes Its Turn", isOn: hubBinding(\.notifyTurnDone, key: "notifyTurnDone"))
      Toggle("An Agent Asks a Question", isOn: hubBinding(\.notifyNeedsInput, key: "notifyNeedsInput"))
      if hub?.silencePhoneAtComputer != nil {
        Toggle("Silence Phone While Active at Computer",
          isOn: hubBinding(\.silencePhoneAtComputer, key: "silencePhoneAtComputer"))
      }
    } header: {
      Text("Notify When")
    } footer: {
      if let hubError {
        Text(hubError).foregroundStyle(.red)
      } else {
        Text("Hub settings: they apply to every device, also browsers.")
        if let presence, hub?.silencePhoneAtComputer != nil { Text(presence.summary) }
      }
    }
    .disabled(hub == nil || saving)
  }

  private var test: some View {
    Section {
      Button {
        Task { await sendTest() }
      } label: {
        HStack {
          Text("Send Test Notification")
          Spacer()
          if testing { SmithSpinner(size: .md, label: "Sending") }
        }
      }
      .disabled(testing)
    } footer: {
      if let testResult {
        Text(testResult.text)
          .foregroundStyle(testResult.failed ? .red : .secondary)
          .accessibilityIdentifier("push-test-result")
      }
    }
  }

  private var devices: some View {
    Section {
      if push.devices.isEmpty {
        Text("No iOS devices get push notifications.")
          .foregroundStyle(.secondary)
      }
      ForEach(push.devices) { device in
        VStack(alignment: .leading, spacing: 2) {
          HStack(spacing: 6) {
            Text(device.label ?? "iOS Device")
            if push.isThisDevice(device) {
              Text("This \(UIDevice.current.model)")
                .font(.caption.weight(.medium))
                .foregroundStyle(.secondary)
            }
          }
          Text(
            [
              device.environment == "development" ? "Development" : "Production",
              device.sound.map { PushManager.Sound(rawValue: $0)?.title ?? $0 } ?? "Default (iOS)",
              "Added \(device.added.formatted(date: .abbreviated, time: .omitted))",
              "…\(device.tokenSuffix)",
            ].joined(separator: " · ")
          )
          .font(.footnote)
          .foregroundStyle(.secondary)
        }
        .accessibilityElement(children: .combine)
        .accessibilityIdentifier("push-device")
        .swipeActions {
          Button("Remove", icon: .delete, role: .destructive) { removing = device }
        }
        .contextMenu {
          Button("Remove Device", icon: .delete, role: .destructive) { removing = device }
        }
      }
    } header: {
      Text("iOS Devices")
    } footer: {
      Text("The iPhones and iPads that get push notifications from this hub. Swipe to remove one.")
    }
  }

  // MARK: - Actions

  private func hubBinding(_ path: KeyPath<HubSettings, Bool?>, key: String) -> Binding<Bool> {
    Binding(
      get: { hub?[keyPath: path] ?? true },
      set: { value in
        guard !saving else { return }
        saving = true
        Task {
          defer { saving = false }
          do {
            hub = try await client.post("/api/settings/agent", [key: .bool(value)], as: HubSettings.self)
            hubError = nil
          } catch {
            hubError = error.localizedDescription
          }
        }
      })
  }

  private func loadHub() async {
    do {
      hub = try await client.get("/api/settings/agent")
      hubError = nil
    } catch {
      hubError = "Could not load the hub's settings: \(error.localizedDescription)"
    }
  }

  private func sendTest() async {
    testing = true
    defer { testing = false }
    do {
      let result = try await push.sendTest()
      let apns = result.apns
      var parts = ["\(result.delivered) \(result.delivered == 1 ? "device" : "devices") got it"]
      let failed = (result.webPush?.failed ?? 0) + (apns?.failed ?? 0)
      if failed > 0 { parts.append("\(failed) failed") }
      var text = "Sent a test notification: " + parts.joined(separator: ", ") + "."
      if let error = apns?.errors?.first { text += " iOS: \(error)" }
      testResult = (text, failed > 0 || result.delivered == 0)
    } catch {
      testResult = ("The test failed: \(error.localizedDescription)", true)
    }
  }
}

/// The sound of notifications: a tap plays it and picks it (the list stays,
/// as the system's Sounds lists).
private struct SoundPicker: View {
  private var push = PushManager.shared

  var body: some View {
    Form {
      Section {
        ForEach(PushManager.Sound.allCases) { sound in
          Button {
            sound.preview()
            Task { await push.setSound(sound) }
          } label: {
            HStack {
              Text(sound == .smile ? "\(sound.title) (Default)" : sound.title)
                .foregroundStyle(Color.primary)
              Spacer()
              if push.sound == sound {
                Image(icon: .check)
                  .fontWeight(.semibold)
                  .foregroundStyle(.tint)
              }
            }
            .contentShape(.rect)
          }
          .accessibilityAddTraits(push.sound == sound ? .isSelected : [])
        }
      } footer: {
        Text("The sound of Smith's notifications on this iPhone. The silent switch mutes it.")
      }
    }
    .navigationTitle("Sound")
    .navigationBarTitleDisplayMode(.inline)
  }
}
