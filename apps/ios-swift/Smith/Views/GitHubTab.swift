import SwiftUI

/// The GitHub tab's state for one folder: the repository, and its Actions
/// runs of this branch or of all branches (the web's Actions segment).
@MainActor @Observable
final class GitHubRuns {
  let api: AgentAPI
  let cwd: String

  private(set) var repo: GitHubRepo?
  private(set) var repoError: String?
  private(set) var runs: [GitHubRun]?
  private(set) var error: String?
  /// The run write that runs: "rerun-failed", "rerun", or "cancel".
  private(set) var busy: String?

  init(api: AgentAPI, cwd: String) {
    self.api = api
    self.cwd = cwd
  }

  var available: Bool { repo?.available == true }
  var work: GHWork { GHWork(api: api, cwd: cwd) }
  var openAgent: ((String) -> Void)?
  var newAgentDraft: ((String) -> Void)?
  var insertPrompt: ((String) -> Void)?
  var agentId: String?
  var page: GHPage?
  var revision = 0
  private var repoRevision = 0
  private var runsBranch: String?
  private var runsRequest = UUID()
  private var lastView = Date.distantPast

  /// Keep the server's repository watch alive across short moves between pages.
  func watch() async {
    while !Task.isCancelled {
      if Date.now.timeIntervalSince(lastView) >= 30 {
        lastView = .now
        do { try await work.write("watch/view") } catch { lastView = .distantPast }
      }
      try? await Task.sleep(for: .seconds(60))
    }
  }

  func refreshCounts() async {
    guard revision != repoRevision else { return }
    await loadRepo()
  }

  func showPR(_ number: Int) { page = .detail(pr: true, number: number) }
  func createPR() { page = .create(pr: true) }

  func loadRepo() async {
    do {
      let version = revision
      let value = try await api.gitHubRepo(cwd: cwd)
      guard !Task.isCancelled else { return }
      repo = value
      repoRevision = version
      repoError = nil
    } catch {
      guard !Task.isCancelled else { return }
      repoError = (error as? APIError)?.message ?? error.localizedDescription
    }
  }

  func loadRuns(branch: String?) async {
    let token = UUID()
    runsRequest = token
    if runsBranch != branch {
      runsBranch = branch
      runs = nil
      error = nil
    }
    do {
      let value = GitHubRun.sorted(try await api.gitHubRuns(cwd: cwd, branch: branch))
      guard !Task.isCancelled, runsRequest == token else { return }
      if runs != value { runs = value }
      error = nil
    } catch is CancellationError {
    } catch {
      guard !Task.isCancelled, runsRequest == token else { return }
      self.error = (error as? APIError)?.message ?? error.localizedDescription
    }
  }

  /// Run again or cancel; the notice as the web's toast. Returns the
  /// failure text.
  func write(_ key: String, run: Int) async -> String? {
    guard busy == nil else { return nil }
    busy = key
    defer { busy = nil }
    do {
      switch key {
      case "cancel": try await api.gitHubCancel(cwd: cwd, run: run)
      default: try await api.gitHubRerun(cwd: cwd, run: run, failedOnly: key == "rerun-failed")
      }
      return nil
    } catch {
      let message = (error as? APIError)?.message ?? error.localizedDescription
      return message.isEmpty ? "GitHub failed" : message
    }
  }
}

/// Only the visible page registers interest and reloads. The event comes from
/// the conversation's existing machine stream. A burst (including a local write
/// plus its echo) restarts the delay, not the view or its draft state.
private struct GHRefresh: ViewModifier {
  let hub: GitHubRuns
  let enabled: Bool
  let live: Bool
  let key: [String]
  let load: @MainActor () async -> Bool
  @Environment(ConversationStore.self) private var store
  @Environment(MachinesStore.self) private var machines
  @Environment(\.scenePhase) private var phase
  @State private var lastChange: [Int]?

  func body(content: Content) -> some View {
    let client = hub.api.client
    let active = enabled && phase == .active
    let watch = active && live && !DemoServer.isDemo(client)
      && (!client.isRemote || machines.machine(client.machine)?.features?.contains("github-live") != false)
    let change = [hub.revision, watch ? store.githubChange : 0]
    content
      .task(id: watch) { if watch { await hub.watch() } }
      .task(id: active ? key + change.map(String.init) : nil) {
        guard active else { return }
        if let lastChange, lastChange != change {
          try? await Task.sleep(for: .milliseconds(400))
          guard !Task.isCancelled else { return }
        }
        lastChange = change
        while !Task.isCancelled {
          let pending = await load()
          try? await Task.sleep(for: .seconds(pending ? 12 : (watch ? 300 : 60)))
        }
      }
  }
}

extension View {
  /// Return true to poll active checks and workflow runs more often.
  func ghRefresh(
    _ hub: GitHubRuns, enabled: Bool = true, live: Bool = true, key: [String] = [],
    load: @escaping @MainActor () async -> Bool
  ) -> some View {
    modifier(GHRefresh(hub: hub, enabled: enabled, live: live, key: key, load: load))
  }
}

/// Issues, pull requests and workflow runs for the conversation's repository.
struct GitHubTab: View {
  let github: GitHubRuns
  let branch: String?
  let visible: Bool
  let open: (GitHubRun) -> Void

  @AppStorage("smith.github.segment") private var segment = "issues"
  @AppStorage("smith.github.runFilter") private var filter = "branch"
  @Environment(\.openURL) private var openURL

  private var listBranch: String? { filter == "branch" ? branch : nil }

  var body: some View {
    Group {
      if let repo = github.repo {
        if repo.available {
          if DemoServer.isDemo(github.api.client) {
            // The bundled server only provides the Actions fixtures.
            list(repo)
          } else {
            content(repo)
          }
        } else {
          unavailable(repo.reason)
        }
      } else if let error = github.repoError {
        unavailable(error)
      } else {
        VStack(spacing: 12) {
          SmithSpinner(size: .large)
          Text("Looking for the GitHub repository…").foregroundStyle(.secondary)
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity)
      }
    }
    .task(id: visible) {
      guard visible, github.repo == nil else { return }
      await github.loadRepo()
    }
  }

  private func content(_ repo: GitHubRepo) -> some View {
    @Bindable var hub = github
    return VStack(spacing: 0) {
      Picker("GitHub", selection: $segment) {
        Text(repo.openIssues.map { "Issues \($0)" } ?? "Issues").tag("issues")
        Text(repo.openPullRequests.map { "PRs \($0)" } ?? "Pull Requests").tag("prs")
        Text("Actions").tag("actions")
      }
      .pickerStyle(.segmented)
      .padding(.horizontal).padding(.vertical, 6)
      if segment == "actions" {
        list(repo)
      } else if segment == "issues" && repo.issuesEnabled == false {
        ContentUnavailableView("Issues Disabled", icon: .github,
          description: Text("Issues are turned off for this repository."))
      } else {
        GHList(hub: github, pr: segment == "prs", visible: visible).id(segment)
      }
    }
    .background(Color(.systemGroupedBackground))
    .onChange(of: github.page, initial: true) { _, page in
      if let page { segment = page.pr ? "prs" : "issues" }
    }
    .sheet(item: $hub.page) { page in
      NavigationStack {
        Group {
          switch page {
          case .create(let pr): GHCreate(hub: github, pr: pr)
          case .detail(let pr, let number):
            GHDetail(hub: github, branch: branch, pr: pr, number: number)
          }
        }
        .navigationBarTitleDisplayMode(.inline)
        .toolbar {
          ToolbarItem(placement: .cancellationAction) {
            Button("Close", systemImage: "xmark") { github.page = nil }
          }
        }
      }
    }
  }

  private func unavailable(_ reason: String?) -> some View {
    ContentUnavailableView {
      Label("GitHub Is Not Available", icon: .github)
    } description: {
      if let reason { Text(reason) }
    } actions: {
      Button("Try Again", icon: .reconnect) { Task { await github.loadRepo() } }
        .buttonStyle(.bordered)
    }
  }

  private func list(_ repo: GitHubRepo) -> some View {
    List {
      Section {
        Picker("Runs", selection: $filter) {
          Text("This Branch").tag("branch")
          Text("All Branches").tag("all")
        }
        .pickerStyle(.segmented)
        .listRowBackground(Color.clear)
        .listRowInsets(EdgeInsets())
        .accessibilityIdentifier("runs-filter")
      }
      if filter == "branch" && (branch ?? "").isEmpty {
        ContentUnavailableView(
          "No Branch", icon: .branch,
          description: Text("This folder has no branch checked out. Choose All Branches to see all runs."))
          .listRowBackground(Color.clear)
      } else if let error = github.error, github.runs == nil {
        Label(error, icon: .warning).foregroundStyle(.orange)
      } else if let runs = github.runs {
        if runs.isEmpty {
          ContentUnavailableView(
            "No Workflow Runs", icon: .github,
            description: Text(
              filter == "branch" ? "No GitHub Actions runs on \(branch ?? "")." : "No GitHub Actions runs."))
            .listRowBackground(Color.clear)
        } else {
          Section {
            ForEach(runs) { run in
              Button {
                open(run)
              } label: {
                RunRow(run: run)
              }
              .foregroundStyle(.primary)
            }
          } header: {
            Text(repo.nameWithOwner ?? "Workflow Runs")
          }
        }
      } else {
        SmithSpinner(size: .md, label: "Loading workflow runs").frame(maxWidth: .infinity)
      }
    }
    .listStyle(.insetGrouped)
    .pageMargins()
    .scrollEdgeEffectStyle(.soft, for: .all)
    .refreshable { await github.loadRuns(branch: listBranch) }
    .safeAreaInset(edge: .bottom) {
      if let url = repo.url.flatMap({ URL(string: "\($0)/actions") }) {
        Button {
          openURL(url)
        } label: {
          Label("Open on GitHub", icon: .externalLink)
            .frame(minHeight: 30)
        }
        .buttonStyle(.glass)
        .lineLimit(1)
        .dynamicTypeSize(...DynamicTypeSize.accessibility1)
        .padding(.bottom, 8)
        .accessibilityHint("Opens the workflow runs on GitHub.")
      }
    }
    .ghRefresh(
      github, enabled: visible && github.page == nil && (filter != "branch" || !(branch ?? "").isEmpty),
      key: [filter, listBranch ?? ""]
    ) {
      await github.loadRuns(branch: listBranch)
      return github.runs?.contains(where: { $0.state.isActive }) == true
    }
  }
}

/// A run's state: a spinner while it runs, else the web's icon and color.
struct RunStateIcon: View {
  let state: RunState
  /// One width for every state, so the titles line up (the spinner is
  /// narrower than the icons).
  @ScaledMetric(relativeTo: .body) private var side = 22.0

  var body: some View {
    Group {
      switch state {
      case .running: SmithSpinner(size: .sm, color: .orange, label: state.title)
      case .queued: Image(icon: .runQueued).foregroundStyle(.secondary)
      case .success: Image(icon: .done).foregroundStyle(.green)
      case .failure: Image(icon: .failed).foregroundStyle(.red)
      case .cancelled: Image(icon: .cancelRun).foregroundStyle(.secondary)
      case .skipped: Image(icon: .runSkipped).foregroundStyle(.secondary)
      }
    }
    .frame(minWidth: side)
    .accessibilityLabel(state.title)
  }
}

private struct RunRow: View {
  let run: GitHubRun
  @Environment(\.dynamicTypeSize) private var typeSize

  var body: some View {
    // At the accessibility sizes, the title wraps in full and the details
    // go one under the other.
    let large = typeSize.isAccessibilitySize
    HStack(alignment: .firstTextBaseline, spacing: 10) {
      RunStateIcon(state: run.state)
      VStack(alignment: .leading, spacing: 3) {
        HStack(alignment: .firstTextBaseline) {
          Text(run.displayTitle.isEmpty ? run.workflowName : run.displayTitle)
            .fontWeight(.semibold)
            .lineLimit(large ? nil : 2)
          if !large {
            Spacer(minLength: 8)
            age
          }
        }
        if large {
          VStack(alignment: .leading, spacing: 2) {
            Text("\(run.workflowName) · \(run.eventTitle)")
            Text(run.headBranch).monospaced()
            age
          }
          .font(.caption)
          .foregroundStyle(.secondary)
        } else {
          HStack(spacing: 6) {
            Text(run.workflowName).lineLimit(1)
            Text(run.headBranch).monospaced().lineLimit(1).truncationMode(.middle)
            Spacer(minLength: 4)
            Text(run.eventTitle)
          }
          .font(.caption)
          .foregroundStyle(.secondary)
        }
      }
    }
    .contentShape(.rect)
    .accessibilityElement(children: .combine)
    .accessibilityAddTraits(.isButton)
  }

  private var age: some View {
    Text(Format.relative(run.created)).font(.caption).foregroundStyle(.secondary).monospacedDigit()
  }
}

/// One run: its state, title, workflow, branch, event, and time; Rerun
/// Failed Jobs, Rerun All Jobs, or Cancel Run; then its jobs with their
/// steps (a failed job opens, with its failed log).
struct RunPage: View {
  let github: GitHubRuns
  let changes: GitChanges?
  @State var run: GitHubRun
  /// The jobs' dividers start at their names (the state icon is 22 pt).
  @ScaledMetric(relativeTo: .body) private var jobInset = 30.0
  @State private var error: String?
  @State private var failure: String?
  @Environment(\.openURL) private var openURL

  var body: some View {
    let state = run.state
    List {
      Section {
        VStack(alignment: .leading, spacing: 6) {
          HStack(spacing: 8) {
            RunStateIcon(state: state)
            Text(state.title).font(.subheadline.weight(.semibold))
          }
          Text(run.displayTitle.isEmpty ? run.workflowName : run.displayTitle)
            .font(.headline)
          Text(
            [run.workflowName, run.headBranch, run.eventTitle, Format.relative(run.created)]
              .filter { !$0.isEmpty }.joined(separator: " · ")
          )
          .font(.caption)
          .foregroundStyle(.secondary)
          if let attempt = run.attempt, attempt > 1 {
            Text("Attempt \(attempt)").font(.caption).foregroundStyle(.secondary)
          }
        }
        .accessibilityElement(children: .combine)
        buttons(state)
      }
      if let error {
        Label(error, icon: .warning).foregroundStyle(.orange)
      }
      if let jobs = run.jobs {
        Section("Jobs · \(jobs.count)") {
          // One list row for all the jobs, with its own dividers: a cell
          // boundary between two jobs drew a 1 px seam over the whole width.
          VStack(alignment: .leading, spacing: 0) {
            ForEach(Array(jobs.enumerated()), id: \.element.id) { index, job in
              if index > 0 {
                Divider().padding(.leading, jobInset).padding(.vertical, 11)
              }
              JobRow(github: github, run: run.databaseId, job: job)
            }
          }
          .alignmentGuide(.listRowSeparatorLeading) { [jobInset] in $0[.leading] + jobInset }
        }
      } else if error == nil {
        SmithSpinner(size: .md, label: "Loading the run").frame(maxWidth: .infinity)
      }
    }
    .listStyle(.insetGrouped)
    .navigationTitle(run.workflowName.isEmpty ? "Run" : run.workflowName)
    .navigationBarTitleDisplayMode(.inline)
    .toolbar {
      if let url = URL(string: run.url), !run.url.isEmpty {
        ToolbarItem(placement: .primaryAction) {
          Button("Open on GitHub", icon: .externalLink) { openURL(url) }
        }
      }
    }
    .refreshable { await load() }
    .gitNotice(changes)
    .alert("GitHub Failed", isPresented: Binding(get: { failure != nil }, set: { if !$0 { failure = nil } })) {
      Button("OK") {}
    } message: {
      Text(failure ?? "")
    }
    .ghRefresh(github) {
      await load()
      return run.state.isActive
    }
  }

  @ViewBuilder private func buttons(_ state: RunState) -> some View {
    let active = state.isActive
    let anyFailed =
      state == .failure || state == .cancelled
      || (run.jobs ?? []).contains { $0.state == .failure || $0.state == .cancelled }
    if !active && anyFailed {
      writeButton("Rerun Failed Jobs", icon: .rerun, key: "rerun-failed", notice: "Running the failed jobs again")
    }
    if !active {
      writeButton("Rerun All Jobs", icon: .rerun, key: "rerun", notice: "Running all jobs again")
    } else {
      writeButton("Cancel Run", icon: .cancelRun, key: "cancel", notice: "Cancelling the run")
    }
  }

  private func writeButton(_ title: String, icon: Icon, key: String, notice: String) -> some View {
    Button {
      Task {
        if let message = await github.write(key, run: run.databaseId) {
          failure = message
        } else {
          changes?.notice = GitNotice(title: notice)
          github.revision += 1
        }
      }
    } label: {
      HStack {
        Label(title, icon: icon)
        Spacer()
        if github.busy == key { SmithSpinner(size: .md, label: title) }
      }
    }
    .disabled(github.busy != nil)
  }

  private func load() async {
    do {
      let value = try await github.api.gitHubRun(cwd: github.cwd, id: run.databaseId)
      guard !Task.isCancelled else { return }
      run = value
      error = nil
    } catch is CancellationError {
    } catch {
      guard !Task.isCancelled else { return }
      self.error = (error as? APIError)?.message ?? error.localizedDescription
    }
  }
}

/// A job: its state, name, and time; open: its steps, and for a failed job
/// its failed log.
private struct JobRow: View {
  let github: GitHubRuns
  let run: Int
  let job: GitHubJob
  @State private var open: Bool?
  @ScaledMetric(relativeTo: .body) private var iconWidth = 22.0
  @Environment(\.dynamicTypeSize) private var typeSize
  @State private var log: GitHubJobLog?
  @State private var logError: String?
  @Environment(\.openURL) private var openURL

  var body: some View {
    let failed = job.state == .failure
    let expanded = open ?? failed
    // The job and its open steps, with dividers inset to the text (a
    // DisclosureGroup's child rows drew their separators at different
    // places, some at the edge).
    VStack(alignment: .leading, spacing: 0) {
      HStack(spacing: 8) {
          RunStateIcon(state: job.state)
          Text(job.name).lineLimit(2).foregroundStyle(.primary)
          Spacer(minLength: 8)
          Text(RunState.duration(job.startedAt, job.completedAt))
            .font(.caption.monospacedDigit())
            .foregroundStyle(.secondary)
          Image(icon: .chevronRight)
            .font(.footnote.weight(.semibold))
            .foregroundStyle(.tint)
            .rotationEffect(.degrees(expanded ? 90 : 0))
            .accessibilityHidden(true)
      }
      .contentShape(.rect)
      .onTapGesture {
        withAnimation(.snappy(duration: 0.25)) { open = !expanded }
      }
      .accessibilityElement(children: .combine)
      .accessibilityAction { open = !expanded }
      .accessibilityValue(expanded ? "expanded" : "collapsed")
      .accessibilityAddTraits(.isButton)
      if expanded {
        divider.padding(.top, 10)
        steps.padding(.leading, iconWidth + 8)
      }
    }
  }

  /// The steps, the failed log, and Open the Job on GitHub.
  private var steps: some View {
      VStack(alignment: .leading, spacing: 0) {
        if job.steps.isEmpty {
          Text("No steps yet.").font(.footnote).foregroundStyle(.secondary)
            .padding(.vertical, 10)
        }
        ForEach(Array(job.steps.enumerated()), id: \.element.id) { index, step in
          if index > 0 { divider }
          // At the accessibility sizes the duration goes under the name,
          // so the name does not break inside a word.
          HStack(alignment: large ? .firstTextBaseline : .center, spacing: 8) {
            RunStateIcon(state: step.state).font(.caption).frame(width: iconWidth)
            VStack(alignment: .leading, spacing: 2) {
              Text(step.name)
                .font(.footnote)
                .foregroundStyle(step.state == .skipped ? .secondary : .primary)
                .lineLimit(large ? nil : 2)
              if large { duration(step) }
            }
            Spacer(minLength: 8)
            if !large { duration(step) }
          }
          .padding(.vertical, 10)
          .accessibilityElement(children: .combine)
        }
        if job.state == .failure {
          failedLog.padding(.vertical, 10)
        }
        if let url = URL(string: job.url), !job.url.isEmpty {
          divider
          Button("Open the Job on GitHub", icon: .externalLink) { openURL(url) }
            .font(.footnote)
            .buttonStyle(.borderless)
            .padding(.vertical, 10)
        }
      }
  }

  private var large: Bool { typeSize.isAccessibilitySize }

  private func duration(_ step: GitHubStep) -> some View {
    Text(RunState.duration(step.startedAt, step.completedAt))
      .font(.caption.monospacedDigit())
      .foregroundStyle(.secondary)
  }

  private var divider: some View {
    Divider().padding(.leading, iconWidth + 8)
  }

  @ViewBuilder private var failedLog: some View {
    Group {
      if let log {
        if let text = log.log, !text.isEmpty {
          VStack(alignment: .leading, spacing: 4) {
            // As the web (`whitespace-pre`, `overflow-auto`, `p-2`): long
            // lines scroll sideways, and the padding is outside the scroll,
            // so the text is cut 8 pt inside the box on every side.
            ScrollView([.vertical, .horizontal]) {
              Text(text)
                .font(.caption2.monospaced())
                .textSelection(.enabled)
            }
            .frame(maxHeight: 260)
            .padding(8)
            .background(Color(.secondarySystemFill), in: .rect(cornerRadius: 8))
            if log.truncated == true {
              Text("The log is cut to its last lines.").font(.caption).foregroundStyle(.secondary)
            }
          }
          .accessibilityLabel("Failed log")
        } else {
          Text("No log. Open the job on GitHub.").font(.footnote).foregroundStyle(.secondary)
        }
      } else if let logError {
        Label(logError, icon: .warning).font(.footnote).foregroundStyle(.orange)
      } else {
        SmithSpinner(size: .md, label: "Loading the log").frame(maxWidth: .infinity)
      }
    }
    .task {
      guard log == nil else { return }
      do {
        log = try await github.api.gitHubJobLog(cwd: github.cwd, run: run, job: job.databaseId)
      } catch {
        logError = (error as? APIError)?.message ?? error.localizedDescription
      }
    }
  }
}
