import SwiftUI

/// A machine's page (Settings → Machines → a machine), an inset grouped
/// list in the order of the Settings app: a header with the state, then
/// Status, Actions, Settings, and Remove on its own. The actions and their
/// rules come from `MachineActions`, as in the machine heading's menu. The
/// hub can also be renamed.
struct MachineDetailView: View {
  @Environment(MachinesStore.self) private var machines
  @Environment(\.machineCommand) private var command
  @Environment(\.dismiss) private var dismiss
  let id: String

  @State private var name = ""
  @State private var nameError: String?
  @State private var savingForward = false
  @State private var copied = 0
  @FocusState private var nameFocused: Bool

  var body: some View {
    Group {
      if let machine = machines.machine(id) {
        page(machine)
      } else {
        ContentUnavailableView(
          "Machine Removed", icon: .serverRemoved,
          description: Text("This hub does not show this machine any more."))
      }
    }
    .navigationTitle(machines.machine(id)?.name ?? "Machine")
    .navigationBarTitleDisplayMode(.inline)
    .alert(
      "Something went wrong", isPresented: Binding(get: { nameError != nil }, set: { if !$0 { nameError = nil } })
    ) {
      Button("OK", role: .cancel) {}
    } message: {
      Text(nameError ?? "")
    }
    .sensoryFeedback(.success, trigger: copied)
    // Removed (here or elsewhere): back to the list.
    .onChange(of: machines.machine(id) == nil) { _, gone in if gone { dismiss() } }
  }

  private func page(_ machine: MachineInfo) -> some View {
    let actions = MachineActions(machine: machine, hub: machines.hubVersion)
    return List {
      MachineHeaderSection(machine: machine, actions: actions)
      statusSection(machine, actions: actions)
      actionsSection(machine, actions: actions)
      if let enabled = machine.localhostForward {
        Section {
          Toggle("Open Dev Servers at localhost", isOn: Binding(get: { enabled }, set: { value in
            savingForward = true
            Task {
              defer { savingForward = false }
              do { try await machines.act(machine.id, "localhost-forward", ["enabled": .bool(value)]) }
              catch { nameError = error.localizedDescription }
            }
          }))
          .disabled(savingForward)
          NavigationLink("Dev Servers") { DevServersView(client: machines.hub.on(machine.id)) }
        } footer: {
          Text("This setting applies when you use Smith in a browser on \(machine.name).")
          if !machine.isLocal && machine.state == .online && machine.features?.contains("preview-reverse") != true {
            Text("Update Smith on \(machine.name) first.")
          }
        }
      }
      if !machine.isLocal {
        settingsSection(machine)
        if let remove = actions.item(.remove) {
          Section {
            // Its own view in an anchor: the popover points at the button.
            RemoveMachineButton(machine: machine, title: remove.title)
              .modifier(MachineRemoveAnchor())
          }
        }
      }
    }
    .listStyle(.insetGrouped)
    .onAppear { name = machine.label }
    .onChange(of: machine.label) { _, label in if !nameFocused { name = label } }
  }

  // MARK: - Status

  private func statusSection(_ machine: MachineInfo, actions: MachineActions) -> some View {
    Section("Status") {
      LabeledContent("Version", value: machine.shownVersion.map { "Smith \($0)" } ?? "Unknown")
      if machine.updating {
        HStack(spacing: 10) {
          SmithSpinner(size: .md, label: "Updating")
          Text(machine.updateStepText)
            .foregroundStyle(.secondary)
        }
        .accessibilityElement(children: .combine)
      } else if let update = actions.item(.update) {
        Button(update.title, icon: update.icon) { command(.update, machine) }
      }
      if machine.update?.state == "failed", let message = machine.update?.message {
        Text("The update failed: \(message)")
          .font(.subheadline)
          .foregroundStyle(.red)
      }
      if machine.isLocal {
        LabeledContent("Role", value: "This hub")
      } else if machine.state == .online, let since = machine.since {
        LabeledContent("Connected Since") {
          Text(Date(timeIntervalSince1970: since / 1000), format: .dateTime.day().month().hour().minute())
        }
      }
      if machine.reachable {
        LabeledContent("Agents", value: agentCounts(machine))
      }
      if !machine.isLocal, let target = machine.target, !target.isEmpty {
        LabeledContent {
          HStack(spacing: 8) {
            Text(target)
              .font(.body.monospaced())
              .lineLimit(1)
              .truncationMode(.middle)
            Button("Copy", icon: .copy) { copy(target) }
              .labelStyle(.iconOnly)
              .buttonStyle(.borderless)
              .accessibilityLabel("Copy SSH Target")
          }
        } label: {
          Text("SSH Target")
        }
        .contextMenu {
          Button("Copy", icon: .copy) { copy(target) }
        }
        .accessibilityAction(named: "Copy SSH Target") { copy(target) }
      }
      if let dataDir = machine.dataDir, !dataDir.isEmpty {
        LabeledContent("Data Folder") {
          Text(dataDir)
            .font(.body.monospaced())
            .lineLimit(1)
            .truncationMode(.middle)
        }
      }
    }
  }

  // MARK: - Actions

  @ViewBuilder
  private func actionsSection(_ machine: MachineInfo, actions: MachineActions) -> some View {
    let items: [MachineActions.Item] = [
      actions.item(.newAgent),
      machine.isLocal ? actions.item(.rename) : nil,
      actions.item(.retry),
      actions.repairShown ? actions.item(.repair) : nil,
    ].compactMap { $0 }
    if !items.isEmpty {
      Section("Actions") {
        ForEach(items) { item in
          Button(item.title, icon: item.icon) { command(item.command, machine) }
            .disabled(!item.enabled)
        }
      }
    }
  }

  // MARK: - Settings

  private func settingsSection(_ machine: MachineInfo) -> some View {
    Section {
      LabeledContent("Name") {
        TextField("Name", text: $name)
          .multilineTextAlignment(.trailing)
          .autocorrectionDisabled()
          .submitLabel(.done)
          .focused($nameFocused)
          .onSubmit { rename(machine) }
          .onChange(of: nameFocused) { _, focused in if !focused { rename(machine) } }
          .accessibilityLabel("Name")
      }
      Toggle(
        "Enabled",
        isOn: Binding(get: { machine.enabled }, set: { command($0 ? .enable : .disable, machine) })
      )
    } header: {
      Text("Settings")
    } footer: {
      Text("A disabled machine stays in the list. The hub does not connect to it.")
    }
  }

  // MARK: - Helpers

  /// "12 agents · 2 working · 1 waiting" from the machine's live list.
  private func agentCounts(_ machine: MachineInfo) -> String {
    let all = machines.store(machine.id).allAgents
    let statuses = all.map(AgentStatus.init)
    var parts = [all.count == 1 ? "1 agent" : "\(all.count) agents"]
    let working = statuses.filter { $0 == .working }.count
    let waiting = statuses.filter { $0 == .waiting }.count
    if working > 0 { parts.append("\(working) working") }
    if waiting > 0 { parts.append("\(waiting) waiting") }
    return parts.joined(separator: " · ")
  }

  private func copy(_ text: String) {
    UIPasteboard.general.string = text
    copied += 1
  }

  /// The Name row saves when you leave it, as the web's field on blur.
  private func rename(_ machine: MachineInfo) {
    let next = name.trimmingCharacters(in: .whitespacesAndNewlines)
    guard !next.isEmpty, next != machine.label else {
      name = machine.label
      return
    }
    Task {
      do { try await machines.act(machine.id, "rename", ["label": .string(next)]) } catch {
        nameError = error.localizedDescription
        name = machine.label
      }
    }
  }
}

/// The page's header: a large status symbol, the state, and the problem.
private struct MachineHeaderSection: View {
  let machine: MachineInfo
  let actions: MachineActions
  @Environment(\.machineCommand) private var command
  @ScaledMetric(relativeTo: .largeTitle) private var symbolSize: CGFloat = 48
  @State private var showDetail = false

  var body: some View {
    Section {
      VStack(spacing: 14) {
        info
        // Approve in Tailscale, with Try Again next to it.
        if let approve = actions.item(.approve) {
          VStack(spacing: 8) {
            Button {
              command(.approve, machine)
            } label: {
              Label(approve.title, icon: approve.icon)
                .frame(maxWidth: .infinity)
            }
            .buttonStyle(.borderedProminent)
            .controlSize(.large)
            if let retry = actions.item(.retry) {
              Button(retry.title) { command(.retry, machine) }
                .buttonStyle(.bordered)
                .disabled(!retry.enabled)
            }
          }
          .frame(maxWidth: 360)
        }
        if let detail = machine.problem?.detail, !detail.isEmpty {
          // The raw SSH lines only on request.
          Button(showDetail ? "Hide Details" : "Show Details") {
            withAnimation(.snappy) { showDetail.toggle() }
          }
          .font(.footnote)
          .buttonStyle(.borderless)
          if showDetail {
            Text(detail)
              .font(.footnote.monospaced())
              .foregroundStyle(.secondary)
              .frame(maxWidth: .infinity, alignment: .leading)
              .textSelection(.enabled)
          }
        }
      }
      .frame(maxWidth: .infinity)
      .padding(.vertical, 8)
      .listRowBackground(Color.clear)
    }
  }

  /// The symbol, the state, and the problem: one element for VoiceOver.
  private var info: some View {
    VStack(spacing: 8) {
        // It grows with the text.
        Image(icon: symbol)
          .font(.system(size: symbolSize))
          .foregroundStyle(color)
          .symbolRenderingMode(.hierarchical)
          .accessibilityHidden(true)
        Text(machine.stateText)
          .font(.title2.bold())
          .multilineTextAlignment(.center)
        if let problem = machine.problemText, !problem.isEmpty {
          Text(problem)
            .font(.subheadline)
            .foregroundStyle(.secondary)
            .multilineTextAlignment(.center)
            .textSelection(.enabled)
        }
        if machine.approval != nil {
          Text("Tailscale SSH on \(machine.name) asks for a check. Approve it in Tailscale; Smith connects after that.")
            .font(.footnote)
            .foregroundStyle(.secondary)
            .multilineTextAlignment(.center)
        }
        if machine.problem?.kind == "update" {
          Text("Tap Update, or run in a terminal on the hub: smith machine update \(machine.label)")
            .font(.footnote)
            .foregroundStyle(.secondary)
            .multilineTextAlignment(.center)
        }
    }
    .accessibilityElement(children: .combine)
    .accessibilityAddTraits(.isHeader)
  }

  private var symbol: Icon {
    if !machine.enabled { return .paused }
    if machine.approval != nil { return .approved }
    switch machine.state {
    case .online: return .done
    case .connecting: return .connecting
    case .attention: return .warning
    case .offline: return .failed
    case .disabled: return .paused
    }
  }

  private var color: Color {
    if !machine.enabled { return .secondary }
    switch machine.state {
    case .online: return .green
    case .connecting: return .yellow
    case .attention: return .orange
    case .offline, .disabled: return .secondary
    }
  }
}

/// The Remove button of a machine's page (in a `MachineRemoveAnchor`).
private struct RemoveMachineButton: View {
  let machine: MachineInfo
  let title: String
  @Environment(\.machineCommand) private var command

  var body: some View {
    Button(title, role: .destructive) { command(.remove, machine) }
      .frame(maxWidth: .infinity, alignment: .leading)
  }
}
