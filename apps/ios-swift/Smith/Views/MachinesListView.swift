import SwiftUI

struct MachinesListView: View {
  @Environment(MachinesStore.self) private var machines
  @Environment(\.machineCommand) private var command
  @State private var updateError: String?

  var body: some View {
    let hub = machines.hubVersion
    List {
      if let error = machines.fileError {
        Section {
          Label(error, icon: .warning)
            .foregroundStyle(.red)
            .font(.footnote)
        }
      }
      Section {
        ForEach(machines.machines) { machine in
          MachineListEntry(machine: machine, hub: hub)
            .modifier(MachineRemoveAnchor())
        }
      } footer: {
        Text("Add, repair, and update the machines that Smith runs agents on.")
      }
      Section {
        NavigationLink("Forwarded Ports") { ForwardedPortsView(hub: machines.hub) }
        NavigationLink("Dev Servers") { DevServersView(client: machines.hub) }
      }
    }
    .listStyle(.insetGrouped)
    .navigationTitle("Machines")
    .navigationBarTitleDisplayMode(.inline)
    .toolbar {
      let behind = machines.behind
      if !behind.isEmpty {
        ToolbarItem(placement: .topBarTrailing) {
          Button("Update All") { updateAll(behind) }
            .accessibilityLabel("Update All, \(behind.count) \(behind.count == 1 ? "machine" : "machines")")
        }
      }
      ToolbarItem(placement: .topBarTrailing) {
        Button("Add Machine", icon: .add) {
          if let local = machines.machine(SmithClient.localMachine) { command(.addMachine, local) }
        }
      }
    }
    .alert(
      "Something went wrong", isPresented: Binding(get: { updateError != nil }, set: { if !$0 { updateError = nil } })
    ) {
      Button("OK", role: .cancel) {}
    } message: {
      Text(updateError ?? "")
    }
  }

  private func updateAll(_ behind: [MachineInfo]) {
    Task {
      do { try await machines.update(behind.map(\.id)) } catch { updateError = error.localizedDescription }
    }
  }
}

struct MachineListRow: View {
  let machine: MachineInfo
  let hub: String?
  @ScaledMetric(relativeTo: .body) private var dot: CGFloat = 10

  var body: some View {
    HStack(spacing: 12) {
      MachineStateDot(machine: machine, size: dot)
      VStack(alignment: .leading, spacing: 2) {
        Text(machine.name)
        Text(secondary)
          .font(.subheadline)
          .foregroundStyle(.secondary)
          .lineLimit(3)
      }
    }
    .accessibilityElement(children: .combine)
  }

  private var secondary: String {
    if machine.updating { return machine.updateStepText }
    if !machine.enabled { return "Disabled" }
    if machine.approval != nil { return machine.stateText }
    if let problem = machine.problemText, !problem.isEmpty, machine.state != .online { return problem }
    if let hub, machine.canUpdate(hub: hub) { return "Update available" }
    return machine.isLocal ? "\(machine.stateText) · This hub" : machine.stateText
  }
}

private struct MachineListEntry: View {
  let machine: MachineInfo
  let hub: String?
  @Environment(\.machineCommand) private var command

  var body: some View {
    let actions = MachineActions(machine: machine, hub: hub)
    NavigationLink(value: "machine:" + machine.id) {
      MachineListRow(machine: machine, hub: hub)
    }
    .contextMenu {
      MachineMenuContent(actions: actions) { command($0, machine) }
    }
    .swipeActions(edge: .trailing) {
      ForEach(actions.trailingSwipe) { item in
        Button {
          command(item.command, machine)
        } label: {
          Label(item.shortTitle, icon: item.icon)
        }
        .tint(.red)
      }
    }
    .swipeActions(edge: .leading) {
      ForEach(actions.leadingSwipe) { item in
        Button {
          command(item.command, machine)
        } label: {
          Label(item.shortTitle, icon: item.icon)
        }
        .tint(item.command == .update ? .blue : .orange)
      }
    }
    .accessibilityActions {
      ForEach(actions.accessibilityItems) { item in
        Button(item.spokenTitle) { command(item.command, machine) }
      }
    }
  }
}

struct MachineStateDot: View {
  let machine: MachineInfo
  var size: CGFloat = 8

  var body: some View {
    Circle()
      .fill(color)
      .frame(width: size, height: size)
      .accessibilityHidden(true)
  }

  private var color: Color {
    if !machine.enabled { return Color(.tertiaryLabel) }
    switch machine.state {
    case .online: return .green
    case .attention: return .orange
    case .connecting: return .yellow
    case .offline, .disabled: return Color(.tertiaryLabel)
    }
  }
}
