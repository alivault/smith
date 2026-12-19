import SwiftUI

/// Serialize mutations and refreshes so a late GET cannot undo a save on screen.
@Observable @MainActor
final class SettingsRequest<Value> {
  var value: Value?
  var error: String?
  var busy = false

  func run(_ action: () async throws -> Value) async {
    guard !busy else { return }
    busy = true
    error = nil
    defer { busy = false }
    do { value = try await action() } catch { if !Task.isCancelled { self.error = error.localizedDescription } }
  }

  @ViewBuilder func status(retry: @escaping () async -> Void) -> some View {
    if let error {
      Section {
        Text(error).foregroundStyle(.red)
        Button("Refresh") { Task { await retry() } }
      }
    } else if busy {
      ProgressView().frame(maxWidth: .infinity)
    }
  }
}

struct PerformanceSettingsView: View {
  let client: SmithClient
  private struct Settings: Decodable {
    let transport: String
    let cacheRetention: String
  }
  @State private var request = SettingsRequest<Settings>()
  private let route = "/api/settings/performance"

  var body: some View {
    Form {
      request.status(retry: load)
      if let settings = request.value {
        Section {
          Picker(
            "Provider Transport",
            selection: Binding(
              get: { settings.transport },
              set: { save($0, settings.cacheRetention) })
          ) {
            Text("Automatic").tag("auto")
            Text("Server-Sent Events").tag("sse")
            Text("WebSocket").tag("websocket")
            Text("WebSocket (Cached)").tag("websocket-cached")
          }.pickerStyle(.inline)
        } footer: {
          Text("Automatic uses the best streaming method the provider supports.")
        }
        Section {
          Toggle(
            "Long Prompt Cache Retention",
            isOn: Binding(
              get: { settings.cacheRetention == "long" },
              set: { save(settings.transport, $0 ? "long" : "standard") }))
        } footer: {
          Text("Ask supported providers to keep prompts in the cache longer. This can cost more.")
        }
      }
    }
    .disabled(request.busy)
    .navigationTitle("Pi Performance")
    .task { await load() }
  }

  private func load() async { await request.run { try await client.get(route) } }

  private func save(_ transport: String, _ retention: String) {
    Task {
      await request.run {
        try await client.post(
          route, ["transport": .string(transport), "cacheRetention": .string(retention)], as: Settings.self)
      }
    }
  }
}

struct AgentPreferencesView: View {
  let client: SmithClient
  private typealias Values = [String: JSONValue]
  private let route = "/api/settings/agent"
  @State private var request = SettingsRequest<Values>()
  @State private var draft = Values()

  var body: some View {
    Form {
      request.status(retry: load)
      if request.value != nil {
        Section("Notifications") {
          Toggle("An Agent Finishes Its Turn", isOn: flag("notifyTurnDone"))
          Toggle("An Agent Asks a Question", isOn: flag("notifyNeedsInput"))
          field("ntfyUrl", "ntfy Topic URL", "Off")
          field("publicUrl", "Smith Address for Links", "https://…")
        }
        Section("Subagents") {
          number("maxSubagents", "Maximum Simultaneous Subagents")
          number("maxSubagentDepth", "Maximum Depth")
        }
        Section {
          field("worktreeCopy", "Copy into New Worktrees", ".env, .env.local")
        } footer: {
          Text("Separate patterns for ignored files with commas.")
        }
        Section {
          number("scratchSpillKb", "Save Tool Output Above (KB)")
          Toggle("Browser Without a Window", isOn: flag("browserHeadless"))
        } footer: {
          Text("Set the size to 0 to stop saving large tool results to the scratchpad.")
        }
        Section {
          field("jobMemoryHigh", "Soft Limit", "60%")
          field("jobMemoryMax", "Hard Limit", "85%")
        } header: {
          Text("Job Memory on Linux")
        } footer: {
          Text("Enter a size (8G), percentage or off. Leave blank for the default.")
        }
      }
    }
    .navigationTitle("Agent Settings")
    .disabled(request.busy)
    .toolbar {
      Button("Save") { Task { await save() } }
        .disabled(request.busy || request.value == nil || request.value == draft)
    }
    .task { if request.value == nil { await load() } }
  }

  private func flag(_ key: String) -> Binding<Bool> {
    Binding(get: { draft[key]?.bool ?? false }, set: { draft[key] = .bool($0) })
  }

  private func number(_ key: String, _ title: String) -> some View {
    LabeledContent(title) {
      TextField(
        title,
        text: Binding(
          get: { draft[key]?.string ?? draft[key]?.number.map { String(Int($0)) } ?? "" },
          set: { draft[key] = .string($0) })
      )
      .keyboardType(.numberPad).multilineTextAlignment(.trailing).frame(minWidth: 56)
    }
  }

  private func field(_ key: String, _ title: String, _ placeholder: String) -> some View {
    VStack(alignment: .leading) {
      Text(title).font(.subheadline)
      TextField(
        title,
        text: Binding(
          get: { draft[key]?.string ?? draft[key]?.array?.compactMap(\.string).joined(separator: ", ") ?? "" },
          set: { draft[key] = .string($0) }), prompt: Text(placeholder)
      )
      .autocorrectionDisabled().textInputAutocapitalization(.never)
    }
  }

  private func load() async {
    await request.run { try await client.get(route) }
    if let values = request.value { draft = values }
  }

  private func save() async {
    guard let initial = request.value else { return }
    var changes = draft.filter { initial[$0.key] != $0.value }
    for key in ["maxSubagents", "maxSubagentDepth", "scratchSpillKb"] {
      guard let input = changes[key]?.string else { continue }
      let minimum = key == "scratchSpillKb" ? 0 : 1
      guard let n = Int(input), n >= minimum else {
        request.error = "Enter a whole number of at least \(minimum) for \(key)."
        return
      }
      changes[key] = .number(Double(n))
    }
    if let patterns = changes["worktreeCopy"]?.string {
      changes["worktreeCopy"] = .array(
        patterns.split(separator: ",").map {
          $0.trimmingCharacters(in: .whitespacesAndNewlines)
        }.filter { !$0.isEmpty }.map(JSONValue.string))
    }
    await request.run { try await client.post(route, changes, as: Values.self) }
    if request.error == nil, let values = request.value { draft = values }
  }
}

struct MCPSettingsView: View {
  let client: SmithClient
  @Environment(\.scenePhase) private var phase
  @Environment(\.openURL) private var openURL
  private struct Server: Decodable {
    let name, transport: String
    let connected, needsAuth, signedIn: Bool
    let toolCount: Int
    let error: String?
  }
  private struct ListResponse: Decodable { let servers: [Server] }
  private struct Auth: Decodable {
    let authorizationUrl: String?
    let authorized: Bool?
  }
  @State private var request = SettingsRequest<ListResponse>()
  @State private var signOut: String?
  @State private var link: URL?
  @State private var authorizing: String?
  @State private var callback = ""
  @State private var confirmation = false

  var body: some View {
    Form {
      request.status(retry: load)
      if let link {
        Section {
          Link("Continue Sign-In", destination: link)
          SecureField("Callback URL", text: $callback)
            .textInputAutocapitalization(.never).autocorrectionDisabled()
          Button("Finish Sign-In") { finish(link) }.disabled(callback.isEmpty)
          Button("Cancel Sign-In", role: .cancel) { clearLogin() }
        } header: {
          Text(authorizing ?? "MCP")
        } footer: {
          Text(
            "If the browser cannot open the callback on the computer, copy the address from the browser and paste it here."
          )
        }
      }
      if let list = request.value {
        if list.servers.isEmpty { Text("No MCP servers configured.").foregroundStyle(.secondary) }
        ForEach(list.servers, id: \.name) { server in
          Section(server.name) {
            LabeledContent("Transport", value: server.transport.uppercased())
            if server.connected {
              LabeledContent("Connected", value: "\(server.toolCount) tools")
            } else {
              Text(server.needsAuth ? "Needs sign-in" : server.error ?? "Not connected").foregroundStyle(.secondary)
            }
            if server.transport == "http" {
              if server.signedIn {
                Button("Sign Out", role: .destructive) { signOut = server.name }
              } else {
                Button("Sign In") { perform(server.name, "auth") }
              }
            }
            Button("Reconnect") { perform(server.name, "reconnect") }
          }
        }
        Button("Reload Configuration") { confirmation = true }
          .confirmationDialog("Reload all MCP servers?", isPresented: $confirmation, titleVisibility: .visible) {
            Button("Reload") {
              Task { await request.run { try await client.post("/api/mcp/reload", as: ListResponse.self) } }
            }
          }
      }
    }
    .disabled(request.busy)
    .navigationTitle("MCP Servers")
    .alert(
      "Sign out of \(signOut ?? "")?", isPresented: Binding(get: { signOut != nil }, set: { if !$0 { signOut = nil } }),
      presenting: signOut
    ) { name in
      Button("Sign Out", role: .destructive) { perform(name, "signout") }
      Button("Cancel", role: .cancel) {}
    }
    .task { await load() }
    .refreshable { await load() }
    .onChange(of: phase) { _, phase in
      if phase == .active { Task { await load() } }
    }
  }

  private func load() async {
    await request.run { try await client.get("/api/mcp/servers") }
    if request.value?.servers.contains(where: { $0.name == authorizing && $0.signedIn }) == true { clearLogin() }
  }

  private func clearLogin() {
    link = nil
    authorizing = nil
    callback = ""
  }

  // Remote Smith uses loopback for its OAuth redirect. Forward only this flow's
  // response to Smith on the chosen machine. Never request the pasted address.
  private func finish(_ link: URL) {
    Task {
      await request.run {
        let url = try mcpCallback(client: client, authorization: link, input: callback)
        let (_, response) = try await EventStream.session.data(from: url)
        guard (response as? HTTPURLResponse)?.statusCode == 200 else {
          throw APIError(status: 400, message: "Smith could not complete sign-in. Sign in again.")
        }
        clearLogin()
        return try await client.get("/api/mcp/servers")
      }
    }
  }

  private func perform(_ name: String, _ action: String) {
    Task {
      await request.run {
        guard !name.contains("/"), name != ".", name != ".." else { throw URLError(.badURL) }
        let path = "/api/mcp/\(name)/\(action)"
        if action == "auth" {
          let result = try await client.post(path, as: Auth.self)
          if result.authorized != true {
            guard let url = settingsLoginURL(result.authorizationUrl) else { throw URLError(.badURL) }
            callback = ""
            authorizing = name
            link = url
            openURL(url)
          }
        } else {
          try await client.post(path)
        }
        return try await client.get("/api/mcp/servers")
      }
    }
  }
}

nonisolated func mcpCallback(client: SmithClient, authorization: URL, input: String) throws -> URL {
  let original = URLComponents(url: authorization, resolvingAgainstBaseURL: false)?.queryItems
  let path = "/api/mcp/oauth/callback"
  guard let state = original?.first(where: { $0.name == "state" })?.value, !state.isEmpty,
    let redirect = original?.first(where: { $0.name == "redirect_uri" })?.value,
    let callback = URLComponents(string: input.trimmingCharacters(in: .whitespacesAndNewlines)),
    callback.path == path, callback.url?.absoluteString.hasPrefix(redirect + "?") == true,
    let params = callback.queryItems,
    params.first(where: { $0.name == "state" })?.value == state,
    let code = params.first(where: { $0.name == "code" })?.value, !code.isEmpty
  else {
    throw APIError(status: 400, message: "Paste the full callback address for this sign-in.")
  }
  var query = [("state", state), ("code", code)]
  if let issuer = params.first(where: { $0.name == "iss" })?.value { query.append(("iss", issuer)) }
  return client.url(path, query)
}

func settingsLoginURL(_ raw: String?) -> URL? {
  guard let raw, let url = URL(string: raw), let scheme = url.scheme?.lowercased(),
    ["http", "https"].contains(scheme), url.host != nil
  else { return nil }
  return url
}
