import SwiftUI

/// What the setup sheet does: add a machine, or repair one.
enum MachineSetupMode: Identifiable, Hashable {
  case add
  case repair(String)

  var id: String {
    switch self {
    case .add: "add"
    case .repair(let machine): "repair:" + machine
    }
  }
}

/// Add Machine and Repair Connection, as the web's `MachineSetupDialog`:
/// a form (add), then the hub's setup job, live from its event stream, as
/// a list of steps. The job's questions (the host key, to install or
/// update Smith) show in the sheet with their buttons. A step that needs a
/// terminal (SSH asks for a password) runs in a job on the hub.
struct MachineSetupView: View {
  @Environment(MachinesStore.self) private var machines
  @Environment(\.dismiss) private var dismiss
  @Environment(\.openURL) private var openURL
  let mode: MachineSetupMode

  @State private var target = ""
  @State private var label = ""
  @State private var dataDir = ""
  @State private var advanced = false
  @State private var job: SetupJob?
  @State private var terminal: TerminalSession?
  @State private var terminalError: String?
  @State private var starting = false
  @State private var startError: String?
  @State private var answering = false
  @State private var confirmCancel = false
  @State private var showDetail = false
  @State private var devices: TailnetDevices?
  @State private var streamTask: Task<Void, Never>?
  @State private var succeeded = 0
  @FocusState private var targetFocused: Bool

  private var hub: SmithClient { machines.hub }

  private var repairing: MachineInfo? {
    if case .repair(let id) = mode { return machines.machine(id) }
    return nil
  }

  private var name: String {
    if let job { return job.label }
    if let repairing { return repairing.name }
    let typed = label.trimmingCharacters(in: .whitespaces)
    if !typed.isEmpty { return typed }
    let fromTarget = MachineSetup.labelFromTarget(target)
    return fromTarget.isEmpty ? "the machine" : fromTarget
  }

  private var title: String {
    if case .add = mode { return "Add Machine" }
    return "Repair Connection to \(name)"
  }

  private var showForm: Bool {
    if case .add = mode { return job == nil }
    return false
  }

  /// A step runs or a question waits: Cancel asks first.
  private var running: Bool { job.map { !$0.ended } ?? false }

  var body: some View {
    NavigationStack {
      Form {
        if showForm {
          form
        } else if let job {
          progress(job)
        } else if let startError {
          Section {
            Label(startError, icon: .warning).foregroundStyle(.red)
          }
        } else {
          Section {
            HStack(spacing: 8) {
              SmithSpinner(size: .md, label: "Starting")
              Text("Starting…").foregroundStyle(.secondary)
            }
          }
        }
      }
      .navigationTitle(title)
      .navigationBarTitleDisplayMode(.inline)
      .scrollEdgeEffectStyle(.soft, for: .all)
      .toolbar { toolbar }
      .interactiveDismissDisabled(running || starting)
      .sheet(item: $terminal) { session in
        SetupTerminal(session: session) {
          terminal = nil
          if session.succeeded { finished() }
        }
      }
      .confirmationDialog(
        "Stop the setup of \(name)?", isPresented: $confirmCancel, titleVisibility: .visible
      ) {
        Button("Stop Setup", role: .destructive) { cancel() }
        Button("Continue", role: .cancel) {}
      } message: {
        Text("The hub stops the step that runs now. You can start it again later.")
      }
      .sensoryFeedback(.success, trigger: succeeded)
    }
    .task {
      if case .repair = mode, job == nil, !starting { await start() }
    }
    .onDisappear { streamTask?.cancel() }
  }

  // MARK: - Form

  @ViewBuilder
  private var form: some View {
    Section {
      TextField("user@host", text: $target)
        .textInputAutocapitalization(.never)
        .autocorrectionDisabled()
        .keyboardType(.URL)
        .font(.body.monospaced())
        .focused($targetFocused)
        .submitLabel(.go)
        .onSubmit { Task { await start() } }
        .accessibilityLabel("SSH target")
    } header: {
      Text("SSH Target")
    } footer: {
      let problem = target.isEmpty ? nil : MachineSetup.targetProblem(target)
      Text(problem ?? "A host alias, user@host, a Tailscale MagicDNS name, or ssh://user@host:port.")
        .foregroundStyle(problem == nil ? AnyShapeStyle(.secondary) : AnyShapeStyle(.red))
    }
    tailnetSection
    Section("Name") {
      TextField(MachineSetup.labelFromTarget(target).isEmpty ? "workbox" : MachineSetup.labelFromTarget(target), text: $label)
        .autocorrectionDisabled()
    }
    Section {
      DisclosureGroup("Advanced", isExpanded: $advanced) {
        TextField("~/.smith", text: $dataDir)
          .textInputAutocapitalization(.never)
          .autocorrectionDisabled()
          .font(.body.monospaced())
          .accessibilityLabel("Data folder on the machine")
      }
    } footer: {
      if advanced { Text("The data folder of Smith on the machine.") }
    }
    if let startError {
      Section {
        Label(startError, icon: .warning).foregroundStyle(.red)
      }
    }
    Section {
    } footer: {
      Text(
        "The hub connects with SSH, installs Smith there if you agree, and starts it. Smith uses your SSH config, keys, and agent, and does not store passwords. Anyone who can open this hub can run commands on its machines."
      )
    }
    .task {
      targetFocused = true
      devices = await hub.tailnetDevices()
    }
  }

  /// The online computers of the tailnet that are not machines yet. A tap
  /// puts the name into the SSH target.
  @ViewBuilder
  private var tailnetSection: some View {
    if let devices {
      if devices.available == false {
        if let reason = devices.reason, reason != "Tailscale is not installed" {
          Section("Tailnet Devices") { Text(reason + ".").foregroundStyle(.secondary) }
        }
      } else {
        let candidates = MachineSetup.candidates(devices, machines: machines.machines)
        if !candidates.isEmpty {
          Section("Tailnet Devices") {
            ForEach(candidates) { device in
              Button {
                target = MachineSetup.tailnetTarget(current: target, name: device.name)
              } label: {
                HStack(spacing: 12) {
                  // The label color, not the button's tint.
                  Image(icon: .computer)
                    .foregroundStyle(Color(.secondaryLabel))
                    .frame(width: 24)
                  VStack(alignment: .leading, spacing: 2) {
                    Text(device.name).foregroundStyle(Color(.label))
                    Text([device.dnsName, device.os].compactMap { $0 }.joined(separator: " · "))
                      .font(.footnote)
                      .foregroundStyle(Color(.secondaryLabel))
                      .lineLimit(1)
                  }
                  Spacer(minLength: 8)
                  if let version = device.smith?.version {
                    Text("Smith \(version)")
                      .font(.footnote)
                      .foregroundStyle(Color(.secondaryLabel))
                  }
                }
              }
              .accessibilityHint("Puts this device into the SSH target.")
            }
          }
        }
      }
    }
  }

  // MARK: - Progress

  @ViewBuilder
  private func progress(_ job: SetupJob) -> some View {
    Section {
      ForEach(MachineSetup.rows(job)) { row in
        StepRowView(row: row)
      }
    } header: {
      Text("Steps")
    } footer: {
      if case .add = mode {
        Text("Setting up \(job.label) (\(job.target)).")
      } else {
        Text("The hub connects to \(job.label) again and starts Smith there if it does not run.")
      }
    }
    if let approval = job.approval, !job.ended {
      approvalSection(message: approval.message, url: approval.url.flatMap(URL.init(string:)), after: "The setup continues after that.")
    }
    if let prompt = job.prompt {
      promptSection(prompt, job: job)
    }
    if job.state == "done" {
      Section {
        Label(
          job.kind == "add" ? "Added \(job.label)" : "\(job.label) is connected",
          icon: .done
        )
        .foregroundStyle(.green)
        .font(.headline)
      }
    }
    if job.state == "failed", let error = job.error {
      failure(error, job: job)
    }
  }

  @ViewBuilder
  private func promptSection(_ prompt: SetupJob.Prompt, job: SetupJob) -> some View {
    let (title, confirm) = MachineSetup.promptTitle(prompt, label: job.label)
    Section {
      if prompt.kind == "host-key" {
        Text(
          "SSH does not know this machine yet. Trust it only when the fingerprint is the same as on the machine, for example from ssh-keygen -lf /etc/ssh/ssh_host_\(MachineSetup.keyTypeLabel(prompt.keyType ?? "").lowercased())_key.pub."
        )
        .font(.subheadline)
        LabeledContent("Host", value: (prompt.host ?? "") + (prompt.port.map { $0 != 22 ? ":\($0)" : "" } ?? ""))
        LabeledContent("Key Type", value: MachineSetup.keyTypeLabel(prompt.keyType ?? ""))
        VStack(alignment: .leading, spacing: 4) {
          Text("Fingerprint")
          Text(prompt.fingerprint ?? "")
            .font(.footnote.monospaced())
            .foregroundStyle(.secondary)
            .textSelection(.enabled)
        }
      } else {
        Text(MachineSetup.promptText(prompt, label: job.label))
          .font(.subheadline)
      }
      HStack {
        Button("Cancel", role: .cancel) { answer(prompt, yes: false) }
          .buttonStyle(.bordered)
        Spacer()
        Button(confirm) { answer(prompt, yes: true) }
          .buttonStyle(.borderedProminent)
      }
      .disabled(answering)
    } header: {
      Text(title)
        .font(.headline)
        .foregroundStyle(Color(.label))
        .textCase(nil)
    }
  }

  /// SSH waits for a Tailscale SSH check (the web's `SetupApprovalCard`),
  /// or failed because nobody approved it in time.
  private func approvalSection(message: String, url: URL?, after: String, detail: String? = nil) -> some View {
    Section {
      Text("\(message) Approve the connection in Tailscale. \(after)")
        .font(.subheadline)
      if let url {
        Button {
          openURL(url)
        } label: {
          Label("Approve in Tailscale", icon: .approve)
            .frame(maxWidth: .infinity)
        }
        .buttonStyle(.borderedProminent)
        .controlSize(.large)
      }
      if let detail, !detail.isEmpty {
        DisclosureGroup("Details", isExpanded: $showDetail) {
          Text(detail)
            .font(.footnote.monospaced())
            .foregroundStyle(.secondary)
            .textSelection(.enabled)
        }
      }
    } header: {
      Text("Needs Approval")
    }
  }

  @ViewBuilder
  private func failure(_ error: SetupJob.Failure, job: SetupJob) -> some View {
    let approval = TailscaleCheck.approval(
      reason: error.reason, message: error.message, detail: error.detail, url: error.url)
    if let approval {
      approvalSection(
        message: error.reason == TailscaleCheck.reason ? error.message : "Tailscale SSH needs approval.",
        url: approval.url, after: "Then tap Try Again.", detail: error.detail)
    } else if error.canceled == true {
      Section { Text(error.message).foregroundStyle(.secondary) }
    } else {
      Section {
        Label(error.message, icon: .warning)
          .foregroundStyle(.red)
        if error.needsTerminal == true {
          Text("Run the same command on the hub. Enter the SSH password when the terminal asks for it.")
          Button("Open in Terminal", systemImage: "terminal") {
            Task { await openTerminal(job) }
          }
          .disabled(starting)
          if starting { ProgressView() }
          if let terminalError { Text(terminalError).foregroundStyle(.red) }
        }
        if let url = error.url.flatMap(URL.init(string:)) {
          Link(destination: url) { Label("Approve the connection", icon: .externalLink) }
        }
        if let detail = error.detail, !detail.isEmpty {
          DisclosureGroup("Details", isExpanded: $showDetail) {
            Text(detail)
              .font(.footnote.monospaced())
              .foregroundStyle(.secondary)
              .textSelection(.enabled)
          }
        }
      }
    }
    Section {
      let approval = TailscaleCheck.approval(
        reason: job.error?.reason, message: job.error?.message, detail: job.error?.detail, url: job.error?.url)
      Button(approval != nil ? "Try Again" : "Retry", icon: .reconnect) { Task { await retry(job) } }
        .disabled(starting)
      if case .add = mode, job.added != true {
        Button("Back", icon: .back) {
          streamTask?.cancel()
          self.job = nil
          startError = nil
        }
      }
    }
  }

  // MARK: - Toolbar

  @ToolbarContentBuilder
  private var toolbar: some ToolbarContent {
    ToolbarItem(placement: .cancellationAction) {
      if job?.state == "done" {
        EmptyView()
      } else {
        Button(job?.ended == true ? "Close" : "Cancel", role: .cancel) {
          if running { confirmCancel = true } else { dismiss() }
        }
      }
    }
    ToolbarItem(placement: .confirmationAction) {
      if showForm {
        if starting {
          SmithSpinner(size: .md, label: "Starting")
        } else {
          Button("Add") { Task { await start() } }
            .disabled(MachineSetup.targetProblem(target) != nil)
        }
      } else if job?.state == "done" {
        Button("Done") { dismiss() }
      }
    }
  }

  // MARK: - Calls

  private func openTerminal(_ job: SetupJob) async {
    guard !starting else { return }
    starting = true
    terminalError = nil
    defer { starting = false }
    struct Answer: Decodable { let jobId: String }
    do {
      let answer = try await hub.post("/api/machines/setup/\(encoded(job.id))/terminal", as: Answer.self)
      let api = AgentAPI(client: hub, context: "machine-setup-\(job.id)", agentPath: "")
      terminal = TerminalSession(api: api, job: answer.jobId, title: job.label)
    } catch {
      terminalError = error.localizedDescription
    }
  }

  private func start() async {
    guard !starting else { return }
    if case .add = mode, MachineSetup.targetProblem(target) != nil { return }
    starting = true
    startError = nil
    defer { starting = false }
    struct Answer: Decodable { var job: SetupJob }
    do {
      let answer: Answer
      switch mode {
      case .add:
        var body: [String: JSONValue] = ["target": .string(target.trimmingCharacters(in: .whitespaces))]
        let name = label.trimmingCharacters(in: .whitespaces)
        if !name.isEmpty { body["label"] = .string(name) }
        let folder = dataDir.trimmingCharacters(in: .whitespaces)
        if !folder.isEmpty { body["dataDir"] = .string(folder) }
        answer = try await hub.post("/api/machines/setup", body, as: Answer.self)
      case .repair(let id):
        answer = try await hub.post("/api/machines/\(encoded(id))/repair", as: Answer.self)
      }
      follow(answer.job)
    } catch {
      startError = error.localizedDescription
    }
  }

  private func retry(_ job: SetupJob) async {
    if job.kind == "add" && job.added != true {
      await start()
    } else {
      // An added machine, or a repair: repair it.
      streamTask?.cancel()
      starting = true
      defer { starting = false }
      struct Answer: Decodable { var job: SetupJob }
      do {
        let answer: Answer = try await hub.post("/api/machines/\(encoded(job.machineId))/repair", as: Answer.self)
        follow(answer.job)
      } catch {
        startError = error.localizedDescription
      }
    }
  }

  /// The job, live from its event stream (it sends the whole job first,
  /// also after a reconnect).
  private func follow(_ first: SetupJob) {
    terminalError = nil
    job = first
    streamTask?.cancel()
    let url = hub.url("/api/machines/setup/\(encoded(first.id))/events")
    streamTask = Task {
      for await message in EventStream.open(url: url, resume: false) {
        guard case .event(.machineSetup(let next)) = message, next.id == first.id else { continue }
        let wasDone = job?.state == "done"
        job = next
        if next.state == "done" && !wasDone { finished() }
        if next.ended { break }
      }
    }
  }

  /// Success: the machine is in the list (machine events); the sheet
  /// shows it and closes.
  private func finished() {
    succeeded += 1
    Task {
      try? await Task.sleep(for: .seconds(1.5))
      dismiss()
    }
  }

  private func answer(_ prompt: SetupJob.Prompt, yes: Bool) {
    guard let job else { return }
    answering = true
    Task {
      defer { answering = false }
      do {
        try await hub.post(
          "/api/machines/setup/\(encoded(job.id))/answer", ["prompt": .string(prompt.id), "yes": .bool(yes)])
      } catch {
        startError = error.localizedDescription
      }
    }
  }

  private func cancel() {
    guard let job else { return dismiss() }
    Task {
      try? await hub.post("/api/machines/setup/\(encoded(job.id))/cancel")
      dismiss()
    }
  }

  private func encoded(_ id: String) -> String {
    id.addingPercentEncoding(withAllowedCharacters: .urlPathAllowed) ?? id
  }
}

/// One step: its state as an icon, its label, and its detail.
private struct StepRowView: View {
  let row: MachineSetup.StepRow

  var body: some View {
    HStack(alignment: .firstTextBaseline, spacing: 10) {
      icon
        .frame(width: 20)
      VStack(alignment: .leading, spacing: 2) {
        Text(row.label)
          .foregroundStyle(row.state == "pending" ? AnyShapeStyle(.secondary) : AnyShapeStyle(Color(.label)))
        if let detail = row.detail {
          Text(detail)
            .font(.footnote)
            .foregroundStyle(.secondary)
        }
      }
    }
    .accessibilityElement(children: .combine)
    .accessibilityValue(stateText)
  }

  @ViewBuilder
  private var icon: some View {
    switch row.state {
    case "running": SmithSpinner(size: .sm, label: "Running")
    case "done": Image(icon: .done).foregroundStyle(.green)
    case "failed": Image(icon: .failed).foregroundStyle(.red)
    case "skipped": Image(icon: .skipped).foregroundStyle(.secondary)
    default: Image(icon: .notStarted).foregroundStyle(.tertiary)
    }
  }

  private var stateText: String {
    switch row.state {
    case "running": "Running"
    case "done": "Done"
    case "failed": "Failed"
    case "skipped": "Skipped"
    default: "Pending"
    }
  }
}
