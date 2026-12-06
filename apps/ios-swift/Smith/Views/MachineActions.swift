import SwiftUI

/// What a machine can do: one source for the machine heading's menu, the
/// rows of Settings → Machines (context menu, swipe actions, VoiceOver),
/// and the machine's page, so they cannot drift apart. The rules are the
/// web's (`machines.tsx`: the machine context menu and `MachineRow`;
/// `machine-update.ts`; `machine-setup.ts`).
enum MachineCommand: String, Hashable, CaseIterable {
  case approve, newAgent, update, retry, repair, copyTarget, manage, addMachine, rename, enable, disable, remove
}

struct MachineActions {
  let machine: MachineInfo
  /// The hub's version, for Update.
  let hub: String?

  struct Item: Identifiable {
    var command: MachineCommand
    var title: String
    var systemImage: String
    var role: ButtonRole?
    var enabled = true
    var id: MachineCommand { command }

    /// The label of a swipe action: one word.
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

    /// The name of a VoiceOver action: without the ellipsis.
    var spokenTitle: String { title.replacingOccurrences(of: "…", with: "") }
  }

  private var remote: Bool { !machine.isLocal }

  /// The item of a command, or nil when the machine does not offer it.
  /// `enabled` is the web's rule for it.
  func item(_ command: MachineCommand) -> Item? {
    let name = machine.name
    switch command {
    case .approve:
      guard machine.approval?.url != nil else { return nil }
      return Item(command: command, title: "Approve in Tailscale", systemImage: "checkmark.shield")
    case .newAgent:
      return Item(
        command: command, title: "New Agent on \(name)", systemImage: "square.and.pencil",
        enabled: machine.state == .online)
    case .update:
      if machine.updating {
        return Item(command: command, title: machine.updateStepText, systemImage: "arrow.down.circle", enabled: false)
      }
      guard let hub, machine.canUpdate(hub: hub) else { return nil }
      return Item(command: command, title: "Update to \(hub)", systemImage: "arrow.down.circle")
    case .retry:
      guard remote else { return nil }
      // Try Again while a Tailscale approval waits: a new attempt at once.
      return Item(
        command: command, title: machine.approval != nil ? "Try Again" : "Reconnect", systemImage: "arrow.clockwise",
        enabled: machine.enabled && machine.state != .connecting)
    case .repair:
      guard remote else { return nil }
      return Item(
        command: command, title: "Repair Connection…", systemImage: "wrench.and.screwdriver",
        enabled: machine.enabled)
    case .copyTarget:
      guard remote, let target = machine.target, !target.isEmpty else { return nil }
      return Item(command: command, title: "Copy SSH Target", systemImage: "doc.on.doc")
    case .manage:
      return Item(command: command, title: "Manage Machines…", systemImage: "gearshape")
    case .addMachine:
      return Item(command: command, title: "Add Machine…", systemImage: "plus")
    case .rename:
      guard remote else { return nil }
      return Item(command: command, title: "Rename…", systemImage: "pencil")
    case .enable:
      guard remote, !machine.enabled else { return nil }
      return Item(command: command, title: "Enable", systemImage: "play.circle")
    case .disable:
      guard remote, machine.enabled else { return nil }
      return Item(command: command, title: "Disable", systemImage: "pause.circle")
    case .remove:
      guard remote else { return nil }
      return Item(command: command, title: "Remove \(name)…", systemImage: "trash", role: .destructive)
    }
  }

  /// Repair as its own item at the top: only for the problems that the
  /// web repairs (`canRepairMachine`). The Connection menu always has it.
  var repairShown: Bool { machine.canRepair }

  /// Leading swipe actions: Approve in Tailscale (first, when it waits),
  /// Disable or Enable, and Update when available.
  var leadingSwipe: [Item] {
    [item(.approve), item(.disable) ?? item(.enable), machine.updating ? nil : item(.update)].compactMap { $0 }
  }

  /// Trailing swipe actions: Remove.
  var trailingSwipe: [Item] { [item(.remove)].compactMap { $0 } }

  /// VoiceOver's custom actions: the enabled items, in the menu's order.
  func accessibilityItems(manage: Bool) -> [Item] {
    let order: [MachineCommand] =
      [.approve, .newAgent, .update, .retry, .repair, .copyTarget] + (manage ? [.manage] : [])
      + [.addMachine, .rename, .enable, .disable, .remove]
    return order.compactMap { item($0) }.filter(\.enabled)
  }
}

/// The menu of a machine, in the web's order: its status, Repair (when
/// the web offers it), new agents and the update, the connection, its
/// settings, and Remove. `manage`: with "Manage Machines…" (the heading;
/// Settings is where that goes).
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
      Menu("Connection", systemImage: "network") {
        // No Repair while a Tailscale approval waits (as the web).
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
    Button(item.title, systemImage: item.systemImage, role: item.role) { perform(item.command) }
      .disabled(!item.enabled)
  }
}

/// Runs machine commands: the hub calls, and the questions and sheets they
/// need (the rename alert, the remove confirmation with the web's text,
/// the setup sheet, and an alert with the hub's error). Put it once above
/// the views that show machine actions; they get `machineCommand` from the
/// environment.
struct MachineActionHost: ViewModifier {
  @Environment(MachinesStore.self) private var machines
  @Environment(\.openURL) private var openURL
  /// New Agent on a machine.
  var newAgent: (String) -> Void
  /// Manage Machines: the machine's page.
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
      }
      // For a Remove without a `MachineRemoveAnchor` around it.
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
      // The machine goes online by itself after the approval (machine
      // events); nothing to do when the app comes back.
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
    guard !name.isEmpty, name != machine.label else { return }
    run(machine) { try await machines.act(machine.id, "rename", ["label": .string(name)]) }
  }
}

/// Runs a machine command through the nearest `MachineActionHost`.
struct MachineCommandAction {
  var run: (MachineCommand, MachineInfo) -> Void = { _, _ in }
  /// Remove, after the confirmation (the host runs it and shows an error).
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

/// Shows the Remove confirmation on this view, so iOS's popover points at
/// it (a machine's heading, row, or Remove button), not at the view of the
/// host. Inside it, Remove asks here; the other commands go to the host.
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

/// The confirmation of Remove for a machine, with the web's text.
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
      Text(
        "This hub stops showing \(machine.name). Smith and its agents keep running on \(machine.name). To add it again, use Add Machine with the SSH target \(machine.target ?? "")."
      )
    }
  }
}

/// Approve in Tailscale and Try Again, side by side (a row under a machine
/// heading that waits for a Tailscale SSH check).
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
      Button(approve.title, systemImage: approve.systemImage) { command(.approve, machine) }
        .buttonStyle(.borderedProminent)
    }
    if let retry = actions.item(.retry) {
      Button(retry.title) { command(.retry, machine) }
        .buttonStyle(.bordered)
        .disabled(!retry.enabled)
    }
  }
}
