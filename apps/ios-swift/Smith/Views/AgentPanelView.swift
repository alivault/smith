import SwiftUI

/// The Agent panel: the agent's plan, jobs, timers and watches, and
/// subagents, as in the web's right sidebar. A sheet on iPhone, an
/// column beside the conversation on iPad. It follows the server's `agent_extensions` events.
struct AgentPanelView: View {
  @Environment(ConversationStore.self) private var store
  @Environment(AgentsStore.self) private var agents
  @Environment(\.dismiss) private var dismiss
  @Environment(\.horizontalSizeClass) private var sizeClass
  /// Beside the conversation (iPad): a header row, not a navigation bar.
  var asColumn = false
  /// Close the panel (a column does not close with `dismiss`).
  var onClose: (() -> Void)?
  /// Open another agent (a subagent).
  var onOpen: (String) -> Void

  @State private var stopping: AgentJob?
  @State private var cancelling: AgentTimer?
  @State private var showFinishedJobs = false
  /// The job whose output shows in a sheet (iPad).
  @State private var shownJob: JobRef?

  struct JobRef: Identifiable {
    var id: String
  }

  private var content: some View {
    Group {
      if let panel = store.panel {
        if panel.isEmpty {
          ContentUnavailableView(
            "Nothing Here Yet", systemImage: "sidebar.right",
            description: Text("The agent's plan, jobs, timers, watches, and subagents show here when it uses them."))
        } else {
          list(panel)
        }
      } else {
        ProgressView("Loading…")
          .frame(maxHeight: .infinity)
      }
    }
  }

  private func close() {
    if let onClose { onClose() } else { dismiss() }
  }

  var body: some View {
    Group {
      if asColumn {
        VStack(spacing: 0) {
          HStack {
            Text("Agent Panel")
              .font(.headline)
              .accessibilityAddTraits(.isHeader)
            Spacer()
            Button("Done") { close() }
              .accessibilityIdentifier("panel-done")
          }
          .padding(.horizontal, 20)
          .padding(.vertical, 10)
          content
        }
      } else {
        NavigationStack {
          content
            .navigationTitle("Agent Panel")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
              ToolbarItem(placement: .confirmationAction) {
                Button("Done") { close() }
                  .accessibilityIdentifier("panel-done")
              }
            }
            .navigationDestination(for: String.self) { jobId in
              JobOutputView(jobId: jobId)
            }
        }
      }
    }
    // In the iPad column there is no navigation stack to push onto, so
    // the output shows in a sheet.
    .sheet(item: $shownJob) { job in
      NavigationStack {
        JobOutputView(jobId: job.id)
          .toolbar {
            ToolbarItem(placement: .cancellationAction) {
              Button("Done") { shownJob = nil }
            }
          }
      }
      .environment(store)
      .environment(agents)
    }
    .onAppear { store.refreshPanel() }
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
    List {
      if !panel.subagents.isEmpty {
        Section {
          ForEach(panel.subagents) { subagent in
            Button {
              onOpen(subagent.path)
            } label: {
              SubagentRow(subagent: subagent, live: agents.agent(path: subagent.path))
            }
            .buttonStyle(.plain)
          }
        } header: {
          header("Subagents", panel.workingSubagents.isEmpty ? nil : "\(panel.workingSubagents.count) working")
        }
      }
      if !panel.todo.isEmpty {
        Section {
          ForEach(panel.todo) { item in TodoRow(item: item) }
        } header: {
          header("Plan", "\(panel.todo.filter { $0.status == .done }.count) of \(panel.todo.count) done")
        }
        .accessibilityIdentifier("panel-plan")
      }
      if !panel.jobs.isEmpty {
        let running = panel.jobs.filter(\.isRunning)
        let finished = panel.jobs.filter { !$0.isRunning }
        Section {
          ForEach(running) { job in jobRow(job) }
          if !finished.isEmpty {
            DisclosureGroup(isExpanded: $showFinishedJobs) {
              ForEach(finished) { job in jobRow(job) }
            } label: {
              Text("Finished (\(finished.count))")
                .foregroundStyle(.secondary)
            }
          }
        } header: {
          header("Jobs", running.isEmpty ? "None running" : "\(running.count) running")
        }
      }
      if !panel.timers.isEmpty {
        Section {
          ForEach(panel.timers) { timer in
            TimerRow(timer: timer)
              .swipeActions(edge: .trailing) {
                if timer.status == .pending {
                  Button(timer.kind == .watch ? "Stop Watching" : "Cancel Timer", systemImage: "xmark", role: .destructive) {
                    cancelling = timer
                  }
                }
              }
              .contextMenu {
                if timer.status == .pending {
                  Button(
                    timer.kind == .watch ? "Stop Watching" : "Cancel Timer", systemImage: "xmark", role: .destructive
                  ) { cancelling = timer }
                }
              }
          }
        } header: {
          header("Timers and Watches", panel.pendingTimers.isEmpty ? nil : "\(panel.pendingTimers.count) waiting")
        }
      }
    }
    .listStyle(.insetGrouped)
    .scrollEdgeEffectStyle(.soft, for: .all)
    .animation(.default, value: panel)
    .refreshable { store.refreshPanel() }
  }

  private func header(_ title: String, _ summary: String?) -> some View {
    HStack {
      Text(title)
      Spacer()
      if let summary {
        Text(summary)
          .textCase(nil)
          .monospacedDigit()
      }
    }
  }

  @ViewBuilder private func jobLink(_ job: AgentJob) -> some View {
    if sizeClass == .regular {
      Button {
        shownJob = JobRef(id: job.id)
      } label: {
        HStack {
          JobRow(job: job)
          Image(systemName: "chevron.forward")
            .font(.footnote.weight(.semibold))
            .foregroundStyle(.tertiary)
        }
        .contentShape(.rect)
      }
      .buttonStyle(.plain)
    } else {
      NavigationLink(value: job.id) {
        JobRow(job: job)
      }
    }
  }

  private func jobRow(_ job: AgentJob) -> some View {
    jobLink(job)
    .swipeActions(edge: .trailing) {
      if job.isRunning {
        Button("Stop", systemImage: "stop.fill", role: .destructive) { stopping = job }
      }
    }
    .contextMenu {
      Button("Copy Command", systemImage: "doc.on.doc") { UIPasteboard.general.string = job.command }
      if job.isRunning {
        Button("Stop Job", systemImage: "stop.fill", role: .destructive) { stopping = job }
      }
    }
  }
}

// MARK: - Rows

private struct TodoRow: View {
  let item: TodoItem

  var body: some View {
    HStack(alignment: .firstTextBaseline, spacing: 10) {
      icon
        .frame(width: 20)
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
    .accessibilityElement(children: .combine)
    .accessibilityValue(Self.statusText(item.status))
  }

  @ViewBuilder private var icon: some View {
    switch item.status {
    case .done: Image(systemName: "checkmark.circle.fill").foregroundStyle(.green)
    case .active: Image(systemName: "circle.dotted.circle").foregroundStyle(.tint).symbolEffect(.pulse)
    case .blocked: Image(systemName: "exclamationmark.circle.fill").foregroundStyle(.orange)
    case .pending: Image(systemName: "circle").foregroundStyle(.tertiary)
    }
  }

  static func statusText(_ status: TodoItem.Status) -> String {
    switch status {
    case .done: "Done"
    case .active: "In progress"
    case .blocked: "Blocked"
    case .pending: "To do"
    }
  }
}

private struct JobRow: View {
  let job: AgentJob

  var body: some View {
    HStack(alignment: .firstTextBaseline, spacing: 10) {
      icon.frame(width: 20)
      VStack(alignment: .leading, spacing: 3) {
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
    .accessibilityIdentifier("panel-job")
  }

  @ViewBuilder private var icon: some View {
    if job.isRunning {
      ProgressView().controlSize(.small)
    } else if job.succeeded {
      Image(systemName: "checkmark.circle.fill").foregroundStyle(.green)
    } else if job.status == .stopped {
      Image(systemName: "stop.circle.fill").foregroundStyle(.secondary)
    } else {
      Image(systemName: "xmark.circle.fill").foregroundStyle(.red)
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
      Image(systemName: timer.kind == .watch ? "eye" : "alarm")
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
      Image(systemName: "chevron.right")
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
private struct JobOutputView: View {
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
      if !loaded { ProgressView() }
    }
    .navigationTitle(job?.name ?? "Output")
    .navigationBarTitleDisplayMode(.inline)
    .safeAreaBar(edge: .top, spacing: 0) {
      if let job {
        HStack(spacing: 8) {
          if job.isRunning { ProgressView().controlSize(.mini) }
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
        Button("Copy Output", systemImage: "doc.on.doc") { UIPasteboard.general.string = text }
        if job?.isRunning == true {
          Button("Stop Job", systemImage: "stop.fill", role: .destructive) { confirmStop = true }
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
