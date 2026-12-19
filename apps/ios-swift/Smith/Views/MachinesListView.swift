import SwiftUI

/// Settings → Machines, as the Wi-Fi and Bluetooth lists: a row for each
/// machine (status dot, name, and one line of state) that leads to its
/// page, with the machine's menu on a long press and swipe actions. Every
/// action comes from `MachineActions`, as in the machine heading's menu.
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
          // Remove asks on the row (the popover points at it).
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

/// A machine in the list: its status dot, its name, and one line: what it
/// does now (an update), "Disabled", its problem, "Update available", or
/// its state.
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

/// A machine's row with its menu, swipe actions, and VoiceOver actions.
/// Its own view, so it reads the command inside its `MachineRemoveAnchor`.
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
      MachineMenuContent(actions: actions, manage: false) { command($0, machine) }
    }
    .swipeActions(edge: .trailing) {
      // Red, but not the destructive role: that role makes the
      // List take the row away at once, and Remove asks first (a
      // canceled Remove lost a row of the list).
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
      ForEach(actions.accessibilityItems(manage: false)) { item in
        Button(item.spokenTitle) { command(item.command, machine) }
      }
    }
  }
}
