import SwiftUI

/// The first screen: the address of a Smith server.
struct ConnectView: View {
  @Environment(AppModel.self) private var app
  @State private var address = ""
  @State private var checking = false
  @State private var error: String?
  @State private var succeeded = 0
  @State private var failed = 0
  /// The URL being checked, then the one that answered.
  @State private var status: String?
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
          TextField(text: $address, prompt: Text(verbatim: "macbook-pro or mac.tailnet.ts.net")) {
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
          } else if let status {
            Text(verbatim: status)
          } else {
            Text(
              verbatim:
                "A Tailscale machine name works (macbook-pro); the app finds its full name. In the simulator: http://127.0.0.1:3141."
            )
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
      .scrollEdgeEffectStyle(.soft, for: .all)
      .sensoryFeedback(.success, trigger: succeeded)
      .sensoryFeedback(.error, trigger: failed)
      .onAppear { focused = address.isEmpty }
    }
  }

  private func connect() {
    guard !checking else { return }
    checking = true
    error = nil
    status = nil
    Task {
      do {
        let (url, health) = try await app.probe(address) { url in
          status = "Trying \(url.absoluteString)…"
        }
        status = "Connected to \(url.absoluteString)"
        succeeded += 1
        // A moment to read where it connected, then the agents.
        try? await Task.sleep(for: .seconds(1.2))
        app.use(url, health: health)
      } catch {
        status = nil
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
        if let client = app.client {
          CompactAtSection(client: client)
        }
        Section("App") {
          LabeledContent(
            "Version", value: Bundle.main.infoDictionary?["CFBundleShortVersionString"] as? String ?? "")
        }
      }
      .navigationTitle("Settings")
      .scrollEdgeEffectStyle(.soft, for: .all)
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

/// "Compact at", as in the web's agent settings: the token count where an
/// agent's context is summarized; empty is Auto (near the full window).
/// `GET` and `POST /api/settings/agent` with `compactAtTokens`.
private struct CompactAtSection: View {
  let client: SmithClient
  @State private var text = ""
  @State private var saved = ""
  @State private var loaded = false
  @State private var message: String?
  @FocusState private var focused: Bool

  private struct Settings: Decodable {
    var compactAtTokens: Int?
  }

  var body: some View {
    Section {
      LabeledContent("Compact at") {
        TextField("Auto", text: $text)
          .multilineTextAlignment(.trailing)
          .keyboardType(.asciiCapable)
          .textInputAutocapitalization(.never)
          .autocorrectionDisabled()
          .submitLabel(.done)
          .focused($focused)
          .disabled(!loaded)
          .onSubmit(save)
      }
      if let message {
        Text(message).font(.footnote).foregroundStyle(.red)
      }
    } header: {
      Text("Context")
    } footer: {
      Text(
        "Summarize old messages when the context of an agent gets to this many tokens, for example 200k. A summary starts in the background about 33k before. Leave empty to compact near the full context window."
      )
    }
    .task {
      guard let settings: Settings = try? await client.get("/api/settings/agent") else { return }
      saved = TokenCount.format(settings.compactAtTokens ?? 0)
      text = saved
      loaded = true
    }
    .onChange(of: focused) { _, isFocused in
      if !isFocused { save() }
    }
  }

  private func save() {
    let value = text.trimmingCharacters(in: .whitespacesAndNewlines)
    guard loaded, value != saved else { return }
    guard let tokens = TokenCount.parse(value) else {
      message = "Type a token count, for example 200k."
      return
    }
    message = nil
    Task {
      do {
        let result: Settings = try await client.post(
          "/api/settings/agent", ["compactAtTokens": .number(Double(tokens))], as: Settings.self)
        saved = TokenCount.format(result.compactAtTokens ?? tokens)
        text = saved
      } catch {
        message = error.localizedDescription
      }
    }
  }
}
