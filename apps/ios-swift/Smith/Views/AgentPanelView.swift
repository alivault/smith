import SwiftUI

/// The Agent tab of a conversation: the agent's subagents, plan, jobs,
/// timers and watches, as in the web's right sidebar. It follows the
/// server's `agent_extensions` events.
struct AgentPanelView: View {
  @Environment(ConversationStore.self) private var store
  @Environment(AgentsStore.self) private var agents
  /// Open another agent (a subagent).
  var onOpen: (String) -> Void
  /// Push a job's output. The conversation screen holds the destination:
  /// one inside a page of the pager is ignored.
  var onOpenJob: (String) -> Void = { _ in }

  @State private var stopping: AgentJob?
  @State private var cancelling: AgentTimer?
  @State private var showFinishedJobs = false
  /// The list's safe area at the sides (landscape), for its margins.
  @State private var sideInsets = EdgeInsets()
  /// The plan: the item whose text is edited, a new item, and an error.
  @State private var editing: TodoItem?
  @State private var editText = ""
  @State private var editNote = ""
  @State private var newItem = ""
  @FocusState private var addFocused: Bool
  @State private var todoError: String?
  /// The job that a tap on its name in a terminal call showed: marked for
  /// two seconds.
  @State private var revealed: String?
  @State private var showUsage = false
  /// The dev servers of the hub's machines, and the one in the Preview.
  @State private var devServers = DevServersModel()
  @State private var previewing: DevServer?
  /// The stopped dev servers are open (folded at first).
  @State private var showStoppedServers = false
  /// Which sections are open: one choice for each section, for all agents.
  private var sections = AgentSections.shared
  struct JobRef: Identifiable, Hashable {
    var id: String
  }

  private var content: some View {
    Group {
      if let panel = store.panel {
        if panel.isEmpty && store.waits.isEmpty {
          List {
            usageSection
            devServersSection
            if devServers.servers.isEmpty {
            Section {
              ContentUnavailableView(
                "Nothing Here Yet", icon: .emptyPanel,
                description: Text(
                  "The agent's plan, jobs, timers, watches, and subagents show here when it uses them."))
                .listRowBackground(Color.clear)
            }
            }
          }
          .listStyle(.insetGrouped)
          .contentMargins(.leading, 20 + sideInsets.leading, for: .scrollContent)
          .contentMargins(.trailing, 20 + sideInsets.trailing, for: .scrollContent)
          .onGeometryChange(for: EdgeInsets.self) { $0.safeAreaInsets } action: { sideInsets = $0 }
          .scrollEdgeEffectStyle(.soft, for: .all)
          .refreshable { store.refreshPanel() }
        } else {
          list(panel)
        }
      } else {
        SmithLoader(text: "Loading…")
          .frame(maxHeight: .infinity)
      }
    }
  }

  var body: some View {
    content
    .onAppear { store.refreshPanel() }
    // The dev servers: now, every 5 s while the tab shows (whether each
    // one listens), and on each `preview_available` of this agent.
    .task(id: store.previewChange) {
      while !Task.isCancelled {
        await devServers.load(hub)
        try? await Task.sleep(for: .seconds(5))
      }
    }
    .sheet(item: $previewing) { server in
      DevServerPreview(server: server, hub: hub)
    }
    #if DEBUG
      // Checks: `-openDevServer <port>` opens the Preview of that dev server.
      .task(id: devServers.servers.map(\.port)) {
        let port = UserDefaults.standard.integer(forKey: "openDevServer")
        guard port > 0, !devServers.openedForCheck,
          let server = devServers.servers.first(where: { $0.port == port })
        else { return }
        devServers.openedForCheck = true
        previewing = server
      }
    #endif
    // The 5h and weekly usage of the model's provider: again when the
    // provider is known (on open, the panel can show before the agent's
    // state, and a refresh without a provider clears the windows).
    .task(id: store.state.model?.provider) { store.refreshProviderUsage() }
    .sheet(isPresented: $showUsage) {
      UsageSheet()
        .environment(store)
        .composerSheet()
    }
    #if DEBUG
      // Check of the usage sheet: `-openUsage YES` opens it.
      .task {
        try? await Task.sleep(for: .seconds(2))
        if UserDefaults.standard.bool(forKey: "openUsage") { showUsage = true }
      }
    #endif
    .alert(
      "Edit Item", isPresented: Binding(get: { editing != nil }, set: { if !$0 { editing = nil } }),
      presenting: editing
    ) { item in
      TextField("Title", text: $editText)
      TextField("Note", text: $editNote)
      Button("Cancel", role: .cancel) {}
      Button("Save") {
        let text = editText.trimmingCharacters(in: .whitespacesAndNewlines)
        let note = editNote.trimmingCharacters(in: .whitespacesAndNewlines)
        let change = TodoChange.update(
          id: item.id, text: text.isEmpty || text == item.text ? nil : text,
          note: note == (item.note ?? "") ? nil : note)
        if change != .update(id: item.id) { changeTodo(change) }
      }
    }
    .alert(
      "Could Not Change the Plan", isPresented: Binding(get: { todoError != nil }, set: { if !$0 { todoError = nil } })
    ) {
      Button("OK") {}
    } message: {
      Text(todoError ?? "")
    }
    .confirmationDialog(
      stopping.map { "Stop \($0.name)?" } ?? "", isPresented: Binding(get: { stopping != nil }, set: { if !$0 { stopping = nil } }),
      titleVisibility: .visible, presenting: stopping
    ) { job in
      Button("Stop Job", role: .destructive) { Task { await store.stopJob(job.id) } }
    } message: { job in
      Text(job.command)
    }
    .confirmationDialog(
      cancelling.map { $0.kind == .watch ? "Stop watching?" : "Cancel the timer?" } ?? "",
      isPresented: Binding(get: { cancelling != nil }, set: { if !$0 { cancelling = nil } }),
      titleVisibility: .visible, presenting: cancelling
    ) { timer in
      Button(timer.kind == .watch ? "Stop Watching" : "Cancel Timer", role: .destructive) {
        Task { await store.cancelTimer(timer.id) }
      }
      Button(timer.kind == .watch ? "Keep Watching" : "Keep Timer", role: .cancel) {}
    } message: { timer in
      Text(timer.label)
    }
  }

  private func list(_ panel: AgentPanelState) -> some View {
    ScrollViewReader { proxy in
      listContent(panel)
        .onChange(of: store.revealJob, initial: true) { reveal(panel, proxy) }
        .onChange(of: panel.jobs.map(\.id)) { reveal(panel, proxy) }
    }
  }

  /// Scroll to the job that a terminal call showed, and mark it.
  private func reveal(_ panel: AgentPanelState, _ proxy: ScrollViewProxy) {
    guard let id = store.revealJob else { return }
    store.revealJob = nil
    guard let job = panel.jobs.first(where: { $0.id == id }) else { return }
    // Unfold the section (and the finished group) before the scroll.
    sections.setOpen(AgentSections.jobs, true)
    if !job.isRunning { showFinishedJobs = true }
    revealed = id
    Task {
      try? await Task.sleep(for: .milliseconds(350))
      withAnimation { proxy.scrollTo(id, anchor: .center) }
      try? await Task.sleep(for: .seconds(2))
      if revealed == id { withAnimation { revealed = nil } }
    }
  }

  /// The context and usage meters (they were under the composer): the
  /// first item of the tab. A tap opens the usage sheet.
  private var hub: SmithClient { store.client.on(SmithClient.localMachine) }

  /// The dev servers that agents announced on the hub's machines: this
  /// agent's first. A tap opens the Preview on localhost.
  @ViewBuilder private var devServersSection: some View {
    if !devServers.servers.isEmpty {
      let mine = { (server: DevServer) in
        server.machineId == store.client.machine
          && (server.agentId == store.state.agentId || (store.state.cwd != nil && server.cwd == store.state.cwd))
      }
      let sorted = devServers.servers.filter(mine) + devServers.servers.filter { !mine($0) }
      let running = sorted.filter(\.listening).count
      Section {
        if sections.isOpen(AgentSections.devServers) {
          ForEach(sorted.filter(\.listening)) { server in devServerRow(server) }
          let stopped = sorted.filter { !$0.listening }
          if !stopped.isEmpty {
            // The stopped servers: folded under one row. A row of our own,
            // not a DisclosureGroup, so VoiceOver hears "collapsed".
            Button {
              withAnimation(.snappy(duration: 0.25)) { showStoppedServers.toggle() }
            } label: {
              HStack {
                Text("\(stopped.count) not running")
                  .foregroundStyle(.secondary)
                Spacer(minLength: 8)
                Image(icon: .chevronRight)
                  .font(.footnote.weight(.semibold))
                  .foregroundStyle(.secondary)
                  .rotationEffect(.degrees(showStoppedServers ? 90 : 0))
              }
              .contentShape(.rect)
            }
            .buttonStyle(.plain)
            .accessibilityElement(children: .ignore)
            .accessibilityLabel(stopped.count == 1 ? "1 server not running" : "\(stopped.count) servers not running")
            .accessibilityValue(showStoppedServers ? "expanded" : "collapsed")
            .accessibilityAddTraits(.isButton)
            .accessibilityIdentifier("dev-servers-stopped")
            if showStoppedServers {
              ForEach(stopped) { server in devServerRow(server) }
            }
          }
        }
      } header: {
        header(AgentSections.devServers, "Dev Servers", running == 0 ? "None running" : "\(running) running")
      }
    }
  }

  private func devServerRow(_ server: DevServer) -> some View {
    Button {
      previewing = server
    } label: {
      DevServerRow(server: server)
    }
    .buttonStyle(.plain)
    .disabled(!server.listening)
    .contextMenu {
      Button("Open Preview", icon: .devServer) { previewing = server }
      Button("Open in Safari", icon: .openWeb) {
        Task { if let url = try? await hub.previewURL(server) { await UIApplication.shared.open(url) } }
      }
      Button("Copy URL", icon: .copy) {
        Task { if let url = try? await hub.previewURL(server) { UIPasteboard.general.string = url.absoluteString } }
      }
    }
    .accessibilityIdentifier("dev-server-\(server.port)")
  }

  @ViewBuilder private var usageSection: some View {
    if let usage = UsageView(store.state.contextUsage, windows: store.providerUsage, model: store.state.model) {
      Section {
        Button {
          showUsage = true
        } label: {
          HStack(spacing: 12) {
            UsageGauges(view: usage, style: .stacked)
            Image(icon: .chevronRight)
              .font(.footnote.weight(.semibold))
              .foregroundStyle(.tertiary)
              .accessibilityHidden(true)
          }
          .font(.subheadline)
          .padding(.vertical, 4)
          .contentShape(.rect)
        }
        .buttonStyle(.plain)
        .foregroundStyle(.primary)
        .accessibilityHint("Shows the context and the usage limits")
        .accessibilityIdentifier("usage-row")
      }
    }
  }

  private func listContent(_ panel: AgentPanelState) -> some View {
    // Usage, then Subagents (as on the web), then the browser, the dev
    // servers, the plan, and the rest.
    List {
      usageSection
      if !panel.subagents.isEmpty {
        let open = sections.isOpen(AgentSections.subagents)
        Section {
          if open {
            ForEach(panel.subagents) { subagent in
              Button {
                onOpen(subagent.path)
              } label: {
                SubagentRow(subagent: subagent, live: agents.agent(path: subagent.path))
              }
              .buttonStyle(.plain)
            }
          }
        } header: {
          header(
            AgentSections.subagents, "Subagents",
            panel.workingSubagents.isEmpty ? nil : "\(panel.workingSubagents.count) working")
        }
      }
      if panel.showsBrowser { BrowserSection(panel: panel) }
      devServersSection
      if !panel.todo.isEmpty {
        Section {
          if sections.isOpen(AgentSections.plan) {
            ForEach(panel.todo) { item in
              TodoRow(item: item, change: changeTodo) {
                editText = item.text
                editNote = item.note ?? ""
                editing = item
              }
            }
            addItemRow
          }
        } header: {
          let done = panel.todo.filter { $0.status == .done }.count
          HStack(spacing: 12) {
            header(AgentSections.plan, "Plan", "\(done) of \(panel.todo.count) done")
            if done > 0 {
              Button("Clear Done") { changeTodo(.clearDone) }
                .font(.footnote.weight(.semibold))
                .textCase(nil)
                .buttonStyle(.borderless)
                .accessibilityHint("Removes the done items from the plan")
                .accessibilityIdentifier("plan-clear-done")
            }
          }
        }
      }
      let waits = store.waits
      // Waits on the jobs of other agents: they have no row of their own.
      let otherWaits = waits.filter { wait in !panel.jobs.contains { $0.id == wait.jobId && $0.isRunning } }
      if !panel.jobs.isEmpty || !otherWaits.isEmpty {
        let running = panel.jobs.filter(\.isRunning)
        let finished = panel.jobs.filter { !$0.isRunning }
        let open = sections.isOpen(AgentSections.jobs)
        let inputs = running.filter { $0.waiting != nil }.count
        Section {
          if open {
            ForEach(otherWaits) { wait in
              OtherJobWaitRow(wait: wait)
                .listRowBackground(Color.accentColor.opacity(0.12))
            }
            ForEach(running) { job in jobRow(job, wait: waits.first { $0.jobId == job.id }) }
            if !finished.isEmpty {
              DisclosureGroup(isExpanded: $showFinishedJobs) {
                ForEach(finished) { job in jobRow(job) }
              } label: {
                Text("Finished (\(finished.count))")
                  .foregroundStyle(.secondary)
              }
            }
          }
        } header: {
          header(
            AgentSections.jobs, "Background Jobs",
            inputs > 0 ? "\(inputs) waiting for input" : running.isEmpty ? "None running" : "\(running.count) running",
            agentWaiting: !open && !waits.isEmpty)
        }
      }
      if !panel.timers.isEmpty {
        Section {
          if sections.isOpen(AgentSections.timers) {
            ForEach(panel.timers) { timer in
              TimerRow(timer: timer)
                .swipeActions(edge: .trailing) {
                  if timer.status == .pending {
                    Button(timer.kind == .watch ? "Stop Watching" : "Cancel Timer", icon: .close, role: .destructive) {
                      cancelling = timer
                    }
                  }
                }
                .contextMenu {
                  if timer.status == .pending {
                    Button(
                      timer.kind == .watch ? "Stop Watching" : "Cancel Timer", icon: .close, role: .destructive
                    ) { cancelling = timer }
                  }
                }
            }
          }
        } header: {
          header(
            AgentSections.timers, "Timers and Watches",
            panel.pendingTimers.isEmpty ? nil : "\(panel.pendingTimers.count) waiting")
        }
      }
    }
    .listStyle(.insetGrouped)
    // Fixed side margins: by default the list takes its margins from the
    // page's edges, which the pager moves, so a page that slid in laid its
    // rows out again (290 to 278 pt on a 440 pt iPhone) at the end of the
    // slide, in its animation. The safe area comes from the layout, which
    // the pager's offset does not change.
    .contentMargins(.leading, 20 + sideInsets.leading, for: .scrollContent)
    .contentMargins(.trailing, 20 + sideInsets.trailing, for: .scrollContent)
    .onGeometryChange(for: EdgeInsets.self) { $0.safeAreaInsets } action: { sideInsets = $0 }
    #if DEBUG
      .background(PagerProbe(tag: "list"))
    #endif
    .scrollEdgeEffectStyle(.soft, for: .all)
    .animation(.default, value: panel)
    .refreshable { store.refreshPanel() }
  }

  /// A section header that folds the section (a tap anywhere on it), as
  /// the web's: the title, its summary (kept while folded), and the
  /// system's chevron. A folded Background Jobs shows a spinner and "Agent
  /// waiting" while the agent waits on a job.
  private func header(_ key: String, _ title: String, _ summary: String?, agentWaiting: Bool = false) -> some View {
    let open = sections.isOpen(key)
    return Button {
      withAnimation(.snappy(duration: 0.25)) { sections.setOpen(key, !open) }
    } label: {
      HStack(spacing: 6) {
        // One line when it fits, else the status under the title (a long
        // title, a large text size, or "Agent waiting").
        ViewThatFits(in: .horizontal) {
          HStack(spacing: 6) {
            Text(title).lineLimit(1)
            Spacer(minLength: 8)
            headerStatus(summary, agentWaiting: agentWaiting)
          }
          VStack(alignment: .leading, spacing: 2) {
            Text(title)
            HStack(spacing: 6) { headerStatus(summary, agentWaiting: agentWaiting) }
          }
          .frame(maxWidth: .infinity, alignment: .leading)
        }
        Image(icon: .chevronDown)
          .font(.footnote.weight(.semibold))
          .foregroundStyle(Color(.label))
          .rotationEffect(.degrees(open ? 0 : -90))
          .frame(minWidth: 20)
      }
      .frame(maxWidth: .infinity, minHeight: 32, alignment: .leading)
      .contentShape(.rect)
    }
    .buttonStyle(.plain)
    .accessibilityElement(children: .ignore)
    .accessibilityLabel(title)
    .accessibilityValue(
      ([open ? "expanded" : "collapsed", summary] + [agentWaiting ? "agent waiting" : nil]).compactMap { $0 }
        .joined(separator: ", "))
    .accessibilityAddTraits(.isHeader)
    .accessibilityHint(open ? "Collapses the section" : "Expands the section")
    .accessibilityAction(named: open ? "Collapse" : "Expand") {
      withAnimation(.snappy(duration: 0.25)) { sections.setOpen(key, !open) }
    }
    .accessibilityIdentifier("panel-section-\(key)")
    #if DEBUG
      .background(PagerProbe(tag: "header-\(key)"))
    #endif
  }

  @ViewBuilder private func headerStatus(_ summary: String?, agentWaiting: Bool) -> some View {
    if agentWaiting {
      SmithSpinner(size: .xs, label: "Waiting")
      AgentWaitingBadge()
    }
    if let summary {
      Text(summary)
        .textCase(nil)
        .monospacedDigit()
        .lineLimit(1)
    }
  }

  /// A job row that pushes its output.
  private func jobLink(_ job: AgentJob, wait: RunningTerminalWait?) -> some View {
    Button {
      onOpenJob(job.id)
    } label: {
      HStack {
        JobRow(job: job, wait: wait)
        Image(icon: .chevronRight)
          .font(.footnote.weight(.semibold))
          .foregroundStyle(.tertiary)
      }
      .contentShape(.rect)
    }
    .buttonStyle(.plain)
  }

  private func jobRow(_ job: AgentJob, wait: RunningTerminalWait? = nil) -> some View {
    jobLink(job, wait: wait)
    .id(job.id)
    .listRowBackground(
      revealed == job.id
        ? Color(.systemFill) : wait != nil ? Color.accentColor.opacity(0.12) : nil
    )
    .swipeActions(edge: .trailing) {
      if job.isRunning {
        Button("Stop", icon: .stopJob, role: .destructive) { stopping = job }
      }
    }
    .contextMenu {
      Button("Copy Command", icon: .copy) { UIPasteboard.general.string = job.command }
      if job.isRunning {
        Button("Stop Job", icon: .stopJob, role: .destructive) { stopping = job }
      }
    }
  }
}

// MARK: - Rows

extension AgentPanelView {
  /// Sends a plan change; it shows at once. A failure shows an alert.
  fileprivate func changeTodo(_ change: TodoChange) {
    Task {
      do { try await store.changeTodo(change) } catch { todoError = error.localizedDescription }
    }
  }

  /// The last row of the plan: a new item (Return adds it, and the field
  /// stays ready for the next one).
  fileprivate var addItemRow: some View {
    HStack(spacing: 10) {
      Image(icon: .add)
        .foregroundStyle(.secondary)
        .frame(width: 20)
        .accessibilityHidden(true)
      TextField("Add Item", text: $newItem)
        .focused($addFocused)
        .submitLabel(.done)
        .onSubmit {
          let text = newItem.trimmingCharacters(in: .whitespacesAndNewlines)
          guard !text.isEmpty else { return }
          changeTodo(.add(text: text))
          newItem = ""
          addFocused = true
        }
        .accessibilityLabel("New plan item")
        .accessibilityIdentifier("plan-add")
    }
  }
}

private struct TodoRow: View {
  let item: TodoItem
  let change: (TodoChange) -> Void
  let edit: () -> Void

  var body: some View {
    HStack(alignment: .firstTextBaseline, spacing: 10) {
      Menu {
        statusPicker
      } label: {
        icon
          .frame(width: 20)
          .contentShape(.rect.inset(by: -8))
      }
      .buttonStyle(.borderless)
      .accessibilityLabel("Status: \(item.status.label)")
      .accessibilityHint("Changes the status")
      .accessibilityIdentifier("plan-status-\(item.id)")
      VStack(alignment: .leading, spacing: 2) {
        Text(item.text)
          .strikethrough(item.status == .done, color: .secondary)
          .foregroundStyle(item.status == .done ? .secondary : .primary)
          .fontWeight(item.status == .active ? .semibold : .regular)
        if let note = item.note, !note.isEmpty {
          Text(note)
            .font(.footnote)
            .foregroundStyle(.secondary)
        }
      }
    }
    // Both to the left: on the Agent tab, a swipe to the right shows the
    // conversation.
    .swipeActions(edge: .trailing) {
      Button("Delete", icon: .delete, role: .destructive) { change(.remove(id: item.id)) }
      if item.status == .done {
        Button("Mark Not Done", icon: .markNotDone) { change(.update(id: item.id, status: .pending)) }
          .tint(.gray)
      } else {
        Button("Done", icon: .check) { change(.update(id: item.id, status: .done)) }
          .tint(.green)
      }
    }
    .contextMenu {
      statusPicker
      Divider()
      Button("Edit Text…", icon: .edit, action: edit)
      Button("Delete", icon: .delete, role: .destructive) { change(.remove(id: item.id)) }
    }
    .accessibilityElement(children: .ignore)
    .accessibilityLabel([item.text, item.note].compactMap { $0 }.joined(separator: ", "))
    .accessibilityValue(item.status.label)
    .accessibilityActions {
      ForEach(TodoItem.Status.allCases.filter { $0 != item.status }, id: \.self) { status in
        Button("Mark \(status.label)") { change(.update(id: item.id, status: status)) }
      }
      Button("Edit Text", action: edit)
      Button("Delete") { change(.remove(id: item.id)) }
    }
  }

  /// The four states, with a checkmark on the current one.
  private var statusPicker: some View {
    Picker("Status", selection: Binding(get: { item.status }, set: { change(.update(id: item.id, status: $0)) })) {
      ForEach(TodoItem.Status.allCases, id: \.self) { status in
        Label(status.label, icon: status.symbol).tag(status)
      }
    }
    .pickerStyle(.inline)
  }

  @ViewBuilder private var icon: some View {
    switch item.status {
    case .done: Image(icon: item.status.symbol).foregroundStyle(.green)
    case .active: Image(icon: item.status.symbol).foregroundStyle(.tint).symbolEffect(.pulse)
    case .blocked: Image(icon: item.status.symbol).foregroundStyle(.orange)
    // Not `.tertiary`: in the menu's button it would be the tint's.
    case .pending: Image(icon: item.status.symbol).foregroundStyle(Color(.tertiaryLabel))
    }
  }

}

/// The mark of a job that the agent's running terminal wait waits on.
private struct AgentWaitingBadge: View {
  var body: some View {
    Text("Agent waiting")
      .font(.caption2.weight(.semibold))
      .lineLimit(1)
      .fixedSize()
      .foregroundStyle(.tint)
      .padding(.horizontal, 6)
      .padding(.vertical, 1)
      .background(.tint.opacity(0.15), in: .capsule)
  }

  /// What ends the wait, for VoiceOver.
  static func hint(_ wait: RunningTerminalWait) -> String {
    wait.pattern.map { "The agent waits until \($0)." } ?? "The agent waits until the job exits or waits for input."
  }
}

/// A wait on the job of another agent, which has no row in this list.
private struct OtherJobWaitRow: View {
  let wait: RunningTerminalWait

  var body: some View {
    HStack(alignment: .firstTextBaseline, spacing: 10) {
      SmithSpinner(size: .sm, label: "Waiting").frame(width: 20)
      VStack(alignment: .leading, spacing: 3) {
        Text(wait.name ?? wait.jobId)
          .fontWeight(.medium)
          .lineLimit(1)
        HStack(spacing: 6) {
          AgentWaitingBadge()
          Text(wait.agentId.map { "A job of agent \($0)" } ?? "Another job")
            .font(.caption)
            .foregroundStyle(.secondary)
        }
      }
    }
    .accessibilityElement(children: .combine)
    .accessibilityHint(AgentWaitingBadge.hint(wait))
    .accessibilityIdentifier("panel-other-wait")
  }
}

private struct JobRow: View {
  let job: AgentJob
  var wait: RunningTerminalWait?

  var body: some View {
    HStack(alignment: .firstTextBaseline, spacing: 10) {
      icon.frame(width: 20)
      VStack(alignment: .leading, spacing: 3) {
        if wait != nil {
          AgentWaitingBadge()
        }
        Text(job.name)
          .fontWeight(.medium)
        Text(job.command)
          .font(.caption.monospaced())
          .foregroundStyle(.secondary)
          .lineLimit(1)
        TimelineView(.periodic(from: .now, by: 1)) { context in
          Text(detail(now: context.date))
            .font(.caption)
            .foregroundStyle(job.isRunning || job.succeeded ? AnyShapeStyle(.secondary) : AnyShapeStyle(.red))
            .monospacedDigit()
        }
      }
    }
    .accessibilityElement(children: .combine)
    .accessibilityHint(wait.map(AgentWaitingBadge.hint) ?? "")
    .accessibilityIdentifier("panel-job")
  }

  @ViewBuilder private var icon: some View {
    if wait != nil {
      SmithSpinner(size: .sm, label: "Waiting")
    } else if job.isRunning {
      SmithSpinner(size: .sm, label: "Running")
    } else if job.succeeded {
      Image(icon: .done).foregroundStyle(.green)
    } else if job.status == .stopped {
      Image(icon: .stopped).foregroundStyle(.secondary)
    } else {
      Image(icon: .failed).foregroundStyle(.red)
    }
  }

  private func detail(now: Date) -> String {
    guard let started = job.started else { return job.stateText }
    let end = job.ended ?? now
    let duration = Duration.seconds(max(0, end.timeIntervalSince(started)))
      .formatted(.units(allowed: [.hours, .minutes, .seconds], width: .abbreviated, maximumUnitCount: 2))
    return "\(job.stateText) · \(duration)"
  }
}

private struct TimerRow: View {
  let timer: AgentTimer

  var body: some View {
    HStack(alignment: .firstTextBaseline, spacing: 10) {
      Image(icon: timer.kind == .watch ? .watch : .timer)
        .foregroundStyle(timer.status == .pending ? AnyShapeStyle(.tint) : AnyShapeStyle(.secondary))
        .frame(width: 20)
      VStack(alignment: .leading, spacing: 3) {
        Text(timer.label)
          .fontWeight(.medium)
          .foregroundStyle(timer.status == .pending ? .primary : .secondary)
        TimelineView(.periodic(from: .now, by: 1)) { context in
          Text(detail(now: context.date))
            .font(.caption)
            .foregroundStyle(.secondary)
        }
        if let message = timer.message, !message.isEmpty, message != timer.label {
          Text(message)
            .font(.caption)
            .foregroundStyle(.secondary)
            .lineLimit(2)
        }
      }
    }
    .accessibilityElement(children: .combine)
    .accessibilityIdentifier("panel-timer")
  }

  private func detail(now: Date) -> String {
    var parts = [timer.kind == .watch ? "Watch" : "Timer", timer.timeText(now: now)]
    if let every = timer.every, timer.kind == .timer { parts.append("every \(every)") }
    if let cron = timer.cron { parts.append("cron \(cron)") }
    return parts.joined(separator: " · ")
  }
}

private struct SubagentRow: View {
  let subagent: Subagent
  /// The agent from the live agent list, when it is there.
  let live: AgentSummary?

  var body: some View {
    let status = live.map(AgentStatus.init) ?? fallbackStatus
    HStack(alignment: .firstTextBaseline, spacing: 10) {
      StatusIndicator(status: status)
        .frame(width: 20)
      VStack(alignment: .leading, spacing: 3) {
        Text(live?.displayTitle ?? subagent.title ?? subagent.id)
          .fontWeight(status == .done ? .semibold : .medium)
        Text(detail(status))
          .font(.caption)
          .foregroundStyle(status == .waiting ? AnyShapeStyle(.orange) : AnyShapeStyle(.secondary))
          .lineLimit(2)
      }
      Spacer(minLength: 0)
      Image(icon: .chevronRight)
        .font(.caption.weight(.semibold))
        .foregroundStyle(.tertiary)
    }
    .contentShape(.rect)
    .accessibilityElement(children: .combine)
    .accessibilityValue(ConversationView.statusText(status))
    .accessibilityAddTraits(.isButton)
    .accessibilityIdentifier("panel-subagent")
  }

  private var fallbackStatus: AgentStatus {
    if subagent.needsInput { return .waiting }
    if subagent.busy { return .working }
    return subagent.unread ? .done : .idle
  }

  private func detail(_ status: AgentStatus) -> String {
    switch status {
    case .working: return "Working"
    case .waiting: return "Waits for your answer"
    default:
      let preview = live?.lastMessagePreview ?? subagent.lastMessagePreview
      return preview.map(Format.plainText) ?? ConversationView.statusText(status)
    }
  }
}

// MARK: - Job output

/// The output of a job, read again each second while it runs. It follows
/// the end while you are at the end.
struct JobOutputView: View {
  @Environment(ConversationStore.self) private var store
  let jobId: String
  @State private var text = ""
  @State private var loaded = false
  @State private var position = ScrollPosition(edge: .bottom)
  @State private var atBottom = true
  @State private var confirmStop = false
  @State private var width: CGFloat = 0

  private var job: AgentJob? { store.panel?.jobs.first { $0.id == jobId } }

  var body: some View {
    ScrollView([.vertical, .horizontal]) {
      Text(text.isEmpty ? (loaded ? "No output." : " ") : text)
        .font(.caption.monospaced())
        .foregroundStyle(text.isEmpty ? .secondary : .primary)
        .textSelection(.enabled)
        .fixedSize()
        // At the left, also in a wide sheet (a scroll view centers narrow content).
        .frame(minWidth: max(0, width - 32), alignment: .leading)
        .padding()
        .accessibilityIdentifier("job-output")
    }
    .onGeometryChange(for: CGFloat.self) { $0.size.width } action: { width = $0 }
    .defaultScrollAnchor(.bottom, for: .initialOffset)
    .scrollEdgeEffectStyle(.soft, for: .all)
    .defaultScrollAnchor(atBottom ? .bottomLeading : .topLeading, for: .sizeChanges)
    .scrollPosition($position)
    .onScrollGeometryChange(for: Bool.self) { geometry in
      geometry.contentOffset.y + geometry.containerSize.height >= geometry.contentSize.height - 40
    } action: { _, bottom in
      atBottom = bottom
    }
    .overlay {
      if !loaded { SmithLoader() }
    }
    .navigationTitle(job?.name ?? "Output")
    .navigationBarTitleDisplayMode(.inline)
    .safeAreaBar(edge: .top, spacing: 0) {
      if let job {
        HStack(spacing: 8) {
          if job.isRunning { SmithSpinner(size: .xs, label: "Running") }
          Text(job.stateText)
          Spacer()
          Text(job.command).lineLimit(1).monospaced()
        }
        .font(.caption)
        .foregroundStyle(.secondary)
        .padding(.horizontal)
        .padding(.vertical, 6)
        .background(.bar)
      }
    }
    .toolbar {
      ToolbarItemGroup(placement: .primaryAction) {
        Button("Copy Output", icon: .copy) { UIPasteboard.general.string = text }
        if job?.isRunning == true {
          Button("Stop Job", icon: .stopJob, role: .destructive) { confirmStop = true }
        }
      }
    }
    .confirmationDialog("Stop \(job?.name ?? "the job")?", isPresented: $confirmStop, titleVisibility: .visible) {
      Button("Stop Job", role: .destructive) { Task { await store.stopJob(jobId) } }
    }
    .task(id: jobId) {
      // Read the log each second while the job runs, and one more time after.
      var last = false
      while !Task.isCancelled {
        if let log = try? await store.api.jobLog(jobId) {
          if log != text {
            text = log
            if atBottom { position.scrollTo(edge: .bottom) }
          }
        }
        loaded = true
        if last { break }
        if job?.isRunning != true { last = true }
        try? await Task.sleep(for: .seconds(1))
      }
    }
  }
}

/// Which sections of the Agent tab are open, kept across launches (the
/// web's `smith-agent-sections-open`): one choice for each section, for all
/// agents. A section without a choice is open, as the web's defaults for
/// these sections.
@MainActor @Observable final class AgentSections {
  static let shared = AgentSections()
  /// The web's section keys.
  static let subagents = "children"
  static let plan = "todo"
  static let jobs = "jobs"
  static let timers = "timers"
  static let devServers = "devServers"

  private static let storageKey = "smith.agentSectionsOpen"
  private var stored: [String: Bool]

  private init() {
    stored = (UserDefaults.standard.dictionary(forKey: Self.storageKey) as? [String: Bool]) ?? [:]
  }

  func isOpen(_ key: String) -> Bool { stored[key] ?? true }

  func setOpen(_ key: String, _ open: Bool) {
    guard stored[key] != open else { return }
    stored[key] = open
    UserDefaults.standard.set(stored, forKey: Self.storageKey)
  }
}

#if DEBUG
  /// Checks of the Agent page's layout at a tab switch (`-logPager YES`):
  /// at each display frame, its place on screen and the list's margins,
  /// printed when they change.
  struct PagerProbe: UIViewRepresentable {
    let tag: String

    final class Probe: UIView {
      var name = ""
      private var link: CADisplayLink?
      private var last = ""
      private static let start = Date()

      override func didMoveToWindow() {
        super.didMoveToWindow()
        link?.invalidate()
        link = nil
        guard window != nil, UserDefaults.standard.bool(forKey: "logPager") else { return }
        let link = CADisplayLink(target: self, selector: #selector(tick))
        link.add(to: .main, forMode: .common)
        self.link = link
      }

      @objc private func tick() {
        guard let window else { return }
        var view: UIView? = superview
        var list: UICollectionView?
        while let current = view {
          if let found = current as? UICollectionView { list = found; break }
          view = current.superview
        }
        // Where it shows now (the presentation layer, also in an animation).
        let shown = (layer.presentation() ?? layer).convert(
          (layer.presentation() ?? layer).bounds, to: window.layer.presentation() ?? window.layer)
        let f = { (r: CGRect) in String(format: "x%.1f w%.1f", r.minX, r.width) }
        var line = "\(name) \(f(shown))"
        if let list {
          let listShown = (list.layer.presentation() ?? list.layer).convert(list.bounds, to: window.layer)
          line += String(
            format: " | cv %@ margins %.1f/%.1f safe %.1f/%.1f readable %.1f inset %.1f/%.1f",
            f(listShown), list.layoutMargins.left, list.layoutMargins.right, list.safeAreaInsets.left,
            list.safeAreaInsets.right, list.readableContentGuide.layoutFrame.width,
            list.adjustedContentInset.left, list.adjustedContentInset.right)
        }
        guard line != last else { return }
        last = line
        let t = Date().timeIntervalSince(Self.start)
        print(String(format: "[pager] %.3f ", t) + line)
      }
    }

    func makeUIView(context: Context) -> Probe {
      let probe = Probe()
      probe.name = tag
      probe.isUserInteractionEnabled = false
      return probe
    }

    func updateUIView(_ probe: Probe, context: Context) {}
  }
#endif

/// The dev servers of the hub's machines (`GET /api/preview/forward`).
@MainActor @Observable
final class DevServersModel {
  private(set) var servers: [DevServer] = []
  @ObservationIgnored var openedForCheck = false

  func load(_ hub: SmithClient) async {
    // An older hub has no list: no section.
    guard let list = try? await hub.devServers() else { return }
    let sorted = list.sorted { ($0.listening ? 0 : 1, -$0.seenAt) < ($1.listening ? 0 : 1, -$1.seenAt) }
    if sorted != servers { servers = sorted }
  }
}

/// A dev server: its port, its project and machine, and the job that runs it.
private struct DevServerRow: View {
  let server: DevServer

  var body: some View {
    HStack(alignment: .firstTextBaseline, spacing: 10) {
      Image(icon: .devServer)
        .foregroundStyle(server.listening ? AnyShapeStyle(.tint) : AnyShapeStyle(.tertiary))
      VStack(alignment: .leading, spacing: 2) {
        Text(verbatim: "localhost:\(server.port)")
          .foregroundStyle(server.listening ? .primary : .secondary)
        Text(place)
          .font(.footnote)
          .foregroundStyle(.secondary)
        if let label = server.label {
          Text(label)
            .font(.footnote)
            .foregroundStyle(.secondary)
            .lineLimit(1)
        }
      }
      Spacer(minLength: 8)
      if !server.listening {
        Text("Not running")
          .font(.footnote)
          .foregroundStyle(.tertiary)
      } else {
        Image(icon: .chevronRight)
          .font(.footnote.weight(.semibold))
          .foregroundStyle(.tertiary)
          .accessibilityHidden(true)
      }
    }
    .contentShape(.rect)
    .accessibilityElement(children: .combine)
    .accessibilityHint(server.listening ? "Opens the Preview" : "")
  }

  /// "tiny-next · MacBook-Pro".
  private var place: String {
    let machine = server.machineLabel.isEmpty ? server.machineId : server.machineLabel
    return server.project.isEmpty ? machine : "\(server.project) · \(machine)"
  }
}
