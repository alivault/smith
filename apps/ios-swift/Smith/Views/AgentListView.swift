import SwiftUI

struct AgentListView: View {
  @Environment(MachinesStore.self) private var machines
  @Environment(AppModel.self) private var app
  @Binding var selection: AgentRef?
  let actions: Actions
  @AppStorage("showMessagePreviews") private var showPreviews = false
  @State private var search = ""
  @State private var older = 0
  @State private var draggedPin: AgentRef?
  @State private var renaming: AgentRow?
  @State private var newName = ""
  @State private var actionError: String?
  @State private var feedback = 0
  @State private var managed: ManagedAgent?
  @State private var frozen: Shown?

  struct Actions {
    var newAgent: () -> Void
    var inbox: () -> Void
    var archived: () -> Void
    var settings: () -> Void
    var machines: (String?) -> Void
  }

  private struct ManagedAgent: Identifiable {
    let agents: AgentsStore
    let target: AgentManagement
    var id: UUID { target.id }
  }

  private static let isPad = UIDevice.current.userInterfaceIdiom == .pad

  private static var showsDemoBadge: Bool {
    #if DEBUG
      !UserDefaults.standard.bool(forKey: "hideDemoBadge")
    #else
      true
    #endif
  }

  private var isSearching: Bool { !search.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty }

  private struct Shown {
    var lists: AgentLists
    var found: [AgentRow]
    var inboxCount: Int
    var needing: [MachineInfo]
    var error: String?
    var isLoaded: Bool
    var reachable: Set<String>
    var selection: AgentRef?
    var row: AgentRef?
  }

  private var current: Shown {
    Shown(
      lists: machines.lists(older: older), found: isSearching ? machines.search(search) : [],
      inboxCount: machines.inbox(shown: selection).count, needing: machines.needingAttention,
      error: machines.firstError, isLoaded: machines.local.loaded, reachable: Set(machines.reachable.map(\.id)),
      selection: selection, row: selectedRow)
  }

  private var shown: Shown {
    guard var kept = frozen else { return current }
    kept.row = selectedRow
    return kept
  }

  private var selectedRow: AgentRef? {
    guard let frozen else { return selection.map(machines.rowRef) }
    return selection == frozen.selection ? frozen.row : selection
  }

  private var shownRow: Binding<AgentRef?> {
    Binding(get: { selectedRow }, set: { selection = $0 })
  }

  var body: some View {
    let shown = shown
    let lists = shown.lists
    let agentRow = { (row: AgentRow) in listRow(row, shown) }
    List(selection: shownRow) {
      if isSearching {
        AgentSearchResults(
          search: search, found: shown.found, searchesMessages: !app.isDemo && search.count >= 3, selection: $selection, row: agentRow)
      } else {
        hints(shown)
        if !lists.pinned.isEmpty {
          Section("Pinned") {
            ForEach(lists.pinned) { row in
              agentRow(row).itemProvider {
                draggedPin = row.id
                return NSItemProvider()
              }
            }
            .onMove { _, gap in
              guard let row = lists.pinned.first(where: { $0.id == draggedPin }) else { return }
              machines.movePin(row, to: gap, in: lists.pinned)
            }
          }
        }
        if !lists.recent.isEmpty {
          Section("Recent") {
            ForEach(lists.recent, content: agentRow)
            olderButton(lists)
          }
        }
      }
    }
    .listStyle(.sidebar)
    .scrollEdgeEffectStyle(.soft, for: .all)
    .navigationTitle("Agents")
    .navigationSubtitle(app.isDemo && Self.showsDemoBadge && Self.isPad ? "Demo · sample data" : "")
    .searchable(text: $search, prompt: "Search Agents and Messages")
    .refreshable { await machines.refresh() }
    .overlay {
      if lists.isEmpty && !isSearching { empty(shown) }
    }
    .toolbar { toolbar(shown) }
    .background { WindowWatcher { frozen = $0 ? nil : current } }
    .alert("Rename Agent", isPresented: isPresent($renaming)) {
      TextField("Name", text: $newName)
      Button("Cancel", role: .cancel) {}
      Button("Rename") { rename() }
    }
    .alert("Something went wrong", isPresented: isPresent($actionError)) {
      Button("OK", role: .cancel) {}
    } message: {
      Text(actionError ?? "")
    }
    .sensoryFeedback(.impact(weight: .light), trigger: feedback)
    .sheet(item: $managed) { item in
      AgentManagementView(
        target: item.target, agents: item.agents,
        onOpen: { selection = AgentRef(item.agents.machine, $0) },
        onArchived: { closeIfShown(AgentRef(item.agents.machine, item.target.agent.path)) })
    }
  }

  private func isPresent<Value>(_ value: Binding<Value?>) -> Binding<Bool> {
    Binding(get: { value.wrappedValue != nil }, set: { if !$0 { value.wrappedValue = nil } })
  }

  @ViewBuilder private func hints(_ shown: Shown) -> some View {
    let needing = shown.needing
    if let first = needing.first {
      Button {
        actions.machines(needing.count == 1 ? first.id : nil)
      } label: {
        HStack(spacing: 8) {
          Image(icon: .server)
          Text(needing.count == 1 ? "\(first.name) · \(first.stateText)" : "\(needing.count) machines need attention")
            .lineLimit(2)
            .frame(maxWidth: .infinity, alignment: .leading)
          Image(icon: .chevronRight).foregroundStyle(.tertiary)
        }
        .font(.subheadline)
        .foregroundStyle(.secondary)
        .contentShape(.rect)
      }
      .buttonStyle(.plain)
      .listRowBackground(Color.clear)
      .accessibilityIdentifier("machine-hint")
    }
    if let error = shown.error {
      Label(error, icon: .warning)
        .font(.subheadline)
        .foregroundStyle(.secondary)
        .listRowBackground(Color.clear)
    }
  }

  @ViewBuilder private func olderButton(_ lists: AgentLists) -> some View {
    let showsLess = older > 0 && lists.olderCount == 0
    if showsLess || lists.olderCount > 0 {
      Button(showsLess ? "Show Less" : "Show Older") {
        withAnimation(.snappy(duration: 0.25)) { older = showsLess ? 0 : older + AgentLists.olderStep }
      }
      .font(.subheadline)
      .accessibilityIdentifier("show-older")
    }
  }

  @ViewBuilder private func empty(_ shown: Shown) -> some View {
    if !shown.isLoaded {
      SmithLoader(text: "Loading agents…")
    } else {
      ContentUnavailableView {
        Label("No Agents Yet", icon: .agent)
      } actions: {
        Button("New Agent", action: actions.newAgent).buttonStyle(.borderedProminent).controlSize(.large)
      }
    }
  }

  @ToolbarContentBuilder private func toolbar(_ shown: Shown) -> some ToolbarContent {
    if app.isDemo && Self.showsDemoBadge && !Self.isPad {
      ToolbarItem(placement: .largeTitle) { demoTitle }
    }
    ToolbarItem(placement: .topBarLeading) {
      Menu {
        Button("Archived Agents", icon: .archive, action: actions.archived)
        Button("Settings", icon: .settings, action: actions.settings)
      } label: {
        Label("More", icon: .more)
      }
    }
    ToolbarItem(placement: .primaryAction) {
      let count = shown.inboxCount
      Button("Inbox", icon: .inbox, action: actions.inbox)
        .badge(count)
        .accessibilityLabel(InboxItem.label(count))
        .accessibilityIdentifier("inbox")
    }
    ToolbarItem(placement: .primaryAction) {
      Button("New Agent", icon: .newAgent, action: actions.newAgent)
    }
  }

  private var demoTitle: some View {
    HStack(spacing: 10) {
      Text("Agents")
        .font(.largeTitle.bold())
      Text("Demo")
        .font(.subheadline.weight(.semibold))
        .foregroundStyle(.tint)
        .padding(.horizontal, 10)
        .padding(.vertical, 4)
        .background(Color.accentColor.opacity(0.15), in: .capsule)
    }
    .frame(maxWidth: .infinity, alignment: .leading)
    .accessibilityElement(children: .combine)
    .accessibilityLabel("Agents, demo with sample data")
    .accessibilityAddTraits(.isHeader)
    .accessibilityIdentifier("demo-label")
  }

  private func listRow(_ row: AgentRow, _ shown: Shown) -> some View {
    SameRow(
      value: RowValue(
        row: row, isReachable: shown.reachable.contains(row.machine), isShown: shown.row == row.id,
        opensAgain: shown.row == row.id && selection != row.id, showsPreview: showPreviews)
    ) { rowContent($0) }
    .equatable()
  }

  private func rowContent(_ value: RowValue) -> some View {
    let row = value.row
    let store = machines.store(row.machine)
    let isReachable = value.isReachable
    return AgentRowView(row: row, showPreview: value.showsPreview)
      .environment(store)
      .tag(row.id)
      .simultaneousGesture(TapGesture().onEnded { selection = row.id }, isEnabled: value.opensAgain)
      .modifier(ShownRowBackground(isShown: value.isShown && Self.isPad))
      .swipeActions(edge: .trailing) {
        if isReachable {
          Button("Archive", icon: .archive) { archive(row) }.tint(.red)
          pinButton(row, store).tint(.orange)
        }
      }
      .swipeActions(edge: .leading) {
        if isReachable { readButton(row, store).tint(.blue) }
      }
      .contextMenu { menu(row, store, isReachable: isReachable) }
  }

  @ViewBuilder
  private func menu(_ row: AgentRow, _ store: AgentsStore, isReachable: Bool) -> some View {
    if isReachable {
      pinButton(row, store)
      readButton(row, store)
      Button("Rename", icon: .rename) {
        newName = row.agent.displayTitle
        renaming = row
      }
      if !app.isDemo {
        AgentManagementButtons { managed = ManagedAgent(agents: store, target: .init(action: $0, agent: row.agent)) }
      }
    }
    Section {
      copyButton("Copy Agent ID", row.agent.id)
      if let branch = row.agent.worktreeBranch { copyButton("Copy Branch Name", branch) }
    }
    if isReachable {
      Button("Archive", icon: .archive, role: .destructive) { archive(row) }
      if row.agent.worktreeBranch != nil {
        Button("Archive and Remove Worktree…", icon: .archive, role: .destructive) { confirmArchive(row) }
      }
    }
  }

  private func copyButton(_ title: String, _ value: String) -> some View {
    Button(title, icon: .copy) {
      UIPasteboard.general.string = value
      feedback += 1
    }
  }

  private func pinButton(_ row: AgentRow, _ store: AgentsStore) -> some View {
    Button(row.isPinned ? "Unpin" : "Pin", icon: row.isPinned ? .unpin : .pin) {
      feedback += 1
      Task { await store.togglePin(row.agent) }
    }
  }

  private func readButton(_ row: AgentRow, _ store: AgentsStore) -> some View {
    let isUnread = row.agent.isUnread
    return Button(isUnread ? "Mark as Read" : "Mark as Unread", icon: isUnread ? .markRead : .markUnread) {
      feedback += 1
      Task { await store.setUnread(row.agent, !isUnread) }
    }
  }

  private func confirmArchive(_ row: AgentRow) {
    managed = ManagedAgent(
      agents: machines.store(row.machine), target: AgentManagement(action: .archive, agent: row.agent))
  }

  private func archive(_ row: AgentRow) {
    feedback += 1
    let store = machines.store(row.machine)
    guard !store.subagents(of: row.agent).contains(where: { $0.isStreaming || $0.waiting != nil }) else {
      confirmArchive(row)
      return
    }
    Task {
      do {
        try await store.archive(row.agent)
        closeIfShown(row.id)
      } catch { actionError = error.localizedDescription }
    }
  }

  private func closeIfShown(_ ref: AgentRef) {
    if selection == ref { selection = nil }
  }

  private func rename() {
    guard let row = renaming else { return }
    let name = newName.trimmingCharacters(in: .whitespacesAndNewlines)
    renaming = nil
    guard !name.isEmpty else { return }
    Task {
      do { try await machines.store(row.machine).rename(row.agent, to: name) } catch {
        actionError = error.localizedDescription
      }
    }
  }
}

private struct RowValue: Equatable {
  var row: AgentRow
  var isReachable: Bool
  var isShown: Bool
  var opensAgain: Bool
  var showsPreview: Bool
}

private struct SameRow<Content: View>: View, Equatable {
  let value: RowValue
  @ViewBuilder let content: (RowValue) -> Content

  var body: some View { content(value) }

  nonisolated static func == (left: Self, right: Self) -> Bool { left.value == right.value }
}

private struct WindowWatcher: UIViewRepresentable {
  let changed: (Bool) -> Void

  final class Watcher: UIView {
    var changed: (Bool) -> Void = { _ in }

    override func didMoveToWindow() {
      super.didMoveToWindow()
      changed(window != nil)
    }
  }

  func makeUIView(context: Context) -> Watcher {
    let view = Watcher()
    view.isUserInteractionEnabled = false
    view.changed = changed
    return view
  }

  func updateUIView(_ view: Watcher, context: Context) { view.changed = changed }
}

private struct ShownRowBackground: ViewModifier {
  let isShown: Bool

  func body(content: Content) -> some View {
    content
      .environment(\.backgroundProminence, .standard)
      .listRowBackground(
        isShown ? RoundedRectangle(cornerRadius: 20, style: .continuous).fill(Color(.tertiarySystemFill)) : nil)
  }
}
