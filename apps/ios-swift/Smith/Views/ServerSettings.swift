import SwiftUI

nonisolated struct MachineResources: Decodable {
  struct Memory: Decodable {
    struct Pressure: Decodable { let some, full: Double }
    let total, free: Int64
    let pressure: Pressure?
  }
  struct Process: Decodable {
    let pid: Int
    let rss: Int64
    let heapUsed: Int64?
    let uptime: Double?
  }
  struct Terminals: Decodable {
    let backend: String
    let fallback: String?
    let shells, jobs, exited, screens: Int
    let backlogBytes: Int64
  }
  struct Browser: Decodable {
    let contexts: Int
    let running: Bool
    let rss: Int64
  }
  struct Job: Decodable, Identifiable {
    let id, name, agentId: String
    let agentTitle, project: String?
    let archived: Bool?
    let pid: Int?
    let memory: Int64?
    let scoped: Bool
    let processes: Int
  }
  let machine: Memory
  let server: Process
  let ptyHost: Process?
  let terminals: Terminals
  let jobs: [Job]
  let browser: Browser?
}

struct MachineResourcesView: View {
  let client: SmithClient
  @State private var request = SettingsRequest<MachineResources>()
  @Environment(\.scenePhase) private var phase

  var body: some View {
    Form {
      if request.value == nil || request.error != nil { request.status(retry: load) }
      if let data = request.value {
        Section("Machine • \(client.machine)") {
          LabeledContent("Free Memory", value: "\(bytes(data.machine.free)) of \(bytes(data.machine.total))")
          if let pressure = data.machine.pressure {
            LabeledContent("Memory Pressure (Some)", value: "\(pressure.some)%")
            LabeledContent("Memory Pressure (Full)", value: "\(pressure.full)%")
          }
        }
        process("Smith", data.server)
        if let host = data.ptyHost { process("Terminal Host", host) }
        terminals(data.terminals)
        if let browser = data.browser {
          Section("Browser") {
            LabeledContent("Status", value: browser.running ? "Running" : "Stopped")
            LabeledContent("Contexts", value: browser.contexts.formatted())
            LabeledContent("Memory", value: bytes(browser.rss))
          }
        }
        Section("Jobs") {
          if data.jobs.isEmpty { Text("No running jobs").foregroundStyle(.secondary) }
          ForEach(data.jobs) { job in
            NavigationLink {
              ResourceJobView(client: client, job: job)
            } label: {
              VStack(alignment: .leading) {
                Text(job.name)
                Text(
                  [job.agentTitle ?? job.agentId, job.project, job.archived == true ? "Archived" : nil]
                    .compactMap { $0 }.joined(separator: " · ")
                ).font(.footnote).foregroundStyle(.secondary)
                Text(
                  [
                    job.memory.map(bytes), job.pid.map { "PID \($0)" }, "\(job.processes) processes",
                    job.scoped ? "Scoped" : nil,
                  ]
                  .compactMap { $0 }.joined(separator: " · ")
                ).font(.caption).foregroundStyle(.secondary)
              }
            }
          }
        }
      }
    }
    .navigationTitle("Resources")
    .refreshable { await load() }
    .task(id: phase) {
      while phase == .active && !Task.isCancelled {
        await load()
        try? await Task.sleep(for: .seconds(5))
      }
    }
  }

  private func load() async { await request.run { try await client.get("/api/resources") } }
  private func bytes(_ count: Int64) -> String { ByteCountFormatter.string(fromByteCount: count, countStyle: .memory) }

  private func process(_ title: String, _ value: MachineResources.Process) -> some View {
    Section(title) {
      LabeledContent("PID", value: String(value.pid))
      LabeledContent("Memory", value: bytes(value.rss))
      if let heap = value.heapUsed { LabeledContent("Heap", value: bytes(heap)) }
      if let uptime = value.uptime { LabeledContent("Uptime", value: Duration.seconds(uptime).formatted()) }
    }
  }

  private func terminals(_ value: MachineResources.Terminals) -> some View {
    Section("Terminals") {
      LabeledContent("Backend", value: value.backend)
      if let reason = value.fallback { Text(reason).font(.footnote) }
      LabeledContent("Shells", value: String(value.shells))
      LabeledContent("Jobs", value: String(value.jobs))
      LabeledContent("Exited", value: String(value.exited))
      LabeledContent("Screens", value: String(value.screens))
      LabeledContent("Backlog", value: bytes(value.backlogBytes))
    }
  }
}

private struct ResourceJobView: View {
  let job: MachineResources.Job
  @State private var store: ConversationStore

  init(client: SmithClient, job: MachineResources.Job) {
    self.job = job
    _store = State(initialValue: ConversationStore(client: client, context: UUID().uuidString, agentPath: job.agentId))
  }

  var body: some View {
    JobOutputView(jobId: job.id).environment(store).onAppear { store.refreshPanel() }
  }
}

nonisolated struct UpdateStatus: Decodable {
  let current, installed, channel, install: String
  let check, checking, installing, available: Bool
  let latest, command, checkedAt, error: String?
}

nonisolated struct UpdateHealth: Decodable {
  struct Pending: Decodable {
    let available: Bool
    let version: String?
  }
  let version: String
  let pid: Int?
  let startedAt: String?
  let restart: JSONValue?
  let update: Pending?
}

struct ServerUpdateView: View {
  let client: SmithClient
  @Environment(AppModel.self) private var app
  @State private var health: UpdateHealth?
  @State private var request = SettingsRequest<UpdateStatus>()
  @State private var confirmRestart = false
  @State private var confirmInstall = false
  @State private var message: String?
  private let route = "/api/system/update"

  var body: some View {
    Form {
      request.status(retry: load)
      if let message { Text(message) }
      if let health {
        Section("Smith • \(client.machine)") {
          LabeledContent("Running", value: health.version)
          if health.update?.available == true { Text("Restart to use the installed update.") }
          if health.restart != nil {
            Button("Restart Server", role: .destructive) { confirmRestart = true }
              .disabled(request.value?.installing == true)
              .confirmationDialog(
                "Restart Smith on \(client.machine)?", isPresented: $confirmRestart, titleVisibility: .visible
              ) {
                Button("Restart Now", role: .destructive) { execute(install: false) }
              } message: {
                Text("Smith disconnects all clients now. Interrupted turns continue after restart.")
              }
          }
        }
      }
      if let status = request.value { release(status) }
    }
    .disabled(request.busy)
    .navigationTitle("Server")
    .task { await load() }
    .refreshable { await load() }
  }

  @ViewBuilder private func release(_ status: UpdateStatus) -> some View {
    Section("Updates") {
      LabeledContent("Installed", value: "\(status.installed) (\(status.install))")
      if let version = status.latest { LabeledContent("Latest", value: version) }
      if let checkedAt = status.checkedAt { LabeledContent("Last Checked", value: checkedAt) }
      if let error = status.error { Text(error).foregroundStyle(.red) }
      if status.installing { ProgressView("Installing…") }
      if status.available, let latest = status.latest {
        if status.install == "npm" {
          Button("Install \(latest)") { confirmInstall = true }
            .confirmationDialog(
              "Update Smith on \(client.machine)?", isPresented: $confirmInstall, titleVisibility: .visible
            ) {
              Button(health?.restart != nil ? "Install and Restart" : "Install") { execute(install: true) }
            } message: {
              Text("Restarting disconnects all clients. Interrupted turns continue after restart.")
            }
        } else if let command = status.command {
          Text("Run on \(client.machine):")
          Text(command).font(.callout.monospaced()).textSelection(.enabled)
          Button("Copy Command") { UIPasteboard.general.string = command }
        }
      }
      Button(status.checking ? "Checking…" : "Check for Updates") { change("check", [:]) }
    }.disabled(status.installing || status.checking)
    Section {
      Picker(
        "Channel", selection: Binding(get: { status.channel }, set: { change("settings", ["channel": .string($0)]) })
      ) {
        Text("Stable").tag("stable")
        Text("Preview").tag("preview")
      }
      Toggle(
        "Check Automatically", isOn: Binding(get: { status.check }, set: { change("settings", ["check": .bool($0)]) }))
    }.disabled(status.installing || status.checking)
  }

  private func load() async {
    await request.run {
      health = try await client.get("/api/system/health")
      return try await monitor(client.get(route))
    }
  }

  private func change(_ action: String, _ body: [String: JSONValue]) {
    message = nil
    Task {
      await request.run {
        let result = try await monitor(client.post("\(route)/\(action)", body, as: UpdateStatus.self))
        if action == "check", !result.available, result.error == nil { message = "Smith is up to date." }
        return result
      }
    }
  }

  private func monitor(_ initial: UpdateStatus) async throws -> UpdateStatus {
    var status = initial
    let deadline = ContinuousClock.now + .seconds(900)
    while status.installing || status.checking {
      request.value = status
      guard ContinuousClock.now < deadline else { throw URLError(.timedOut) }
      try await Task.sleep(for: .milliseconds(1500))
      status = try await client.get(route)
    }
    return status
  }

  private func execute(install: Bool) {
    Task {
      message = nil
      await request.run {
        if install {
          let status = try await monitor(client.post(route + "/install", as: UpdateStatus.self))
          request.value = status
          if status.error != nil { return status }
        }
        let before: UpdateHealth = try await client.get("/api/system/health")
        if before.restart == nil {
          message = "Restart Smith manually on \(client.machine)."
          return try await client.get(route)
        }
        try await client.post("/api/system/restart", ["now": .bool(true)])
        message = "Waiting for Smith to restart…"
        defer { if message == "Waiting for Smith to restart…" { message = nil } }
        let deadline = ContinuousClock.now + .seconds(120)
        while ContinuousClock.now < deadline {
          try await Task.sleep(for: .seconds(1))
          guard let after: UpdateHealth = try? await client.get("/api/system/health", timeout: 5),
            after.pid != before.pid || after.startedAt != before.startedAt
          else { continue }
          health = after
          message = "Smith \(after.version) restarted."
          if !client.isRemote { await app.refreshHealth() }
          return try await client.get(route)
        }
        throw APIError(status: 0, message: "Smith did not restart in time. Check the server log.")
      }
    }
  }
}
