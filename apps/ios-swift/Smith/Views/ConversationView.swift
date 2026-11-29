import SwiftUI

struct ConversationView: View {
  @Environment(AppModel.self) private var app
  @Environment(AgentsStore.self) private var agents
  @Environment(\.scenePhase) private var scenePhase
  let agentPath: String
  var onArchived: () -> Void
  /// Open another agent (the parent or a subagent).
  var onOpen: (String) -> Void = { _ in }

  @State private var store: ConversationStore?
  @State private var position = ScrollPosition(edge: .bottom)
  @State private var atBottom = true
  @State private var positioned = false
  @State private var renaming = false
  @State private var newName = ""

  var body: some View {
    Group {
      if let store {
        content(store)
          .environment(store)
      } else {
        loading
      }
    }
    .navigationTitle(title)
    .navigationBarTitleDisplayMode(.inline)
    .toolbar {
      if let agent = agents.agent(path: agentPath), let parent = agents.parent(of: agent) {
        ToolbarItem(placement: .principal) {
          VStack(spacing: 1) {
            Button {
              onOpen(parent.path)
            } label: {
              HStack(spacing: 3) {
                Image(systemName: "arrow.turn.left.up")
                Text(parent.displayTitle).lineLimit(1)
              }
              .font(.caption.weight(.medium))
              .foregroundStyle(.secondary)
            }
            .buttonStyle(.plain)
            .accessibilityLabel("Parent agent: \(parent.displayTitle)")
            .accessibilityHint("Opens the parent agent")
            Text(title)
              .font(.headline)
              .lineLimit(1)
              .accessibilityAddTraits(.isHeader)
          }
          .frame(maxWidth: 260)
        }
      }
      if let agent = agents.agent(path: agentPath) {
        let children = agents.subagents(of: agent)
        if !children.isEmpty {
          ToolbarItem(placement: .primaryAction) {
            Menu {
              Section("Subagents") {
                ForEach(children) { child in
                  Button {
                    onOpen(child.path)
                  } label: {
                    Label(child.displayTitle, systemImage: Self.symbol(for: AgentStatus(child)))
                  }
                }
              }
            } label: {
              Label("Subagents", systemImage: "person.2")
            }
            .accessibilityLabel("Subagents, \(children.count)")
          }
        }
      }
      ToolbarItem(placement: .primaryAction) {
        Menu {
          Button("Rename", systemImage: "pencil") {
            newName = title
            renaming = true
          }
          if let agent = agents.agent(path: agentPath) {
            let pinned = agents.isPinned(agent)
            Button(pinned ? "Unpin" : "Pin", systemImage: pinned ? "pin.slash" : "pin") {
              Task { await agents.togglePin(agent) }
            }
          }
          Divider()
          Button("Archive", systemImage: "archivebox", role: .destructive) { archive() }
        } label: {
          Label("Agent", systemImage: "ellipsis")
        }
      }
    }
    .alert("Rename Agent", isPresented: $renaming) {
      TextField("Name", text: $newName)
      Button("Cancel", role: .cancel) {}
      Button("Rename") { rename() }
    }
    .task(id: agentPath) {
      let store = ConversationStore(
        client: app.client!, context: app.context(for: agentPath), agentPath: agentPath)
      self.store = store
      store.start()
    }
    .onDisappear { store?.stop() }
    .onChange(of: scenePhase) { _, phase in
      if phase == .active { store?.restart() }
    }
  }

  static func symbol(for status: AgentStatus) -> String {
    switch status {
    case .working: "ellipsis.circle"
    case .waiting: "questionmark.circle"
    case .pending: "clock"
    case .done: "circle.fill"
    case .idle: "checkmark.circle"
    }
  }

  private var title: String {
    if let title = store?.state.title, !title.isEmpty { return title }
    return agents.agent(path: agentPath)?.displayTitle ?? "Agent"
  }

  private var loading: some View {
    ProgressView("Loading agent…")
      .frame(maxWidth: .infinity, maxHeight: .infinity)
  }

  @ViewBuilder
  private func content(_ store: ConversationStore) -> some View {
    let state = store.state
    ZStack {
      if state.loaded {
        messages(store)
          .opacity(positioned ? 1 : 0)
      }
      if !positioned {
        loading
      }
    }
    .safeAreaInset(edge: .bottom, spacing: 0) {
      if state.loaded {
        ComposerView()
      }
    }
    .onChange(of: state.loaded) { _, loaded in
      if loaded { placeAtEnd() }
    }
    .onAppear {
      if state.loaded { placeAtEnd() }
    }
  }

  /// Show the conversation only when it sits at its end, so the first
  /// frame is the right one (no partial render, no jump).
  private func placeAtEnd() {
    guard !positioned else { return }
    Task {
      position.scrollTo(edge: .bottom)
      try? await Task.sleep(for: .milliseconds(60))
      position.scrollTo(edge: .bottom)
      try? await Task.sleep(for: .milliseconds(40))
      positioned = true
    }
  }

  private func messages(_ store: ConversationStore) -> some View {
    let state = store.state
    let rows = Self.rows(state.items)
    return ScrollView {
      LazyVStack(alignment: .leading, spacing: 18) {
        if state.historyOffset > 0 {
          Text("\(state.historyOffset) earlier messages are on the Mac.")
            .font(.footnote)
            .foregroundStyle(.secondary)
            .frame(maxWidth: .infinity)
        }
        ForEach(rows, id: \.id) { row in
          ConversationItemView(item: row.item, hideThinking: state.hideThinkingBlock)
        }
        if state.streaming {
          WorkingIndicator(message: state.compacting ? "Compacting…" : state.workingMessage)
        }
        if state.items.isEmpty && !state.streaming {
          ContentUnavailableView(
            "No Messages", systemImage: "bubble.left",
            description: Text("Send a message to start."))
        }
      }
      .padding(.horizontal)
      .padding(.vertical, 12)
      .frame(maxWidth: 760)
      .frame(maxWidth: .infinity)
      .contentShape(.rect)
      // A tap on the conversation hides the keyboard, as in Messages.
      .simultaneousGesture(
        TapGesture().onEnded {
          UIApplication.shared.sendAction(
            #selector(UIResponder.resignFirstResponder), to: nil, from: nil, for: nil)
        })
    }
    .accessibilityIdentifier("conversation")
    .defaultScrollAnchor(.bottom, for: .initialOffset)
    .defaultScrollAnchor(.bottom, for: .sizeChanges)
    .scrollPosition($position)
    .scrollDismissesKeyboard(.interactively)
    .onScrollGeometryChange(for: Bool.self) { geometry in
      geometry.contentOffset.y + geometry.containerSize.height
        >= geometry.contentSize.height - geometry.contentInsets.bottom - 40
    } action: { _, bottom in
      atBottom = bottom
    }
    .onChange(of: state.items) {
      if atBottom && positioned { position.scrollTo(edge: .bottom) }
    }
    .onChange(of: state.streaming) {
      if atBottom && positioned {
        withAnimation { position.scrollTo(edge: .bottom) }
      }
    }
    .overlay(alignment: .bottomTrailing) {
      if !atBottom && positioned {
        Button {
          withAnimation { position.scrollTo(edge: .bottom) }
        } label: {
          Image(systemName: "arrow.down")
            .font(.body.weight(.semibold))
            .frame(width: 40, height: 40)
        }
        .buttonStyle(.glass)
        .clipShape(.circle)
        .padding()
        .accessibilityLabel("Scroll to Bottom")
        .transition(.scale.combined(with: .opacity))
      }
    }
  }

  struct Row {
    var id: String
    var item: ConversationItem
  }

  /// The items with unique IDs: the item key, or the position.
  static func rows(_ items: [ConversationItem]) -> [Row] {
    var seen = Set<String>()
    return items.enumerated().map { index, item in
      var id = item.key ?? "index-\(index)"
      if !seen.insert(id).inserted { id += "-\(index)" }
      return Row(id: id, item: item)
    }
  }

  private func rename() {
    let name = newName.trimmingCharacters(in: .whitespacesAndNewlines)
    guard !name.isEmpty, let store else { return }
    Task {
      do {
        try await store.api.rename(name)
        await agents.refresh()
      } catch {
        store.error = error.localizedDescription
      }
    }
  }

  private func archive() {
    guard let agent = agents.agent(path: agentPath) else { return }
    Task {
      do {
        try await agents.archive(agent)
        onArchived()
      } catch {
        store?.error = error.localizedDescription
      }
    }
  }
}

struct WorkingIndicator: View {
  let message: String?

  var body: some View {
    HStack(spacing: 8) {
      ProgressView().controlSize(.small)
      Text(message ?? "Working…")
        .font(.subheadline)
        .foregroundStyle(.secondary)
    }
    .accessibilityElement(children: .combine)
  }
}
