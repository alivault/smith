import SwiftUI

private struct ProviderList: Decodable {
  struct Provider: Decodable, Identifiable {
    let id, name, authType: String
    let configured: Bool
    let label: String?
  }
  let oauthProviders, apiKeyProviders, loggedInProviders: [Provider]
}

struct ProviderSettingsView: View {
  let client: SmithClient
  let logout: Bool
  @State private var request = SettingsRequest<ProviderList>()
  @State private var selection: ProviderList.Provider?
  @State private var removing: ProviderList.Provider?
  @State private var search = ""
  @State private var result: String?

  var body: some View {
    Form {
      Text("Machine: \(client.machine)").foregroundStyle(.secondary)
      request.status(retry: load)
      if let result { Text(result).foregroundStyle(.secondary) }
      if let list = request.value {
        if logout {
          providers("Saved Credentials", list.loggedInProviders)
          if list.loggedInProviders.isEmpty { Text("No saved credentials.") }
        } else {
          providers("Browser Sign-In", list.oauthProviders)
          providers("API Key", list.apiKeyProviders)
        }
      }
    }
    .disabled(request.busy)
    .searchable(text: $search, prompt: "Search providers")
    .navigationTitle(logout ? "Log Out" : "Log In")
    .task { await load() }
    .refreshable { await load() }
    .sheet(item: $selection) { provider in
      ProviderLogin(client: client, provider: provider) {
        result = "Logged in to \(provider.name)."
        Task { await load() }
      }
    }
    .alert(
      "Log out of \(removing?.name ?? "")?",
      isPresented: Binding(
        get: { removing != nil }, set: { if !$0 { removing = nil } }), presenting: removing
    ) { provider in
      Button("Log Out", role: .destructive) {
        Task {
          result = nil
          await request.run {
            try await client.post("/api/auth/logout", ["provider": .string(provider.id)])
            result = "Logged out of \(provider.name)."
            return try await client.get("/api/auth/providers")
          }
        }
      }
      Button("Cancel", role: .cancel) {}
    } message: { _ in
      Text("Remove the saved credential on \(client.machine). This affects all agents on that machine.")
    }
  }

  private func load() async { await request.run { try await client.get("/api/auth/providers") } }

  private func providers(_ title: String, _ items: [ProviderList.Provider]) -> some View {
    Section(title) {
      ForEach(items.filter { search.isEmpty || "\($0.name) \($0.id)".localizedCaseInsensitiveContains(search) }) {
        provider in
        Button {
          result = nil
          if logout { removing = provider } else { selection = provider }
        } label: {
          VStack(alignment: .leading) {
            Text(provider.name)
            if provider.configured {
              Text(provider.label ?? (provider.authType == "oauth" ? "Signed in" : "Configured"))
                .font(.footnote).foregroundStyle(.secondary)
            }
          }
        }
      }
    }
  }
}

/// The OAuth POST waits for responses to prompts on this viewer's event stream.
/// Subscribe before the POST. A fresh context keeps the prompts out of conversations.
nonisolated struct ProviderPrompt: Decodable, Identifiable, Sendable {
  struct Option: Decodable, Sendable { let label, value: String }
  let id, type: String
  let method, message, toastId, authUrl, placeholder: String?
  let authManualAllowed: Bool?
  let options: [Option]?

  static func login(
    client: SmithClient, provider: String,
    receive: @escaping @MainActor @Sendable (ProviderPrompt) -> Void
  ) async throws {
    let context = UUID().uuidString
    var request = URLRequest(url: client.eventsURL(context: context))
    request.setValue("text/event-stream", forHTTPHeaderField: "Accept")
    let (bytes, response) = try await EventStream.session.bytes(for: request)
    guard (response as? HTTPURLResponse)?.statusCode == 200 else { throw URLError(.badServerResponse) }
    try await withThrowingTaskGroup(of: Void.self) { group in
      defer {
        bytes.task.cancel()
        group.cancelAll()
      }
      group.addTask {
        try await readPrompts(bytes, receive: receive)
        throw URLError(.networkConnectionLost)
      }
      group.addTask { try await submit(client: client, context: context, provider: provider) }
      _ = try await group.next()
    }
  }

  private static func readPrompts(
    _ bytes: URLSession.AsyncBytes,
    receive: @escaping @MainActor @Sendable (ProviderPrompt) -> Void
  ) async throws {
    var parser = SSEParser()
    // URLSession's lines sequence skips blank lines, which delimit SSE events.
    var line: [UInt8] = []
    for try await byte in bytes {
      if byte != 10 {
        line.append(byte)
        continue
      }
      let event = parser.feed(line: String(decoding: line, as: UTF8.self))
      line.removeAll(keepingCapacity: true)
      guard let event, let prompt = try? JSONDecoder().decode(Self.self, from: Data(event.data.utf8)),
        prompt.type == "extension_ui_request" || prompt.type == "extension_ui_dismiss"
      else { continue }
      await receive(prompt)
    }
  }

  private static func submit(client: SmithClient, context: String, provider: String) async throws {
    // A login can take ten minutes. Use the stream session, not the usual 20-second request timeout.
    var login = URLRequest(url: client.url("/api/auth/oauth", [("context", context)]), timeoutInterval: 620)
    login.httpMethod = "POST"
    login.setValue("application/json", forHTTPHeaderField: "Content-Type")
    login.httpBody = try JSONEncoder().encode(["provider": provider])
    let (data, responseData) = try await EventStream.session.data(for: login)
    let status = (responseData as? HTTPURLResponse)?.statusCode ?? 0
    let result = try? JSONDecoder().decode(JSONValue.self, from: data)
    guard status == 200, result?["ok"]?.bool == true else {
      throw APIError(status: status, message: result?["error"]?.string ?? "Login failed (HTTP \(status)).")
    }
  }
}

private struct ProviderLogin: View {
  let client: SmithClient
  let provider: ProviderList.Provider
  let success: () -> Void
  @Environment(\.dismiss) private var dismiss
  @State private var key = ""
  @State private var input = ""
  @State private var prompts: [ProviderPrompt] = []
  @State private var notice: ProviderPrompt?
  @State private var error: String?
  @State private var submitting = false
  @State private var running = false
  @State private var replace = false

  var body: some View {
    NavigationStack {
      Form {
        Section {
          LabeledContent("Machine", value: client.machine)
          if provider.authType == "api_key" {
            SecureField("API Key", text: $key).autocorrectionDisabled().textInputAutocapitalization(.never)
              .disabled(running)
          }
          if running {
            ProgressView("Logging in…")
          } else {
            Button(provider.authType == "api_key" ? "Save API Key" : "Start Sign-In") {
              if provider.configured { replace = true } else { running = true }
            }
            .disabled(provider.authType == "api_key" && key.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty)
            .confirmationDialog(
              "Replace the credential for \(provider.name)?", isPresented: $replace, titleVisibility: .visible
            ) {
              Button("Continue", role: .destructive) { running = true }
            }
          }
        } footer: {
          Text("Smith stores credentials on the selected machine, not on this device.")
        }
        if let notice { details(notice) }
        if let prompt = prompts.first {
          Section {
            details(prompt)
            if let options = prompt.options {
              ForEach(options, id: \.value) { option in Button(option.label) { respond(prompt, option.value) } }
            } else if prompt.method == "auth_input" || prompt.authManualAllowed == true {
              SecureField(prompt.placeholder ?? "Code or Callback URL", text: $input)
                .autocorrectionDisabled().textInputAutocapitalization(.never)
              Button("Submit") { respond(prompt, input) }.disabled(input.isEmpty)
            }
          }.disabled(submitting)
        }
        if let error { Text(error).foregroundStyle(.red) }
      }
      .navigationTitle(provider.name)
      .navigationBarTitleDisplayMode(.inline)
      .toolbar { ToolbarItem(placement: .cancellationAction) { Button("Cancel") { dismiss() } } }
      .task(id: running) { if running { await login() } }
      .onDisappear { cancelPrompts() }
    }
  }

  @ViewBuilder private func details(_ prompt: ProviderPrompt) -> some View {
    if let message = prompt.message { Text(message).textSelection(.enabled) }
    if let url = settingsLoginURL(prompt.authUrl) { Link("Open Login Page", destination: url) }
  }

  private func login() async {
    error = nil
    notice = nil
    do {
      if provider.authType == "api_key" {
        try await client.post("/api/auth/api-key", ["provider": .string(provider.id), "key": .string(key)])
      } else {
        try await ProviderPrompt.login(client: client, provider: provider.id) { event in
          if event.type == "extension_ui_dismiss" {
            prompts.removeAll { $0.id == event.id }
          } else if event.method == "notify", event.toastId == "auth:\(provider.id)" {
            notice = event
          } else if ["auth", "auth_select", "auth_input"].contains(event.method),
            !event.id.contains("/"), event.id != ".", event.id != ".."
          {
            // After a browser link, some providers request an additional field.
            // Keep the link accessible, but let the user answer the new prompt first.
            prompts.insert(event, at: 0)
          }
        }
      }
      try Task.checkCancellation()
      prompts = []
      key = ""
      success()
      dismiss()
    } catch {
      cancelPrompts()
      self.error = error.localizedDescription
      running = false
    }
  }

  private func respond(_ prompt: ProviderPrompt, _ value: String) {
    submitting = true
    Task {
      defer { submitting = false }
      do {
        try await client.post("/api/ui/\(prompt.id)", ["value": .string(value)])
        prompts.removeAll { $0.id == prompt.id }
        input = ""
        error = nil
      } catch { self.error = error.localizedDescription }
    }
  }

  private func cancelPrompts() {
    for prompt in prompts {
      Task { try? await client.post("/api/ui/\(prompt.id)", ["cancelled": .bool(true)]) }
    }
    prompts = []
  }
}
