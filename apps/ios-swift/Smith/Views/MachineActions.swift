import SwiftUI

enum MachineCommand: String, Hashable, CaseIterable {
  case approve, newAgent, update, retry, repair, copyTarget, manage, addMachine, rename, enable, disable, remove
}

struct MachineActions {
  let machine: MachineInfo
  let hub: String?

  struct Item: Identifiable {
    var command: MachineCommand
    var title: String
    var icon: Icon
    var role: ButtonRole?
    var enabled = true
    var id: MachineCommand { command }

    var shortTitle: String {
      switch command {
      case .remove: "Remove"
      case .update: "Update"
      case .approve: "Approve"
      case .enable: "Enable"
      case .disable: "Disable"
      default: title
      }
    }

    var spokenTitle: String { title.replacingOccurrences(of: "…", with: "") }
  }

  private var remote: Bool { !machine.isLocal }

  func item(_ command: MachineCommand) -> Item? {
    let name = machine.name
    switch command {
    case .approve:
      guard machine.approval?.url != nil else { return nil }
      return Item(command: command, title: "Approve in Tailscale", icon: .approve)
    case .newAgent:
      return Item(
        command: command, title: "New Agent on \(name)", icon: .newAgent,
        enabled: machine.state == .online)
    case .update:
      if machine.updating {
        return Item(command: command, title: machine.updateStepText, icon: .update, enabled: false)
      }
      guard let hub, machine.canUpdate(hub: hub) else { return nil }
      return Item(command: command, title: "Update to \(hub)", icon: .update)
    case .retry:
      guard remote else { return nil }
      return Item(
        command: command, title: machine.approval != nil ? "Try Again" : "Reconnect", icon: .reconnect,
        enabled: machine.enabled && machine.state != .connecting)
    case .repair:
      guard remote else { return nil }
      return Item(
        command: command, title: "Repair Connection…", icon: .repair,
        enabled: machine.enabled)
    case .copyTarget:
      guard remote, let target = machine.target, !target.isEmpty else { return nil }
      return Item(command: command, title: "Copy SSH Target", icon: .copy)
    case .manage:
      return Item(command: command, title: "Manage Machines…", icon: .manage)
    case .addMachine:
      return Item(command: command, title: "Add Machine…", icon: .add)
    case .rename:
      return Item(command: command, title: "Rename…", icon: .rename)
    case .enable:
      guard remote, !machine.enabled else { return nil }
      return Item(command: command, title: "Enable", icon: .enable)
    case .disable:
      guard remote, machine.enabled else { return nil }
      return Item(command: command, title: "Disable", icon: .disable)
    case .remove:
      guard remote else { return nil }
      return Item(command: command, title: "Remove \(name)…", icon: .delete, role: .destructive)
    }
  }

  var repairShown: Bool { machine.canRepair }

  var leadingSwipe: [Item] {
    [item(.approve), item(.disable) ?? item(.enable), machine.updating ? nil : item(.update)].compactMap { $0 }
  }

  var trailingSwipe: [Item] { [item(.remove)].compactMap { $0 } }

  func accessibilityItems(manage: Bool) -> [Item] {
    let order: [MachineCommand] =
      [.approve, .newAgent, .update, .retry, .repair, .copyTarget] + (manage ? [.manage] : [])
      + [.addMachine, .rename, .enable, .disable, .remove]
    return order.compactMap { item($0) }.filter(\.enabled)
  }
}

struct MachineMenuContent: View {
  let actions: MachineActions
  var manage = true
  let perform: (MachineCommand) -> Void

  var body: some View {
    let machine = actions.machine
    Section(machine.name) {
      Text(machine.statusText())
      if let problem = machine.problemText, !problem.isEmpty { Text(problem) }
    }
    if let approve = actions.item(.approve) {
      button(approve)
      if let retry = actions.item(.retry) { button(retry) }
    }
    if actions.repairShown, let repair = actions.item(.repair) { button(repair) }
    Section {
      items([.newAgent, .update])
    }
    if !machine.isLocal {
      Menu("Connection", icon: .connection) {
        items(machine.approval?.url != nil ? [.retry, .copyTarget] : [.retry, .repair, .copyTarget])
      }
    }
    Section {
      items((manage ? [.manage] : []) + [.addMachine, .rename, .enable, .disable])
    }
    items([.remove])
  }

  @ViewBuilder
  private func items(_ commands: [MachineCommand]) -> some View {
    ForEach(commands.compactMap { actions.item($0) }) { item in button(item) }
  }

  private func button(_ item: MachineActions.Item) -> some View {
    Button(item.title, icon: item.icon, role: item.role) { perform(item.command) }
      .disabled(!item.enabled)
  }
}

struct MachineActionHost: ViewModifier {
  @Environment(MachinesStore.self) private var machines
  @Environment(\.openURL) private var openURL
  var newAgent: (String) -> Void
  var manage: (String) -> Void = { _ in }

  @State private var renaming: MachineInfo?
  @State private var newName = ""
  @State private var removing: MachineInfo?
  @State private var setupMode: MachineSetupMode?
  @State private var error: String?
  @State private var feedback = 0

  func body(content: Content) -> some View {
    content
      .environment(
        \.machineCommand,
        MachineCommandAction(
          { command, machine in perform(command, machine) },
          confirmedRemove: { machine in run(machine) { try await machines.act(machine.id, "remove") } }))
      .alert("Rename Machine", isPresented: Binding(get: { renaming != nil }, set: { if !$0 { renaming = nil } })) {
        TextField("Name", text: $newName)
        Button("Cancel", role: .cancel) {}
        Button("Rename") { rename() }
          .disabled(renaming?.isLocal != true && newName.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty)
      } message: {
        if renaming?.isLocal == true { Text("Leave the name empty to restore the hub’s default name.") }
      }
      .modifier(RemoveMachineDialog(removing: $removing) { machine in run(machine) { try await machines.act(machine.id, "remove") } })
      .sheet(item: $setupMode) { mode in MachineSetupView(mode: mode) }
      .alert("Something went wrong", isPresented: Binding(get: { error != nil }, set: { if !$0 { error = nil } })) {
        Button("OK", role: .cancel) {}
      } message: {
        Text(error ?? "")
      }
      .sensoryFeedback(.impact(weight: .light), trigger: feedback)
  }

  private func perform(_ command: MachineCommand, _ machine: MachineInfo) {
    switch command {
    case .approve:
      if let url = machine.approval?.url { openURL(url) }
    case .newAgent: newAgent(machine.id)
    case .manage: manage(machine.id)
    case .addMachine: setupMode = .add
    case .repair: setupMode = .repair(machine.id)
    case .rename:
      newName = machine.label
      renaming = machine
    case .remove: removing = machine
    case .copyTarget:
      UIPasteboard.general.string = machine.target
      feedback += 1
    case .update: run(machine) { try await machines.update([machine.id]) }
    case .retry: run(machine) { try await machines.act(machine.id, "retry") }
    case .enable: run(machine) { try await machines.act(machine.id, "enable") }
    case .disable: run(machine) { try await machines.act(machine.id, "disable") }
    }
  }

  private func run(_ machine: MachineInfo, _ call: @escaping () async throws -> Void) {
    feedback += 1
    Task {
      do { try await call() } catch { self.error = error.localizedDescription }
    }
  }

  private func rename() {
    guard let machine = renaming else { return }
    let name = newName.trimmingCharacters(in: .whitespacesAndNewlines)
    renaming = nil
    guard machine.isLocal || !name.isEmpty, name != machine.label else { return }
    run(machine) { try await machines.act(machine.id, "rename", ["label": .string(name)]) }
  }
}

struct MachineCommandAction {
  var run: (MachineCommand, MachineInfo) -> Void = { _, _ in }
  var confirmedRemove: (MachineInfo) -> Void = { _ in }

  init(
    _ run: @escaping (MachineCommand, MachineInfo) -> Void = { _, _ in },
    confirmedRemove: @escaping (MachineInfo) -> Void = { _ in }
  ) {
    self.run = run
    self.confirmedRemove = confirmedRemove
  }

  func callAsFunction(_ command: MachineCommand, _ machine: MachineInfo) { run(command, machine) }
}

extension EnvironmentValues {
  @Entry var machineCommand = MachineCommandAction()
}

struct MachineRemoveAnchor: ViewModifier {
  @Environment(\.machineCommand) private var parent
  @State private var removing: MachineInfo?

  func body(content: Content) -> some View {
    let parent = parent
    content
      .environment(
        \.machineCommand,
        MachineCommandAction(
          { command, machine in
            if command == .remove { removing = machine } else { parent(command, machine) }
          }, confirmedRemove: parent.confirmedRemove))
      .modifier(RemoveMachineDialog(removing: $removing) { parent.confirmedRemove($0) })
  }
}

struct RemoveMachineDialog: ViewModifier {
  @Binding var removing: MachineInfo?
  let remove: (MachineInfo) -> Void

  func body(content: Content) -> some View {
    content.confirmationDialog(
      removing.map { "Remove \($0.name)?" } ?? "",
      isPresented: Binding(get: { removing != nil }, set: { if !$0 { removing = nil } }),
      titleVisibility: .visible, presenting: removing
    ) { machine in
      Button("Remove", role: .destructive) { remove(machine) }
    } message: { machine in
      Text("Its agents keep running.")
    }
  }
}

struct MachineApprovalButtons: View {
  let machine: MachineInfo
  let hub: String?
  @Environment(\.machineCommand) private var command

  var body: some View {
    let actions = MachineActions(machine: machine, hub: hub)
    ViewThatFits(in: .horizontal) {
      HStack(spacing: 10) { buttons(actions) }
      VStack(alignment: .leading, spacing: 8) { buttons(actions) }
    }
  }

  @ViewBuilder
  private func buttons(_ actions: MachineActions) -> some View {
    if let approve = actions.item(.approve) {
      Button(approve.title, icon: approve.icon) { command(.approve, machine) }
        .buttonStyle(.borderedProminent)
    }
    if let retry = actions.item(.retry) {
      Button(retry.title) { command(.retry, machine) }
        .buttonStyle(.bordered)
        .disabled(!retry.enabled)
    }
  }
}
