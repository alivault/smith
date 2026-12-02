import SwiftUI

/// A machine's page (Settings → Machines): its state, problem, version,
/// SSH target, and agents, and the web's actions for it (the web's
/// `MachineRow` and machine context menu). The local machine (this hub)
/// has no actions.
struct MachineDetailView: View {
  @Environment(MachinesStore.self) private var machines
  @Environment(\.dismiss) private var dismiss
  let id: String

  @State private var name = ""
  @State private var removing: MachineInfo?
  @State private var actionError: String?
  @State private var busy = false
  @State private var repairing: MachineSetupMode?
  @State private var feedback = 0
  @FocusState private var nameFocused: Bool

  var body: some View {
    Group {
      if let machine = machines.machine(id) {
        form(machine)
      } else {
        ContentUnavailableView(
          "Machine Removed", systemImage: "server.rack",
          description: Text("This hub does not show this machine any more."))
      }
    }
    .navigationTitle(machines.machine(id)?.name ?? "Machine")
    .navigationBarTitleDisplayMode(.inline)
    .alert(
      "Something went wrong", isPresented: Binding(get: { actionError != nil }, set: { if !$0 { actionError = nil } })
    ) {
      Button("OK", role: .cancel) {}
    } message: {
      Text(actionError ?? "")
    }
    .modifier(RemoveMachineDialog(removing: $removing) { machine in run(.remove, machine) })
    .sheet(item: $repairing) { mode in MachineSetupView(mode: mode) }
    .sensoryFeedback(.impact(weight: .light), trigger: feedback)
  }

  private func form(_ machine: MachineInfo) -> some View {
    let hub = machines.hubVersion
    return Form {
      Section {
        LabeledContent("State") {
          HStack(spacing: 6) {
            MachineStateDot(machine: machine)
            Text(machine.stateText)
          }
        }
        LabeledContent("Version") {
          VStack(alignment: .trailing, spacing: 2) {
            Text(machine.shownVersion.map { "Smith \($0)" } ?? "Unknown")
            if let hub, machine.canUpdate(hub: hub) {
              Text("Update available: \(hub)")
                .font(.footnote)
                .foregroundStyle(.orange)
            }
          }
        }
        if machine.isLocal {
          LabeledContent("Role", value: "This hub")
        } else if machine.state == .online, let since = machine.since {
          LabeledContent("Connected") {
            Text(Date(timeIntervalSince1970: since / 1000), style: .relative)
          }
        }
        if !machine.isLocal, let target = machine.target, !target.isEmpty {
          LabeledContent("SSH Target") {
            Text(target)
              .font(.body.monospaced())
              .textSelection(.enabled)
          }
        }
        if let dataDir = machine.dataDir, !dataDir.isEmpty {
          LabeledContent("Data Folder") {
            Text(dataDir).font(.body.monospaced())
          }
        }
        if machine.reachable {
          LabeledContent("Agents", value: agentCounts(machine))
        }
      }

      if let problem = machine.problemText, !problem.isEmpty {
        Section("Problem") {
          Text(problem)
            .foregroundStyle(.red)
            .textSelection(.enabled)
          if let detail = machine.problem?.detail, !detail.isEmpty {
            Text(detail)
              .font(.footnote.monospaced())
              .foregroundStyle(.secondary)
              .textSelection(.enabled)
          }
          if machine.problem?.kind == "update" {
            Text("Tap Update, or run in a terminal on the hub: smith machine update \(machine.label)")
              .font(.footnote)
              .foregroundStyle(.secondary)
              .textSelection(.enabled)
          }
        }
      }

      if machine.update?.state == "failed", let message = machine.update?.message {
        Section {
          Text("The update failed: \(message)")
            .foregroundStyle(.red)
        }
      }

      if !machine.isLocal {
        actions(machine, hub: hub)
        Section {
          TextField("Name", text: $name)
            .focused($nameFocused)
            .submitLabel(.done)
            .onSubmit { rename(machine) }
            .onChange(of: nameFocused) { _, focused in if !focused { rename(machine) } }
            .accessibilityLabel("Name of \(machine.name)")
        } header: {
          Text("Name")
        }
        Section {
          Toggle(
            "Enabled",
            isOn: Binding(get: { machine.enabled }, set: { run($0 ? .enable : .disable, machine) })
          )
          .disabled(busy)
        } footer: {
          Text("A disabled machine stays in the list. The hub does not connect to it.")
        }
        Section {
          Button("Remove \(machine.name)…", role: .destructive) { removing = machine }
        }
      }
    }
    .onAppear { name = machine.label }
    .onChange(of: machine.label) { _, label in if !nameFocused { name = label } }
  }

  @ViewBuilder
  private func actions(_ machine: MachineInfo, hub: String?) -> some View {
    let canUpdate = hub.map { machine.canUpdate(hub: $0) } ?? false
    let canRetry = machine.state != .online && machine.enabled
    if machine.updating || canUpdate || canRetry || machine.canRepair {
      Section {
        if machine.canRepair {
          Button("Repair Connection…", systemImage: "wrench.and.screwdriver") { repairing = .repair(machine.id) }
        }
        if machine.updating {
          HStack(spacing: 8) {
            ProgressView()
            Text(machine.updateStepText)
              .foregroundStyle(.secondary)
          }
        } else if canUpdate, let hub {
          Button("Update to \(hub)", systemImage: "arrow.down.circle") { run(.update, machine) }
            .disabled(busy)
        }
        if canRetry {
          Button("Try Now", systemImage: "arrow.clockwise") { run(.retry, machine) }
            .disabled(busy || machine.state == .connecting)
        }
      }
    }
  }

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

  private func rename(_ machine: MachineInfo) {
    let next = name.trimmingCharacters(in: .whitespacesAndNewlines)
    guard !next.isEmpty, next != machine.label else {
      name = machine.label
      return
    }
    Task {
      do { try await machines.act(machine.id, "rename", ["label": .string(next)]) } catch {
        actionError = error.localizedDescription
        name = machine.label
      }
    }
  }

  private func run(_ action: MachineAction, _ machine: MachineInfo) {
    feedback += 1
    busy = true
    Task {
      defer { busy = false }
      do {
        switch action {
        case .update: try await machines.update([machine.id])
        case .retry: try await machines.act(machine.id, "retry")
        case .enable: try await machines.act(machine.id, "enable")
        case .disable: try await machines.act(machine.id, "disable")
        case .remove:
          try await machines.act(machine.id, "remove")
          dismiss()
        case .copyTarget: UIPasteboard.general.string = machine.target
        }
      } catch {
        actionError = error.localizedDescription
      }
    }
  }
}
