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

  private var shownRow: Binding<AgentRef?> {
    Binding(get: { selection.map(machines.rowRef) }, set: { selection = $0 })
  }

  var body: some View {
    let lists = machines.lists(older: older)
    List(selection: shownRow) {
      if isSearching {
        AgentSearchResults(
          search: search, searchesMessages: !app.isDemo && search.count >= 3, selection: $selection, row: agentRow)
      } else {
        hints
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
      if lists.isEmpty && !isSearching { empty }
    }
    .toolbar { toolbar }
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

  @ViewBuilder private var hints: some View {
    let needing = machines.needingAttention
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
    if let error = machines.firstError {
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

  @ViewBuilder private var empty: some View {
    if !machines.local.loaded {
      SmithLoader(text: "Loading agents…")
    } else {
      ContentUnavailableView {
        Label("No Agents Yet", icon: .agent)
      } actions: {
        Button("New Agent", action: actions.newAgent).buttonStyle(.borderedProminent).controlSize(.large)
      }
    }
  }

  @ToolbarContentBuilder private var toolbar: some ToolbarContent {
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
      let count = machines.inbox(shown: selection).count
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

  private func agentRow(_ row: AgentRow) -> some View {
    let store = machines.store(row.machine)
    let isReachable = machines.machine(row.machine)?.reachable == true
    let isShown = selection.map(machines.rowRef) == row.id
    return AgentRowView(row: row, showPreview: showPreviews)
      .environment(store)
      .tag(row.id)
      .simultaneousGesture(TapGesture().onEnded { selection = row.id }, isEnabled: isShown && selection != row.id)
      .modifier(ShownRowBackground(isShown: isShown && Self.isPad))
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
    let isPinned = store.isPinned(row.agent)
    return Button(isPinned ? "Unpin" : "Pin", icon: isPinned ? .unpin : .pin) {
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

private struct ShownRowBackground: ViewModifier {
  let isShown: Bool

  func body(content: Content) -> some View {
    content
      .environment(\.backgroundProminence, .standard)
      .listRowBackground(
        isShown ? RoundedRectangle(cornerRadius: 20, style: .continuous).fill(Color(.tertiarySystemFill)) : nil)
  }
}
