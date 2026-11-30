import SwiftUI

/// The first screen: the address of a Smith server.
struct ConnectView: View {
  @Environment(AppModel.self) private var app
  @State private var address = ""
  @State private var checking = false
  @State private var error: String?
  @State private var succeeded = 0
  @State private var failed = 0
  @FocusState private var focused: Bool

  var body: some View {
    NavigationStack {
      Form {
        Section {
          VStack(spacing: 12) {
            Image("Logo")
              .resizable()
              .frame(width: 84, height: 84)
              .clipShape(.rect(cornerRadius: 19))
              .accessibilityHidden(true)
            Text("Connect to the Smith server on your Mac. Use its Tailscale address on a phone.")
              .font(.callout)
              .foregroundStyle(.secondary)
              .multilineTextAlignment(.center)
          }
          .frame(maxWidth: .infinity)
          .listRowBackground(Color.clear)
        }

        Section {
          TextField(text: $address, prompt: Text(verbatim: "https://mac.tailnet.ts.net")) {
            Text("Server Address")
          }
            .textContentType(.URL)
            .keyboardType(.URL)
            .textInputAutocapitalization(.never)
            .autocorrectionDisabled()
            .submitLabel(.go)
            .focused($focused)
            .onSubmit { connect() }
        } header: {
          Text("Server")
        } footer: {
          if let error {
            Label(error, systemImage: "exclamationmark.triangle.fill")
              .foregroundStyle(.red)
          } else {
            Text(verbatim: "For example http://127.0.0.1:3141 in the simulator.")
          }
        }

        Section {
          Button {
            connect()
          } label: {
            HStack {
              Spacer()
              if checking {
                ProgressView()
              } else {
                Text("Connect").bold()
              }
              Spacer()
            }
          }
          .disabled(checking || address.trimmingCharacters(in: .whitespaces).isEmpty)
        }
      }
      .navigationTitle("Smith")
      .sensoryFeedback(.success, trigger: succeeded)
      .sensoryFeedback(.error, trigger: failed)
      .onAppear { focused = address.isEmpty }
    }
  }

  private func connect() {
    guard !checking else { return }
    checking = true
    error = nil
    Task {
      do {
        _ = try await app.connect(address)
        succeeded += 1
      } catch {
        self.error = error.localizedDescription
        failed += 1
      }
      checking = false
    }
  }
}

/// The server, its version, and Change Server.
struct SettingsView: View {
  @Environment(AppModel.self) private var app
  @Environment(AgentsStore.self) private var agents
  @Environment(\.dismiss) private var dismiss
  @State private var confirmDisconnect = false
  @AppStorage("showMessagePreviews") private var showPreviews = false

  var body: some View {
    NavigationStack {
      Form {
        Section("Server") {
          LabeledContent("Address", value: app.client?.base.absoluteString ?? "")
          LabeledContent("Version") {
            if let health = app.health {
              Text(health.version)
            } else {
              ProgressView()
            }
          }
          LabeledContent("Status") {
            HStack(spacing: 6) {
              Image(systemName: agents.connected ? "checkmark.circle.fill" : "wifi.slash")
                .foregroundStyle(agents.connected ? .green : .secondary)
              Text(agents.connected ? "Connected" : "Offline")
            }
          }
        }
        Section {
          Button("Change Server", role: .destructive) { confirmDisconnect = true }
        }
        Section {
          Toggle("Show Message Previews", isOn: $showPreviews)
        } header: {
          Text("Agents")
        } footer: {
          Text("Show the last message under each agent in the list.")
        }
        Section("App") {
          LabeledContent(
            "Version", value: Bundle.main.infoDictionary?["CFBundleShortVersionString"] as? String ?? "")
        }
      }
      .navigationTitle("Settings")
      .navigationBarTitleDisplayMode(.inline)
      .toolbar {
        ToolbarItem(placement: .confirmationAction) {
          Button("Done") { dismiss() }
        }
      }
      .confirmationDialog(
        "Forget this server?", isPresented: $confirmDisconnect, titleVisibility: .visible
      ) {
        Button("Change Server", role: .destructive) {
          dismiss()
          app.disconnect()
        }
      }
      .task { await app.refreshHealth() }
    }
  }
}
