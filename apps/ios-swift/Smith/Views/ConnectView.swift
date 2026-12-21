import SwiftUI

/// The first screen: the address of a Smith server.
struct ConnectView: View {
  var body: some View {
    NavigationStack {
      ServerForm(intro: true)
        .navigationTitle("Smith")
    }
  }
}

/// Choose a server: the recent ones (with a dot that says whether each
/// answers), and an address field. The Connect screen and Settings →
/// Change Server.
struct ServerForm: View {
  @Environment(AppModel.self) private var app
  /// The logo and the introduction (the Connect screen).
  var intro = false
  /// The Smith servers on the hub's tailnet (Settings → Change Server).
  var tailnet = false
  /// Shows a Disconnect button at the end (Settings → Change Server).
  var onDisconnect: (() -> Void)?
  @State private var devices: TailnetDevices?
  @State private var showOthers = false
  @State private var address = ""
  @State private var checking = false
  @State private var error: String?
  @State private var succeeded = 0
  @State private var failed = 0
  /// The URL being checked, then the one that answered.
  @State private var status: String?
  /// Whether each recent server answers (nil while it is checked).
  @State private var reachable: [URL: Bool] = [:]
  @FocusState private var focused: Bool

  var body: some View {
    Form {
      if intro {
        Section {
          VStack(spacing: 12) {
            Image("Logo")
              .resizable()
              .frame(width: 84, height: 84)
              .clipShape(.rect(cornerRadius: 19))
              .accessibilityHidden(true)
            Text("Connect to the Smith server on your computer. Use its Tailscale address on a phone.")
              .font(.callout)
              .foregroundStyle(.secondary)
              .multilineTextAlignment(.center)
          }
          .frame(maxWidth: .infinity)
          .listRowBackground(Color.clear)
        }
      }

      if tailnet, let devices {
        tailnetSections(devices)
      }

      if !app.recents.isEmpty {
        Section("Recent") {
          ForEach(app.recents) { server in
            recentRow(server)
          }
        }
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
        .onSubmit { connect(address) }
      } header: {
        Text(app.recents.isEmpty ? "Server" : "Other Server")
      } footer: {
        if let error {
          Label(error, icon: .warning)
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
          connect(address)
        } label: {
          HStack {
            Spacer()
            if checking {
              // A disabled button: muted, as the web's.
              SmithSpinner(size: .md, color: .secondary, label: "Connecting")
            } else {
              Text("Connect").bold()
            }
            Spacer()
          }
        }
        .disabled(checking || address.trimmingCharacters(in: .whitespaces).isEmpty)
      }

      if intro {
        Section {
          Button {
            app.startDemo()
          } label: {
            Text("Try the Demo")
              .frame(maxWidth: .infinity)
          }
          .accessibilityIdentifier("try-demo")
        } footer: {
          Text("No server? See Smith with sample projects and agents. Nothing leaves this iPhone.")
        }
      }

      if let onDisconnect {
        Section {
          Button("Disconnect", role: .destructive, action: onDisconnect)
        } footer: {
          Text("Go back to the Connect screen. The recent servers stay.")
        }
      }
    }
    .scrollEdgeEffectStyle(.soft, for: .all)
    .sensoryFeedback(.success, trigger: succeeded)
    .sensoryFeedback(.error, trigger: failed)
    .onAppear { focused = intro && address.isEmpty && app.recents.isEmpty }
    .task { await checkRecents() }
    .task { await loadDevices() }
    .refreshable {
      async let recents: Void = checkRecents()
      async let tailnet: Void = loadDevices()
      _ = await (recents, tailnet)
    }
  }

  private func loadDevices() async {
    guard tailnet, let client = app.client else { return }
    devices = await client.tailnetDevices()
  }

  /// "Smith on your tailnet": the devices with a Smith (not this one), to
  /// switch to; then, folded, the other online devices.
  @ViewBuilder
  private func tailnetSections(_ devices: TailnetDevices) -> some View {
    let current = app.client?.base
    // The hub's own Smith too, when the app reaches the hub another way.
    let all = (devices.me.map { [$0] } ?? []) + devices.devices
    let servers = all.filter { $0.smithURL != nil && !$0.isServer(current) }
    let others = devices.devices.filter { $0.smith == nil && $0.online == true }
    Section {
      ForEach(servers) { device in
        Button {
          if let url = device.smithURL { connect(url.absoluteString) }
        } label: {
          HStack(spacing: 12) {
            VStack(alignment: .leading, spacing: 2) {
              Text(device.name).foregroundStyle(.primary)
              if let dns = device.dnsName {
                Text(verbatim: dns)
                  .font(.footnote)
                  .foregroundStyle(.secondary)
                  .lineLimit(1)
                  .truncationMode(.middle)
              }
            }
            Spacer(minLength: 8)
            if let version = device.smith?.version {
              Text(version)
                .font(.footnote)
                .foregroundStyle(.secondary)
                .monospacedDigit()
            }
          }
          .contentShape(.rect)
        }
        .buttonStyle(.plain)
        .disabled(checking)
        .accessibilityElement(children: .combine)
        .accessibilityHint("Connects to the Smith on this device")
      }
    } header: {
      Text("Smith on Your Tailnet")
    } footer: {
      if servers.isEmpty {
        Text("No other Smith found on your tailnet. Machines added in Smith over SSH show in the agents list.")
      }
    }
    if !others.isEmpty {
      Section {
        DisclosureGroup(isExpanded: $showOthers) {
          ForEach(others) { device in
            VStack(alignment: .leading, spacing: 2) {
              Text(device.name)
              if let dns = device.dnsName {
                Text(verbatim: dns)
                  .font(.footnote)
                  .lineLimit(1)
                  .truncationMode(.middle)
              }
            }
            .foregroundStyle(.secondary)
            .accessibilityElement(children: .combine)
            .accessibilityHint("Smith does not answer here")
          }
        } label: {
          Text("Other Devices")
            .badge(others.count)
        }
      } footer: {
        if showOthers { Text("Smith does not answer on these devices.") }
      }
    }
  }

  private func recentRow(_ server: RecentServer) -> some View {
    let current = app.client?.base == server.url
    let state = reachable[server.url]
    return Button {
      if !current { connect(server.url.absoluteString) }
    } label: {
      HStack(spacing: 12) {
        Circle()
          .fill(state == true ? Color.green : Color(.systemGray3))
          .frame(width: 9, height: 9)
          .accessibilityHidden(true)
        VStack(alignment: .leading, spacing: 2) {
          Text(server.name)
            .foregroundStyle(.primary)
          Text(verbatim: server.url.absoluteString)
            .font(.footnote)
            .foregroundStyle(.secondary)
            .lineLimit(1)
            .truncationMode(.middle)
        }
        Spacer(minLength: 8)
        if current {
          Image(icon: .check)
            .font(.body.weight(.semibold))
            .foregroundStyle(.tint)
        }
      }
      .contentShape(.rect)
    }
    .buttonStyle(.plain)
    .disabled(checking)
    .swipeActions {
      Button("Remove", icon: .delete, role: .destructive) { app.forget(server) }
    }
    .accessibilityElement(children: .combine)
    .accessibilityLabel(server.name)
    .accessibilityValue(
      [current ? "Current server" : nil, state == true ? "Answers" : state == false ? "Does not answer" : "Checking"]
        .compactMap { $0 }.joined(separator: ", "))
    .accessibilityHint(current ? "" : "Connects to this server")
  }

  /// Check every recent server at once, with a short timeout.
  private func checkRecents() async {
    let urls = app.recents.map(\.url)
    await withTaskGroup(of: (URL, Bool).self) { group in
      for url in urls {
        group.addTask {
          let ok = (try? await SmithClient(base: url).health(timeout: 3))?.ok ?? false
          return (url, ok)
        }
      }
      for await (url, ok) in group { reachable[url] = ok }
    }
  }

  private func connect(_ input: String) {
    guard !checking else { return }
    checking = true
    error = nil
    status = nil
    Task {
      do {
        let (url, health) = try await app.probe(input) { url in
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
  @Environment(MachinesStore.self) private var machines
  @Environment(\.openURL) private var openURL
  @Environment(\.dismiss) private var dismiss
  @State private var confirmDisconnect = false
  @State private var path: [String] = []
  @State private var machine: String
  private var settingsClient: SmithClient { agents.client.on(machine) }
  @AppStorage("appearance", store: .standard) private var appearance = "system"
  @AppStorage("hideThinking") private var hideThinking = false
  @AppStorage("hideToolCalls") private var hideToolCalls = false
  @AppStorage("centerMessages") private var centerMessages = false
  @AppStorage("openAgentFiles") private var openAgentFiles = false
  @AppStorage("showMessagePreviews") private var showPreviews = false
  @AppStorage(AutoScroll.key) private var autoScroll = false

  /// New Agent on a machine (Settings closes first).
  var onNewAgent: (String) -> Void = { _ in }

  /// `initialPath`: pages to open at once (`machines`, `machine:<id>`).
  init(initialPath: [String] = [], machine: String = SmithClient.localMachine,
    onNewAgent: @escaping (String) -> Void = { _ in }) {
    _machine = State(initialValue: machine)
    self.initialPath = initialPath
    self.onNewAgent = onNewAgent
  }

  private let initialPath: [String]
  @State private var openedInitialPath = false

  /// "2 of 3 Online", or what needs you.
  private var machinesSummary: String {
    let all = machines.machines
    if all.contains(where: { $0.approval != nil }) { return "Needs Approval" }
    if all.contains(where: { $0.state == .attention }) { return "Needs Attention" }
    if !machines.behind.isEmpty { return "Update Available" }
    let online = all.filter { $0.state == .online }.count
    return online == all.count ? "\(all.count) Online" : "\(online) of \(all.count) Online"
  }

  /// "On", "Off", or what needs you.
  private var notificationsSummary: String {
    let push = PushManager.shared
    if push.authorization == .denied || !push.enabled { return "Off" }
    if push.status?.configured == false { return "No Hub Key" }
    return push.active ? "On" : "Not Registered"
  }

  var body: some View {
    NavigationStack(path: $path) {
      Form {
        Section("Server") {
          if app.isDemo {
            LabeledContent("Address", value: String(localized: "Demo on this iPhone"))
          } else {
            LabeledContent("Address", value: app.client?.base.absoluteString ?? "")
          }
          LabeledContent("Version") {
            if let health = app.health {
              Text(health.version)
            } else {
              SmithSpinner(size: .md)
            }
          }
          LabeledContent("Status") {
            HStack(spacing: 6) {
              Image(icon: agents.connected ? .done : .offline)
                .foregroundStyle(agents.connected ? .green : .secondary)
              Text(agents.connected ? "Connected" : "Offline")
            }
          }
        }
        if app.isDemo {
          Section {
            Button("Exit Demo", role: .destructive) {
              dismiss()
              app.exitDemo()
            }
            .accessibilityIdentifier("exit-demo")
          } footer: {
            Text("The demo's projects and agents are samples. Exit to connect to your own Smith server.")
          }
        } else {
          Section {
            NavigationLink("Change Server", value: "changeServer")
          }
        }
        if machines.supported {
          Section {
            NavigationLink(value: "machines") {
              LabeledContent {
                Text(machinesSummary)
              } label: {
                Label("Machines", icon: .machines)
              }
            }
          }
        }
        // Push from the hub (an older hub has no `apns-push`).
        if PushManager.shared.supported == true {
          Section {
            NavigationLink(value: "notifications") {
              LabeledContent {
                Text(notificationsSummary)
              } label: {
                Label("Notifications", icon: .notifications)
              }
            }
          }
        }
        if !app.isDemo {
          Section("Integrations") {
            NavigationLink("Linear", value: "linear")
          }
          Section("Machine Settings") {
            if machines.multiple || settingsClient.isRemote {
              Picker("Machine", selection: $machine) {
                ForEach(machines.machines) { item in Text(item.name).tag(item.id) }
              }
            }
            NavigationLink("Log In to Provider", value: "login")
            NavigationLink("Log Out of Provider", value: "logout")
            NavigationLink("Tool Profiles", value: "profiles")
            NavigationLink("MCP Servers", value: "mcp")
            NavigationLink("Pi Performance", value: "performance")
            NavigationLink("Agent Settings", value: "agentSettings")
            NavigationLink("Resources", value: "resources")
            NavigationLink("Server Updates and Restart", value: "server")
            NavigationLink("Browser", value: "browser")
            NavigationLink("Browser Extension", value: "browserExtension")
          }
        }
        Section("Appearance") {
          Picker("Theme", selection: $appearance) {
            Text("System").tag("system")
            Text("Light").tag("light")
            Text("Dark").tag("dark")
          }
          Toggle("Hide Thinking Blocks", isOn: $hideThinking)
          Toggle("Hide Tool Calls", isOn: $hideToolCalls)
          Toggle("Center Messages at 80 Characters", isOn: $centerMessages)
          Toggle("Open Files That Agents Open", isOn: $openAgentFiles)
        }
        Section {
          Toggle("Show Message Previews", isOn: $showPreviews)
        } header: {
          Text("Agents")
        } footer: {
          Text("Show the last message under each agent in the list.")
        }
        Section {
          Toggle("Auto-Scroll to Latest", isOn: $autoScroll)
            .accessibilityIdentifier("auto-scroll")
        } header: {
          Text("Conversation")
        } footer: {
          Text(
            "Follow new messages and streaming output automatically. Scroll up to stop; Scroll to Bottom follows again."
          )
        }
        CompactAtSection(client: settingsClient).id(settingsClient)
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
      .navigationDestination(for: String.self) { page in
        if page == "machines" {
          MachinesListView()
        } else if page == "notifications" {
          NotificationsSettingsView(client: agents.client.on(SmithClient.localMachine))
        } else if page == "login" || page == "logout" {
          ProviderSettingsView(client: settingsClient, logout: page == "logout")
        } else if page == "linear" {
          LinearSettingsView(hub: agents.client.on(SmithClient.localMachine))
        } else if page == "browser" {
          BrowserSettingsView(client: settingsClient)
        } else if page == "browserExtension" {
          BrowserExtensionSettingsView(client: settingsClient)
        } else if page == "profiles" {
          ToolProfilesView(client: settingsClient)
        } else if page == "mcp" {
          MCPSettingsView(client: settingsClient)
        } else if page == "performance" {
          PerformanceSettingsView(client: settingsClient)
        } else if page == "agentSettings" {
          AgentPreferencesView(client: settingsClient)
        } else if page == "resources" {
          MachineResourcesView(client: settingsClient)
        } else if page == "server" {
          ServerUpdateView(client: settingsClient)
        } else if page.hasPrefix("machine:") {
          MachineDetailView(id: String(page.dropFirst("machine:".count)))
        } else {
          changeServer
        }
      }
      .task { await app.refreshHealth() }
      // The pages to open (a machine's page from its heading's menu); set
      // once the stack shows, so that each page is pushed.
      .onAppear {
        guard !openedInitialPath else { return }
        openedInitialPath = true
        if !initialPath.isEmpty { path = initialPath }
      }
      #if DEBUG
        // Checks of the page: `-openSheet settings -openChangeServer YES`.
        .onAppear { if UserDefaults.standard.bool(forKey: "openChangeServer") { path = ["changeServer"] } }
      #endif
    }
    .alert(
      machines.notice?.title ?? "",
      isPresented: Binding(get: { machines.notice != nil }, set: { if !$0 { machines.notice = nil } })
    ) {
      if let notice = machines.notice, let url = notice.url {
        Button(notice.urlTitle) { openURL(url) }
      }
      Button("OK", role: .cancel) {}
    } message: {
      Text(machines.notice?.message ?? "")
    }
    .modifier(
      MachineActionHost(
        newAgent: onNewAgent,
        manage: { id in path = ["machines", "machine:" + id] }))
  }

  private var changeServer: some View {
    ServerForm(tailnet: true, onDisconnect: { confirmDisconnect = true })
      .navigationTitle("Change Server")
      .navigationBarTitleDisplayMode(.inline)
      .confirmationDialog(
        "Disconnect from this server?", isPresented: $confirmDisconnect, titleVisibility: .visible
      ) {
        Button("Disconnect", role: .destructive) {
          dismiss()
          app.disconnect()
        }
      }
  }
}

/// "Compact at", as in the web's agent settings: the token count where an
/// agent's context is summarized; empty is Auto (near the full window).
/// `GET` and `POST /api/settings/agent` with `compactAtTokens`.
struct CompactAtSection: View {
  let client: SmithClient
  /// The Usage sheet shows it below its own Context rows, without a header.
  var header = true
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
      if header { Text("Context") }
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
    // Done closes the sheet with the field still focused.
    .onDisappear(perform: save)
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
