import SwiftUI

nonisolated struct LinearName: Decodable, Identifiable, Sendable {
  let id, name: String
  let key: String?
  var json: JSONValue { .object(["id": .string(id), "name": .string(name)]) }
}

nonisolated struct LinearMapping: Decodable, Identifiable, Sendable {
  let id, kind, name, machineId, cwd: String
  var json: JSONValue {
    .object([
      "id": .string(id), "kind": .string(kind), "name": .string(name),
      "machineId": .string(machineId), "cwd": .string(cwd),
    ])
  }
}

nonisolated struct LinearStatus: Decodable, Sendable {
  struct Webhook: Decodable, Sendable {
    struct Listener: Decodable, Sendable {
      struct Rejection: Decodable, Sendable {
        let at: Double
        let reason: String
      }
      let listening: Bool
      let error: String?
      let lastEventAt: Double?
      let lastRejected: Rejection?
    }
    let secretSet: Bool
    let port, funnelPort: Int
    let funnelPorts: [Int]
    let url, funnelCommand, funnelOffCommand: String
    let listener: Listener?
  }
  let configured, connected, clientSecretSet: Bool
  let clientId, redirectUrl: String
  let workspace, appUser, me: LinearName?
  var mappings: [LinearMapping]
  let webhook: Webhook
}

nonisolated struct LinearDirectory: Decodable, Sendable {
  let teams, projects, users: [LinearName]
}

struct LinearSettingsView: View {
  let hub: SmithClient
  @Environment(\.scenePhase) private var phase
  @Environment(\.openURL) private var openURL
  @State private var status = SettingsRequest<LinearStatus>()
  @State private var directory = SettingsRequest<LinearDirectory>()
  @State private var disconnect = false
  @State private var waiting = false
  @State private var copyNotice: String?
  @State private var field: Field?
  @State private var input = ""
  @State private var confirmClear = false
  private enum Field: String, Identifiable {
    case clientId, clientSecret, webhookSecret, webhookPort, funnelPort
    var id: String { rawValue }
    var secret: Bool { self == .clientSecret || self == .webhookSecret }
    var title: String {
      switch self {
      case .clientId: "Client ID"
      case .clientSecret: "Client Secret"
      case .webhookSecret: "Webhook Signing Secret"
      case .webhookPort: "Listener Port"
      case .funnelPort: "Funnel Port"
      }
    }
  }

  var body: some View {
    Form {
      status.status(retry: reload)
      if let data = status.value {
        account(data)
        if data.connected { mappings(data) }
        Section("Linear Application") {
          copy("Callback URL", data.redirectUrl)
          copy("App Icon URL", hub.url("/icon-512.png").absoluteString)
          edit(.clientId, data.clientId)
          edit(.clientSecret, data.clientSecretSet ? "Set" : "Not Set")
        }
        webhook(data.webhook)
        Section("Setup") {
          Text(
            "In Linear → Settings → API → Applications, create Smith. Use the callback and icon URLs above. Enable webhooks for Agent session events only. Save the application and enter its ID and both secrets here."
          )
          Text(
            "Run the Funnel command on the hub. It exposes only the webhook listener. Select Connect and get approval from a workspace admin. Then choose yourself and map teams or projects."
          )
          Text(
            "Delegate an issue or mention @Smith in a comment. Smith sends questions and its final answer back to Linear without changing issue status."
          )
        }.font(.footnote)
      }
    }
    .navigationTitle("Linear")
    .disabled(status.busy)
    .task { await reload() }
    .refreshable { await reload() }
    .onChange(of: phase) { _, next in if next == .active && field == nil { Task { await reload() } }
    }
    .sheet(item: $field) { editor($0) }
    .alert("Disconnect Linear?", isPresented: $disconnect) {
      Button("Disconnect", role: .destructive) { Task { await update("disconnect", [:]) } }
      Button("Cancel", role: .cancel) {}
    } message: {
      Text("This revokes the hub’s access to Linear for all machines.")
    }
  }

  private func account(_ data: LinearStatus) -> some View {
    Section("Workspace") {
      if data.connected {
        LabeledContent("Connected", value: data.workspace?.name ?? "Linear")
        if let app = data.appUser { LabeledContent("Agent", value: app.name) }
        Button("Disconnect", role: .destructive) { disconnect = true }
      } else {
        Button("Connect to Linear") { Task { await connect(data) } }.disabled(!data.configured)
        if waiting {
          Text("Approve in your browser, then return here.").font(.footnote)
          Button("Check Connection") { Task { await reload() } }
        } else if !data.configured {
          Text("Set the client ID and secret first.").font(.footnote)
        }
      }
    }
  }

  @ViewBuilder private func mappings(_ data: LinearStatus) -> some View {
    directory.status(retry: loadDirectory)
    if let list = directory.value {
      Section {
        Picker(
          "You in Linear",
          selection: Binding(
            get: { data.me?.id ?? "" },
            set: { id in
              let me = list.users.first { $0.id == id }
              Task { await update("settings", ["me": me?.json ?? .null]) }
            })
        ) {
          Text("Not Set").tag("")
          ForEach(list.users) { Text($0.name).tag($0.id) }
        }.pickerStyle(.navigationLink)
      } footer: {
        Text(
          "My Issues includes issues assigned to you or delegated to Smith. Project mappings take priority over team mappings."
        )
      }
      targets("team", list.teams, data)
      targets("project", list.projects, data)
    }
  }

  private func targets(_ kind: String, _ items: [LinearName], _ data: LinearStatus) -> some View {
    Section(kind == "team" ? "Teams" : "Projects") {
      ForEach(items) { item in
        let existing = data.mappings.first { $0.id == item.id && $0.kind == kind }
        NavigationLink {
          LinearMappingEditor(target: item, initial: existing) { machine, path in
            // The route replaces the whole list. Keep other mappings that
            // changed while this editor was open, even on another device.
            let latest: LinearStatus = try await hub.get("/api/linear/status")
            guard latest.connected, latest.workspace?.id == data.workspace?.id else {
              throw APIError(
                status: 0, message: "The workspace changed. Go back and refresh Linear.")
            }
            var next = latest.mappings.filter { $0.id != item.id || $0.kind != kind }
            if let machine, let path {
              next.append(
                .init(id: item.id, kind: kind, name: item.name, machineId: machine, cwd: path))
            }
            struct Response: Decodable { var mappings: [LinearMapping] }
            let result = try await hub.post(
              "/api/linear/mappings", ["mappings": .array(next.map(\.json))], as: Response.self)
            status.value?.mappings = result.mappings
          }
        } label: {
          LabeledContent(
            item.name,
            value: existing.map { "\($0.machineId) · \(Format.shortPath($0.cwd))" } ?? "Not Set")
        }
      }
    }
  }

  private func webhook(_ hook: LinearStatus.Webhook) -> some View {
    Section("Webhook") {
      copy("Webhook URL", hook.url)
      edit(.webhookSecret, hook.secretSet ? "Set" : "Not Set")
      edit(.webhookPort, String(hook.port))
      edit(.funnelPort, String(hook.funnelPort))
      copy("Start Funnel", hook.funnelCommand)
      copy("Stop Funnel", hook.funnelOffCommand)
      if let listener = hook.listener {
        LabeledContent("Listener", value: listener.listening ? "Listening" : "Stopped")
        if let error = listener.error { Text(error).foregroundStyle(.red) }
        if let time = listener.lastEventAt {
          LabeledContent("Last Event", value: Date(timeIntervalSince1970: time / 1000).formatted())
        }
        if let rejected = listener.lastRejected {
          Text(
            "Rejected \(Date(timeIntervalSince1970: rejected.at/1000).formatted()): \(rejected.reason)"
          ).foregroundStyle(.orange)
        }
      }
    }
  }

  private func copy(_ title: String, _ value: String) -> some View {
    Button {
      UIPasteboard.general.string = value
      copyNotice = title
    } label: {
      VStack(alignment: .leading, spacing: 4) {
        Label(
          copyNotice == title ? "Copied \(title)" : title,
          icon: copyNotice == title ? .check : .copy)
        Text(verbatim: value).font(.caption.monospaced()).foregroundStyle(.secondary)
      }
    }
  }

  private func edit(_ key: Field, _ value: String) -> some View {
    Button {
      input = key.secret ? "" : value
      field = key
    } label: {
      LabeledContent(key.title, value: value.isEmpty ? "Not Set" : value)
    }
  }

  private func editor(_ key: Field) -> some View {
    NavigationStack {
      Form {
        if let error = status.error { Text(error).foregroundStyle(.red) }
        if key.secret {
          SecureField(key.title, text: $input)
        } else if key == .funnelPort {
          Picker(key.title, selection: $input) {
            ForEach(status.value?.webhook.funnelPorts ?? [], id: \.self) {
              Text(String($0)).tag(String($0))
            }
          }.pickerStyle(.inline)
        } else {
          TextField(key.title, text: $input).keyboardType(
            key == .webhookPort ? .numberPad : .default)
        }
        if key.secret || key == .clientId {
          Button("Clear \(key.title)", role: .destructive) { confirmClear = true }
        }
      }
      .autocorrectionDisabled().textInputAutocapitalization(.never)
      .navigationTitle(key.title).navigationBarTitleDisplayMode(.inline)
      .toolbar {
        ToolbarItem(placement: .cancellationAction) { Button("Cancel") { field = nil } }
        ToolbarItem(placement: .confirmationAction) {
          Button("Save") { save(key, input) }.disabled(
            input.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty)
        }
      }
      .disabled(status.busy).interactiveDismissDisabled(status.busy)
      .confirmationDialog(
        "Clear \(key.title)?", isPresented: $confirmClear, titleVisibility: .visible
      ) {
        Button("Clear", role: .destructive) { save(key, "") }
      }
      .onDisappear { input = "" }
    }
  }

  private func save(_ key: Field, _ value: String) {
    Task {
      await update("settings", [key.rawValue: .string(value)])
      if status.error == nil { field = nil }
    }
  }
  private func connect(_ current: LinearStatus) async {
    struct Response: Decodable { let url: URL }
    await status.run {
      let link = try await hub.post("/api/linear/connect", as: Response.self).url
      guard link.scheme == "https" else {
        throw APIError(status: 0, message: "Invalid authorization link.")
      }
      waiting = true
      openURL(link) { success in if !success { status.error = "Could not open authorization link." }
      }
      return current
    }
  }
  private func update(_ path: String, _ body: [String: JSONValue]) async {
    await status.run { try await hub.post("/api/linear/" + path, body, as: LinearStatus.self) }
    if status.value?.connected == false {
      waiting = false
      directory.value = nil
    }
  }
  private func reload() async {
    await status.run { try await hub.get("/api/linear/status") }
    if status.value?.connected == true {
      waiting = false
      await loadDirectory()
    }
  }
  private func loadDirectory() async {
    await directory.run { try await hub.get("/api/linear/directory") }
  }
}

private struct LinearMappingEditor: View {
  let target: LinearName
  let initial: LinearMapping?
  let save: (String?, String?) async throws -> Void
  @Environment(MachinesStore.self) private var machines
  @Environment(\.dismiss) private var dismiss
  @State private var machine = SmithClient.localMachine
  @State private var path = ""
  @State private var error: String?
  @State private var busy = false
  @State private var remove = false

  var body: some View {
    Form {
      if let error { Text(error).foregroundStyle(.red) }
      Picker("Machine", selection: $machine) {
        if machines.machine(machine) == nil { Text("\(machine) (Unavailable)").tag(machine) }
        ForEach(machines.machines) { Text($0.name).tag($0.id) }
      }
      Section("Git Repository") {
        TextField("~/code/app", text: $path).textInputAutocapitalization(.never)
          .autocorrectionDisabled()
        ForEach(machines.stores[machine]?.projects ?? [], id: \.self) { folder in
          Button {
            path = folder
          } label: {
            LabeledContent(Format.shortPath(folder), value: folder == path ? "✓" : "")
          }
        }
      }
      if initial != nil { Button("Remove Mapping", role: .destructive) { remove = true } }
      if busy { ProgressView() }
    }
    .navigationTitle(target.name)
    .toolbar {
      Button("Save") { commit(false) }
        .disabled(
          machines.machine(machine) == nil || !(path.hasPrefix("/") || path.hasPrefix("~/")))
    }
    .disabled(busy)
    .onAppear {
      machine = initial?.machineId ?? SmithClient.localMachine
      path = initial?.cwd ?? ""
    }
    .onChange(of: machine) { _, new in if new != initial?.machineId { path = "" } }
    .confirmationDialog("Remove this mapping?", isPresented: $remove, titleVisibility: .visible) {
      Button("Remove Mapping", role: .destructive) { commit(true) }
    }
  }
  private func commit(_ removing: Bool) {
    busy = true
    Task {
      defer { busy = false }
      do {
        try await save(removing ? nil : machine, removing ? nil : path)
        dismiss()
      } catch { self.error = error.localizedDescription }
    }
  }
}
