import SwiftUI

struct ConversationView: View {
  @Environment(AppModel.self) private var app
  @Environment(AgentsStore.self) private var agents
  @Environment(\.scenePhase) private var scenePhase
  @State private var wasInBackground = false
  let agentPath: String
  var onArchived: () -> Void
  /// Open another agent (the parent or a subagent).
  var onOpen: (String) -> Void = { _ in }
  /// Grows at each open of this agent (the list, a notification, a link):
  /// an open while the agent shows starts on Conversation too.
  var openRequest = 0
  /// `-openTab` and `-openPanel` apply to the first open after launch
  /// only. Read at each open, they sent every agent of the process to that
  /// tab (a launch with `-openTab history` kept History for all opens).
  private static var launchTabUsed = false

  @State private var store: ConversationStore?
  @State private var position = ScrollPosition(edge: .bottom)
  /// The offset when a page was pushed over the tabs (see `covered`).
  @State private var coveredOffset: CGFloat?
  /// Scrolls to a row by its ID. `ScrollPosition.scrollTo(id:)` needs the
  /// rows as scroll targets, which hung the app (see `messages`).
  @State private var reader: ScrollViewProxy?
  /// The height of the composer bar (with the queue line).
  @State private var barHeight: CGFloat = 0
  /// The UIKit scroll view, to stop a fling before Scroll to Bottom.
  @State private var scrollHandle = ScrollViewHandle()
  @State private var atBottom = true
  /// Auto-Scroll to Latest (Settings; off by default, as on the web).
  @AppStorage(AutoScroll.key) private var autoScroll = false
  /// The list engine (`-listEngine`, Debug only; see `ListEngines.swift`).
  private let engine = ListEngine.selected
  @Environment(\.accessibilityReduceMotion) private var reduceMotion
  /// What the jump buttons can do now (see `JumpState`).
  @State private var jump = JumpState()
  /// True while Jump to First Message loads the earlier pages.
  @State private var loadingFirst = false
  @State private var positioned = false
  /// The scroll geometry, kept outside SwiftUI state (it changes each frame).
  @State private var tracker = ScrollTracker()
  /// Room below the end, so that the message you sent can sit at the top
  /// while the reply is short (as on the web). It shrinks as the reply
  /// grows.
  @State private var reserve: CGFloat = 0
  #if DEBUG
    /// `-debugShrink <pt>`: extra height above the end, taken away 3 s
    /// after the open (a late shrink, as a row that measures smaller).
    @State private var debugExtra = CGFloat(UserDefaults.standard.double(forKey: "debugShrink"))
    /// `-debugBarGrow <pt>`: the bottom bar grows by this 3 s after the
    /// open (as a jump row, a queue line, or a longer message does).
    @State private var debugBar: CGFloat = 0
  #endif
  @State private var renaming = false
  @State private var newName = ""
  /// The shown tab of the tab bar (for this open of the agent).
  @State private var tab = ConversationTab.conversation
  /// The job whose output is pushed from the Agent tab (iPhone).
  @State private var pushedJob: AgentPanelView.JobRef?
  /// A subagent opened from its `spawn_subagent` row: pushed over this
  /// conversation, so Back returns to the same place.
  @State private var pushedAgent: PushedAgent?
  struct PushedAgent: Identifiable, Hashable {
    let path: String
    var id: String { path }
  }
  /// The Git state of the agent's folder (the Changes tab), and its page.
  @State private var changes: GitChanges?
  /// The Files tab: the agent's folder and the pushed file pages.
  @State private var files: ProjectFiles?
  @State private var changesRoute: ChangesRoute?
  /// The GitHub tab's Actions runs (when the folder is on GitHub).
  @State private var github: GitHubRuns?
  @State private var pushedRun: GitHubRun?
  /// `-openTab history`: the Changes tab starts at History.
  @State private var startAtHistory = false
  /// The full-screen image viewer, and the namespace of its zoom.
  @State private var lightbox = Lightbox()
  /// The collection list's controller, one per agent (see
  /// `CollectionConversationList.controller`).
  @State private var chat = ChatController()
  @Namespace private var imageSpace

  var body: some View {
    Group {
      if let store {
        pages(store)
          .environment(store)
          .environment(lightbox)
          .environment(\.openAgentPath, OpenAgentPathAction(run: onOpen))
          .environment(\.openSubagent, OpenAgentPathAction { pushedAgent = PushedAgent(path: $0) })
          .environment(\.openChanges, OpenAgentPathAction { _ in tab = .changes })
          .onAppear { setUpLightbox(store) }
          // A tap on a job's name in a terminal call: its output, pushed
          // over the tab where you are, so Back returns there.
          .onChange(of: store.revealJob) { _, job in
            guard let job else { return }
            store.revealJob = nil
            pushedJob = .init(id: job)
          }
          // A link to a file in a message: the file, pushed (see
          // `fileLink`). Other links open as before.
          .environment(\.openURL, OpenURLAction { url in
            guard let target = Self.fileLink(url) else { return .systemAction }
            store.fileToShow = target
            return .handled
          })
          .fullScreenCover(item: $lightbox.request) { request in
            LightboxView(images: request.images, namespace: imageSpace, current: request.start)
          }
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
                Image(icon: .parentLink)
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
      ToolbarItem(placement: .primaryAction) {
        moreMenu
      }
    }
    .alert("Rename Agent", isPresented: $renaming) {
      TextField("Name", text: $newName)
      Button("Cancel", role: .cancel) {}
      Button("Rename") { rename() }
    }
    // The stream follows the conversation's place in a window (UIKit's
    // `didMoveToWindow`), not `onAppear` and `onDisappear`. SwiftUI sent
    // `onDisappear` to a conversation it had just opened (the list row of
    // a streaming agent changes all the time, and the detail column was
    // built again), with no `onAppear` after it: a stop there ended the
    // stream before its first `state_sync`, and the agent showed "Loading
    // agent…" for ever. And a conversation left with the keyboard up got
    // no `onDisappear` at all, and kept its stream. A page that the
    // conversation pushes (a diff, a file, a job's output, the browser)
    // takes it out of the window too, but its stream goes on: see
    // `WindowProbe`.
    .background(
      WindowProbe { inWindow in
        if inWindow { store?.start() } else { store?.stop() }
      })
    .task(id: agentPath) {
      // Back from a pushed page runs this task again (a covered page's
      // tasks end): the same conversation keeps its store and its list
      // (the stream follows the window, see `WindowProbe`).
      if let store, store.api.agentPath == agentPath { return }
      let store = ConversationStore(
        client: agents.client, context: app.context(for: agentPath), agentPath: agentPath)
      self.store = store
      if chat.opened { chat = ChatController() }
      store.start()
      // A job of this agent that a terminal call of another agent showed.
      if let pending = ConversationStore.pendingReveal, pending.agentPath == agentPath {
        ConversationStore.pendingReveal = nil
        pushedJob = .init(id: pending.jobId)
      }
      tracker.anchorID = nil
      tracker.reserve = 0
      reserve = 0
      #if DEBUG
        AutoJumps.start()
        if !Self.launchTabUsed {
          Self.launchTabUsed = true
          // For screenshots and checks: `-openPanel YES` opens the Agent tab.
          if UserDefaults.standard.bool(forKey: "openPanel") { tab = .agent }
          // `-openTab changes|agent` opens that tab (`diffs` and `history`
          // open Changes; `history` scrolls to History).
          switch UserDefaults.standard.string(forKey: "openTab") {
          case "changes", "diffs": tab = .changes
          case "history":
            tab = .changes
            startAtHistory = true
          case "files": tab = .files
          case "agent": tab = .agent
          case "github": tab = .github
          default: break
          }
        }
        // Checks of the tab switch on a device: `-autoTabs YES` goes
        // through the tabs twice, 2.5 s apart (see `PagerProbe`).
        if UserDefaults.standard.bool(forKey: "autoTabs") {
          for step in 1...6 {
            try? await Task.sleep(for: .seconds(2.5))
            tab = ConversationTab(rawValue: step % ConversationTab.allCases.count) ?? .conversation
            print("[pager] switch to \(tab)")
          }
        }
        // Checks of the jump to a job: `-revealJob <id>` does what a tap
        // on the job's name in a terminal line does, after 3 s.
        if let job = UserDefaults.standard.string(forKey: "revealJob") {
          try? await Task.sleep(for: .seconds(3))
          store.revealJob = job
        }
      #endif
    }
    // Connect again after the background only (iOS cuts the connection
    // there), not after Control Center or a system alert (`.inactive`):
    // each restart loads all the items again.
    .onChange(of: scenePhase) { _, phase in
      if phase == .background { wasInBackground = true }
      if phase == .active && wasInBackground {
        wasInBackground = false
        store?.restart()
        Task { await debugChecks("resume") }
      }
    }
    // Opened again while it shows (a notification, a link): Conversation,
    // with no page pushed over the tabs.
    .onChange(of: openRequest) {
      changesRoute = nil
      pushedJob = nil
      pushedAgent = nil
      files?.path = []
      tab = .conversation
    }
  }

  /// The file of a link in a message: a link with no scheme (a path from
  /// the agent's folder, `src/app.ts`), an absolute or `~` path, or a
  /// `file:` URL. A line is `#L12`, `#L12-L20`, or `:12` at the end.
  static func fileLink(_ url: URL) -> FileTarget? {
    var scheme = url.scheme?.lowercased()
    // `notes.md:12` parses with the scheme `notes.md`: a path with a line.
    if scheme != nil, scheme != "file", url.absoluteString.wholeMatch(of: /[\w.~\/-]+\.[\w]+:\d+(-\d+)?/) != nil {
      scheme = nil
    }
    guard scheme == nil || scheme == "file" else { return nil }
    var text = scheme == "file" ? url.path(percentEncoded: false) : (url.absoluteString.removingPercentEncoding ?? "")
    var line: Int?
    var endLine: Int?
    if let fragment = url.fragment, let match = fragment.wholeMatch(of: /L(\d+)(?:-L?(\d+))?/) {
      line = Int(match.1)
      endLine = match.2.flatMap { Int($0) }
    }
    if let hash = text.firstIndex(of: "#") { text = String(text[..<hash]) }
    if line == nil, let match = text.firstMatch(of: /:(\d+)(?:-(\d+))?$/) {
      line = Int(match.1)
      endLine = match.2.flatMap { Int($0) }
      text = String(text[..<match.range.lowerBound])
    }
    guard !text.isEmpty, !text.hasPrefix("?") else { return nil }
    return FileTarget(path: text, line: line, endLine: endLine)
  }

  /// The tabs, in a system tab bar at the bottom: Conversation, Changes
  /// (the files and History), and Agent. The tab view is in the conversation's navigation
  /// stack: the title, Back, and More stay in its bar on every tab, and a
  /// page that a tab pushes (a diff, a commit, a job's output) covers the
  /// tab bar, as a push from a tab of a system app does.
  ///
  /// The bar shows icons only; the names stay for VoiceOver ("Changes, 3
  /// items") and for the long press that shows a tab's name.
  private func pages(_ store: ConversationStore) -> some View {
    TabView(selection: $tab) {
      Tab(value: ConversationTab.conversation) {
        content(store)
      } label: {
        tabLabel("Conversation", icon: .conversation)
      }
      Tab(value: ConversationTab.agent) {
        AgentPanelView(onOpen: onOpen, onOpenJob: { pushedJob = .init(id: $0) })
      } label: {
        tabLabel("Agent", icon: .agent)
      }
      .badge(runningCount(store))
      Tab(value: ConversationTab.changes) {
        changesPage
      } label: {
        tabLabel("Changes", icon: .changes)
      }
      .badge(changes?.status?.changedFiles ?? 0)
      Tab(value: ConversationTab.files) {
        filesPage
      } label: {
        tabLabel("Files", icon: .filesTab)
      }
      // As the web: a GitHub tab when the folder's repository is on GitHub.
      if let github, github.available || tab == .github {
        Tab(value: ConversationTab.github) {
          GitHubTab(github: github, branch: changes?.status?.branch, visible: tab == .github) { pushedRun = $0 }
            .gitNotice(changes)
        } label: {
          tabLabel("GitHub", icon: .github)
        }
      }
    }
    // A haptic for each git write that works or fails (each page shows
    // the banner: `gitNotice`).
    .sensoryFeedback(.success, trigger: changes?.successes ?? 0)
    .sensoryFeedback(.error, trigger: changes?.failures ?? 0)
    // The Git state of the agent's folder: its branch line at once (the
    // count on Diffs), again on each `git_changed` of the folder.
    .task(id: store.state.cwd) {
      guard let cwd = store.state.cwd, changes?.cwd != cwd else { return }
      let value = GitChanges(api: store.api, cwd: cwd)
      changes = value
      files = ProjectFiles(client: store.client, cwd: cwd)
      let hub = GitHubRuns(api: store.api, cwd: cwd)
      github = hub
      await value.loadStatus()
      // A folder in a repository: is it on GitHub (for the GitHub tab)?
      if !value.notRepository { await hub.loadRepo() }
    }
    // The Git status colors of the Files tab come from the changed files.
    .task(id: tab == .files) {
      guard tab == .files else { return }
      await changes?.loadFiles()
    }
    // The banner's Open, a tool card's Open, or a file link: the file page,
    // pushed over the tab where you are (it covers the tab bar). The tab
    // stays, so Back returns to the same place; only a tap on a tab changes
    // the tab. The file page's "Show in Files" opens its place in the tree.
    .onChange(of: store.fileToShow) { _, target in
      guard let target else { return }
      store.fileToShow = nil
      changesRoute = nil
      pushedJob = nil
      files?.show(target)
    }
    // Back from a pushed page: the list comes back into the window, and
    // SwiftUI moves it to the end within 0.1 s (the rows leave the lazy
    // stack while they are covered). Put it back where it was. (The list
    // rebuild on `ios-list` removes the need.)
    .onChange(of: covered) { _, now in
      if now {
        coveredOffset = tracker.offset
        return
      }
      guard let saved = coveredOffset else { return }
      coveredOffset = nil
      Task {
        for _ in 0..<8 {
          try? await Task.sleep(for: .milliseconds(50))
          if tracker.userScrolling { return }
          if abs(tracker.offset - saved) > 1 { position.scrollTo(y: saved) }
        }
        logPlacement("uncovered")
      }
    }
    .overlay(alignment: .top) {
      if let opened = store.agentOpenedFile {
        OpenedFileBanner(opened: opened) {
          store.agentOpenedFile = nil
          store.fileToShow = opened.target
        } close: {
          store.agentOpenedFile = nil
        }
        .padding(.horizontal, 12)
        .padding(.top, 6)
        .transition(.move(edge: .top).combined(with: .opacity))
      }
    }
    .animation(.snappy(duration: 0.3), value: store.agentOpenedFile)
    .task(id: store.gitChange) {
      guard store.gitChange > 0 else { return }
      // A burst of changes loads once.
      try? await Task.sleep(for: .milliseconds(300))
      guard !Task.isCancelled else { return }
      await changes?.refresh()
      await files?.load()
    }
    .navigationDestination(item: $changesRoute) { route in
      if let changes { ChangesDestination(changes: changes, route: route) }
    }
    .navigationDestination(item: $pushedRun) { run in
      if let github { RunPage(github: github, changes: changes, run: run) }
    }
    .navigationDestination(item: files?.binding(0) ?? .constant(nil)) { route in
      if let files {
        FilesDestination(files: files, route: route, index: 0, status: gitStatus)
          .environment(
            \.showInFiles,
            tab == .files
              ? nil
              : ShowInFilesAction { target in
                tab = .files
                files.reveal(target)
              })
      }
    }
    .onChange(of: store.state.streaming) { was, now in
      if was && !now { Task { await debugChecks("turnEnd") } }
    }
    .onChange(of: tab) { _, now in
      if now == .conversation { Task { await debugChecks("tab") } }
      // The composer is on the Conversation tab only.
      UIApplication.shared.sendAction(#selector(UIResponder.resignFirstResponder), to: nil, from: nil, for: nil)
    }
    .navigationDestination(item: $pushedJob) { job in
      JobOutputView(jobId: job.id)
        .environment(store)
    }
    .navigationDestination(item: $pushedAgent) { pushed in
      ConversationView(agentPath: pushed.path, onArchived: { pushedAgent = nil }, onOpen: onOpen)
    }
    // The agent's browser, live: from the Agent tab, a handoff, or a
    // `browser` call.
    .navigationDestination(
      item: Binding(get: { store.browserRequest }, set: { store.browserRequest = $0 })
    ) { request in
      BrowserLiveView(request: request)
        .environment(store)
    }
  }

  /// The Git status of each changed file, by its path from the folder.
  private var gitStatus: [String: String] {
    Dictionary((changes?.files ?? []).map { ($0.path, $0.status) }, uniquingKeysWith: { a, _ in a })
  }

  @ViewBuilder private var filesPage: some View {
    if let files {
      FilesTab(files: files, status: gitStatus, visible: tab == .files)
    } else {
      SmithLoader()
        .frame(maxWidth: .infinity, maxHeight: .infinity)
    }
  }

  @ViewBuilder private var changesPage: some View {
    if let changes {
      ChangesView(changes: changes, visible: tab == .changes, startAtHistory: startAtHistory) { changesRoute = $0 }
    } else {
      SmithLoader()
        .frame(maxWidth: .infinity, maxHeight: .infinity)
    }
  }

  /// What runs for the Agent tab's label: jobs, timers and watches, and
  /// subagents that work or wait.
  /// A tab's icon, without its name in the bar (the name is its label).
  private func tabLabel(_ title: String, icon: Icon) -> some View {
    Label(title, icon: icon).labelStyle(.iconOnly)
  }

  private func runningCount(_ store: ConversationStore) -> Int {
    let panel = store.panel
    let jobs = panel?.runningJobs.count ?? 0
    let timers = panel?.pendingTimers.count ?? 0
    var subagents = panel?.workingSubagents.count ?? 0
    if let agent = agents.agent(path: agentPath) {
      subagents = max(subagents, agents.subagents(of: agent).filter { AgentStatus($0) == .working }.count)
    }
    return jobs + timers + subagents
  }

  /// The More menu. It gets plain values and is `Equatable`, so a change
  /// elsewhere (a list update while a subagent works) does not build the
  /// menu again; an open menu that is built again loses taps.
  private var moreMenu: some View {
    let agent = agents.agent(path: agentPath)
    return MoreMenu(
      pinned: agent.map { agents.isPinned($0) }, archived: store?.state.archived == true,
      action: { action in
        switch action {
        case .rename:
          newName = title
          renaming = true
        case .pin:
          if let agent { Task { await agents.togglePin(agent) } }
        case .unread:
          if let agent {
            Task {
              await agents.setUnread(agent, true)
              onArchived()
            }
          }
        case .archive: archive()
        case .restore: restore()
        }
      }
    )
    .equatable()
  }

  static func statusText(_ status: AgentStatus) -> String {
    switch status {
    case .working: "Working"
    case .waiting: "Waits for your answer"
    case .pending: "Pending"
    case .done: "Unread"
    case .idle: "Done"
    }
  }

  private var title: String {
    if let title = store?.state.title, !title.isEmpty { return title }
    return agents.agent(path: agentPath)?.displayTitle ?? "Agent"
  }

  private var loading: some View {
    SmithLoader(text: "Loading agent…")
      .frame(maxWidth: .infinity, maxHeight: .infinity)
  }

  // MARK: - Conversation

  @ViewBuilder
  private func content(_ store: ConversationStore) -> some View {
    let state = store.state
    ZStack {
      if store.missing {
        ContentUnavailableView(
          "Agent Not Found", icon: .agent,
          description: Text("This agent is not on the server. It was deleted, or it belongs to another server."))
      } else {
        if state.loaded && engine != .current {
          engineList(store)
        } else {
          if state.loaded {
            messages(store)
              .opacity(positioned ? 1 : 0)
          }
          if !positioned {
            loading
          }
        }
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
    // A prototype list places itself (`ListEngines.swift`).
    if engine != .current {
      positioned = true
      return
    }
    Task {
      // The first scroll needs the reader (set when the scroll view appears).
      for _ in 0..<25 where reader == nil {
        try? await Task.sleep(for: .milliseconds(20))
      }
      scrollToBottom()
      // A long, heavy conversation changes its estimated height while the
      // lazy stack measures rows: a scroll can land in space past the real
      // end, with no rows (the content size is wrong too). Scroll again
      // until the last row shows.
      for attempt in 0..<30 {
        try? await Task.sleep(for: .milliseconds(50))
        if attempt >= 1 && settleAtEnd() { break }
      }
      logPlacement("placed")
      positioned = true
      logEngineOpen()
      tracker.stickToEnd = true
      // A late change of the estimate does it too: watch for a short time.
      for _ in 0..<20 {
        try? await Task.sleep(for: .milliseconds(100))
        // Until you scroll, the view keeps to the end.
        if tracker.stickToEnd && tracker.anchorID == nil && tracker.lock == nil && !tracker.holding
          && !tracker.userScrolling
        {
          _ = settleAtEnd()
        }
      }
      // The last resort, not the fix: the view must not stay below the
      // end of the rows.
      if tracker.endShows && tracker.overshoot > 1 && !tracker.userScrolling && tracker.anchorID == nil
        && tracker.lock == nil && !tracker.holding
      {
        logPlacement("safety-net")
        jumpToRealEnd()
      }
      logPlacement("settled")
      await debugChecks("check")
      #if DEBUG
        if debugExtra > 0 {
          debugExtra = 0
          await debugChecks("shrink")
        }
        // `-debugKick YES`: put the view 1500 pt below the end (as a scroll
        // by ID to the lazy stack's estimate did).
        if UserDefaults.standard.bool(forKey: "debugKick"), let view = scrollHandle.scrollView {
          view.contentOffset.y = view.contentSize.height + view.adjustedContentInset.bottom - view.bounds.height + 1500
          await debugChecks("kick")
        }
        let grow = CGFloat(UserDefaults.standard.double(forKey: "debugBarGrow"))
        if grow > 0 {
          debugBar = grow
          await debugChecks("grow")
        }
      #endif
    }
  }

  /// Checks of the placement (`-logPlacement YES`): is there a row on
  /// screen 0.3, 1, 2, and 4 s after an open or a return to the app?
  private func debugChecks(_ tag: String) async {
    #if DEBUG
      guard UserDefaults.standard.bool(forKey: "logPlacement") else { return }
      var waited = 0.0
      for delay in [0.3, 1.0, 2.0, 4.0] {
        try? await Task.sleep(for: .seconds(delay - waited))
        waited = delay
        if tracker.userScrolling { break }
        logPlacement(String(format: "\(tag)+%.1f", delay))
      }
    #endif
  }

  /// Checks of the place at open: `-logPlacement YES` writes the geometry
  /// to `Documents/placement.log` in the app's container.
  private func logPlacement(_ tag: String) {
    #if DEBUG
      guard UserDefaults.standard.bool(forKey: "logPlacement") else { return }
      let last = tracker.lastRowID.flatMap { tracker.rows[$0] }
      let state = store?.state
      // Only while the conversation shows (in a window, on its tab).
      if tag.contains("+"), !positioned || scrollHandle.scrollView?.window == nil || tab != .conversation { return }
      let blank = !tracker.rows.isEmpty && store?.state.shown.isEmpty == false && !tracker.anyRowInView()
      // Kept to the end, but the last row is not on screen.
      let notEnd = !blank && tag.contains("+") && tracker.stickToEnd && tracker.anchorID == nil && !lastRowInView()
      let line = (blank ? "BLANK " : notEnd ? "NOTEND " : "") + scrollHandle.debugGeometry + " " + String(
        format:
          "%@ %@ %@ offset=%.0f content=%.0f topInset=%.0f bottomInset=%.0f visible=%.0f reserve=%.0f endTop=%.0f lastRow=%@ inStack=%@ gap=%@ head=%d items=%d streaming=%@ overshoot=%.0f atBottom=%@ endShows=%@\n",
        ISO8601DateFormatter().string(from: .now), agentPath, tag, tracker.offset, tracker.height, tracker.topInset,
        tracker.bottomInset, tracker.visible, tracker.reserve, tracker.endTop,
        last.map { String(format: "%.0f-%.0f", $0.minY, $0.maxY) } ?? "nil",
        tracker.lastRowID.map { tracker.inStack.contains($0) ? "yes" : "no" } ?? "-",
        state?.hasGap == true ? "yes" : "no", state?.head.count ?? 0, state?.items.count ?? 0,
        state?.streaming == true ? "yes" : "no", tracker.overshoot, atBottom ? "yes" : "no",
        tracker.endShows ? "yes" : "no")
      let url = URL.documentsDirectory.appending(path: "placement.log")
      if let handle = try? FileHandle(forWritingTo: url) {
        handle.seekToEndOfFile()
        handle.write(Data(line.utf8))
        try? handle.close()
      } else {
        try? Data(line.utf8).write(to: url)
      }
    #endif
  }

  /// The last row is in the lazy stack and in the visible area.
  private func lastRowInView() -> Bool {
    guard let last = tracker.lastRowID else { return true }
    guard let frame = tracker.frame(last) else { return false }
    let top = tracker.offset - ScrollTracker.padding
    return frame.maxY > top && frame.minY < top + tracker.visible
  }

  /// Load the page before the first item. When it goes in, the content
  /// grows above the rows on screen; the view moves down by the same height,
  /// so the rows on screen do not move.
  /// The load runs on its own task: it goes on when the spinner scrolls
  /// out of view.
  private func loadOlder(_ store: ConversationStore) {
    // Not while a held row goes back to its place: the rows on screen are
    // the new page's for a moment, and a second hold would keep those.
    guard positioned, !store.loadingOlder, store.state.olderToLoad > 0, !tracker.holding else { return }
    Task { [tracker] in
      await store.loadOlder {
        // Just before the page goes in: hold the top row on screen where it is.
        tracker.lockTopRow()
        tracker.holding = tracker.lock != nil
      }
      guard let lock = tracker.lock else { return }
      defer {
        tracker.holding = false
        tracker.lock = nil
        // A short page can leave the spinner in view: load the next one.
        if tracker.edgeShows && store.state.head.isEmpty { loadOlder(store) }
        if tracker.gapShows { loadGap(store) }
      }
      // First bring the held row into the lazy stack: scroll to it by ID,
      // or, when that does not bring it, by the growth of the content. Then
      // scroll by pixels to its old place, again while the stack measures
      // the new rows around it.
      reader?.scrollTo(lock.id, anchor: .top)
      var missing = 0
      // For 3 s, or until you scroll.
      for _ in 0..<60 {
        try? await Task.sleep(for: .seconds(0.05))
        // Your own scroll ends the hold.
        guard tracker.lock != nil else { return }
        guard let frame = tracker.frame(lock.id) else {
          missing += 1
          // The ID scroll first; then also by the growth of the content.
          if missing % 4 == 0 { reader?.scrollTo(lock.id, anchor: .top) }
          if missing % 4 == 2 && missing > 8 { position.scrollTo(y: lock.offset + tracker.height - lock.height) }
          continue
        }
        let y = frame.minY + ScrollTracker.padding - lock.top
        if abs(y - tracker.offset) > 0.5 {
          position.scrollTo(y: y)
        }
      }
    }
  }

  /// The gap between the head and the tail came into view: fill it from
  /// the side it came from. From above (you scroll down from the head), a
  /// forward page goes in below the rows on screen, which do not move. From
  /// below (you scroll up from the tail), an older page goes in above them,
  /// held in place as at the top.
  private func loadGap(_ store: ConversationStore) {
    guard positioned, store.state.hasGap, !tracker.holding, !store.loadingForward, !store.loadingOlder
    else { return }
    let top = tracker.gapTop + ScrollTracker.padding - tracker.offset
    if top > tracker.visible / 2 {
      Task {
        await store.loadForward()
        try? await Task.sleep(for: .milliseconds(100))
        if tracker.gapShows { loadGap(store) }
      }
    } else {
      loadOlder(store)
    }
  }

  /// The view keeps to the end as the keyboard comes up: it is placed and
  /// kept to the end, you do not scroll, and no message of yours is held at
  /// the top (just after Send, it moves there next).
  private func keepsEndAsKeyboardMoves() -> Bool {
    positioned && tracker.stickToEnd && !tracker.userScrolling && tracker.anchorID == nil && !tracker.anchoring
      && tracker.lock == nil
  }

  /// Put the row at the top of the view (under the bar), with room below
  /// it, in one motion (as Messages: one spring that starts in the frame
  /// of Send, with the keyboard's going; the row shows at once as an
  /// optimistic message, so nothing waits for the network).
  ///
  /// In the same update: the room below grows, more than enough, so that
  /// the keyboard's going does not pull the content down; the scroll
  /// position becomes a point (from the bottom edge, which would follow the
  /// room down); and the spring starts to the row's place. The new row
  /// takes the place of the room, so its top is the room's top now. After
  /// the next layout pass, the row's real frame corrects the target when it
  /// differs. When all rests, the room shrinks to what the row needs, below
  /// the view (nothing moves).
  /// The same counters as the prototype lists (`EngineLog`): at open.
  private func logEngineOpen() {
    guard EngineLog.enabled else { return }
    let start = Date.now
    Task { @MainActor in
      for time in EngineLog.checkTimes {
        let wait = time - Date.now.timeIntervalSince(start)
        if wait > 0 { try? await Task.sleep(for: .seconds(wait)) }
        EngineLog.write(
          .current,
          String(
            format: "open t=%.1f blank=%@ lastVisible=%@ offset=%.1f height=%.0f", time,
            tracker.anyRowInView() ? "no" : "yes", lastRowInView() ? "yes" : "no", tracker.offset, tracker.height))
      }
    }
  }

  /// The same counters as the prototype lists: after Send.
  private func logEngineSend(_ id: String) {
    guard EngineLog.enabled else { return }
    let start = Date.now
    Task { @MainActor in
      for time in EngineLog.checkTimes {
        let wait = time - Date.now.timeIntervalSince(start)
        if wait > 0 { try? await Task.sleep(for: .seconds(wait)) }
        let top = tracker.offset - ScrollTracker.padding
        let frame = tracker.frame(id)
        let shows = frame.map { $0.maxY > top && $0.minY < top + tracker.visible } ?? false
        let error = frame.map { place($0) - tracker.offset }
        EngineLog.write(
          .current,
          String(
            format: "send t=%.1f blank=%@ messageVisible=%@ error=%@", time, tracker.anyRowInView() ? "no" : "yes",
            shows ? "yes" : "no", error.map { String(format: "%.1f", $0) } ?? "nil"))
      }
    }
  }

  private func anchor(_ id: String, retry: Bool = false) {
    // Far from the end (you scrolled up), the end marker is not in the lazy
    // stack, and the lazy stack's estimates put a far target in the wrong
    // place: first to the end at once (as Scroll to Bottom), then the
    // spring from there.
    if tracker.rows[id] == nil && !tracker.endShows && !retry {
      position.scrollTo(edge: .bottom)
      Task { @MainActor in
        for _ in 0..<30 where !tracker.endShows {
          try? await Task.sleep(for: .milliseconds(16))
        }
        anchor(id, retry: true)
      }
      return
    }
    logEngineSend(id)
    tracker.stickToEnd = false
    tracker.followAfterPin = autoScroll
    tracker.anchorID = id
    tracker.anchoring = true
    // The new row takes the place of the room, so its top is the room's
    // top now (`endTop`). When the end marker is still not in the lazy
    // stack, the top comes from the content's height (an estimate), and the
    // row's real frame corrects it when the scroll brings the row in.
    let endTop =
      tracker.endShows ? tracker.endTop : tracker.height - tracker.reserve - 18 - 1 - ScrollTracker.padding
    let top = tracker.rows[id]?.minY ?? endTop
    let far = tracker.rows[id] == nil && !tracker.endShows
    let room = max(reserve, tracker.visible + tracker.bottomInset + tracker.topInset + 400)
    tracker.reserve = room
    reserve = room
    let motion: Animation? = reduceMotion ? nil : .spring(duration: 0.38, bounce: 0)
    var target = top + ScrollTracker.padding - ScrollTracker.anchorGap
    // The scroll position keeps to the bottom edge after Scroll to Bottom
    // and at open: with it, the room would pull the view down to the new
    // bottom. The point of the target ends that.
    withAnimation(motion) { position.scrollTo(y: target) }
    Task { @MainActor in
      // The row's real place, from the next layout pass (far from the
      // end, when the scroll brings the row in).
      for _ in 0..<(far ? 60 : 10) {
        try? await Task.sleep(for: .milliseconds(far ? 16 : 8))
        guard tracker.anchoring, tracker.anchorID == id else { return }
        guard let frame = tracker.rows[id] else { continue }
        let exact = frame.minY + ScrollTracker.padding - ScrollTracker.anchorGap
        if abs(target - exact) > 0.5 {
          target = exact
          withAnimation(motion) { position.scrollTo(y: exact) }
        }
        break
      }
      // The room shrinks when the spring is done, the scroll rests, and
      // the keyboard is gone (the place and the visible height hold for
      // 150 ms); at most after about 2 s.
      if !reduceMotion { try? await Task.sleep(for: .milliseconds(300)) }
      var steady = 0
      var lastOffset = tracker.offset
      var lastVisible = tracker.visible
      for _ in 0..<40 {
        try? await Task.sleep(for: .milliseconds(50))
        guard tracker.anchoring, tracker.anchorID == id else { return }
        let still = abs(tracker.offset - lastOffset) < 0.5 && abs(tracker.visible - lastVisible) < 0.5
        steady = still ? steady + 1 : 0
        lastOffset = tracker.offset
        lastVisible = tracker.visible
        if steady >= 3 { break }
      }
      tracker.anchoring = false
      updateReserve()
    }
  }

  /// Auto-Scroll to Latest: while you are at the end, keep the end in
  /// view as the reply streams and new messages come. A message you sent
  /// stays at the top until the reply fills the room below it (as on the
  /// web); then the view follows. A scroll of yours away from the end stops
  /// it (`stickToEnd`); back at the end, or Scroll to Bottom, it follows
  /// again. Off: the view stays where it is.
  private func follow() {
    guard autoScroll, positioned, tab == .conversation, !tracker.userScrolling, !tracker.anchoring,
      tracker.lock == nil, !tracker.holding, !loadingFirst, store?.state.hasGap != true
    else { return }
    if tracker.anchorID != nil {
      guard tracker.followAfterPin || tracker.stickToEnd, reserve <= 1, tracker.overshoot < -4 else { return }
      tracker.anchorID = nil
      tracker.followAfterPin = false
      tracker.stickToEnd = true
    }
    // The end is below the view (the reply grew); up to it.
    guard tracker.stickToEnd, tracker.endShows, tracker.overshoot < -1 else { return }
    let target = tracker.offset - tracker.overshoot - tracker.topInset
    // A short glide per new line; at once with Reduce Motion.
    scrollHandle.follow(to: target, animated: !reduceMotion)
  }

  private func updateReserve() {
    // While the message moves to the top, the room only grows (see
    // `anchor`).
    let value = tracker.anchoring ? max(reserve, tracker.neededReserve()) : tracker.neededReserve()
    guard abs(value - reserve) > 1 else { return }
    tracker.reserve = value
    reserve = value
  }

  /// Scroll to the last row (the room below goes away).
  private func scrollToEnd() {
    #if DEBUG
      startJumpLog("latest")
    #endif
    tracker.jumpToken = nil
    tracker.jumpTarget = nil
    tracker.stickToEnd = true
    tracker.lock = nil
    tracker.anchoring = false
    tracker.anchorID = nil
    tracker.reserve = 0
    reserve = 0
    // A tap during a fling: stop it first, as Messages does; else the
    // scroll is lost.
    scrollHandle.stopMoving()
    // From the head across a gap: at once (the rows between are not
    // loaded); else smoothly.
    if store?.state.hasGap == true {
      // By the UIKit scroll view: a `scrollTo` by ID right after a UIKit
      // jump was lost. The lazy stack measures the rows at the end as they
      // come: go again until the last row shows.
      scrollHandle.jump(to: .greatestFiniteMagnitude, animated: false)
      Task { @MainActor in
        for _ in 0..<10 {
          try? await Task.sleep(for: .milliseconds(50))
          if tracker.userScrolling { return }
          if lastRowInView() && atBottom { return }
          scrollHandle.jump(to: .greatestFiniteMagnitude, animated: false)
        }
      }
    } else if tracker.endShows {
      // Near the end: one glide over measured rows.
      withAnimation(reduceMotion ? nil : Self.glide) { scrollToBottom() }
      // The content size can be too tall (see `placeAtEnd`): then the
      // scroll ends below the rows. Go to the end marker.
      Task { @MainActor in
        try? await Task.sleep(for: .milliseconds(450))
        for _ in 0..<10 {
          if tracker.userScrolling || settleAtEnd() { break }
          try? await Task.sleep(for: .milliseconds(50))
        }
      }
    } else {
      // Far from the end: as a far jump (see `jump(to:)`). Under a picture
      // of the view, to the end at once, where the lazy stack measures the
      // last rows; then one screen above it, and the glide the last
      // screen. An animated scroll over the unmeasured rows on the way
      // stuttered and turned back (the estimates changed on the way).
      let token = UUID()
      tracker.jumpToken = token
      let cover = reduceMotion ? nil : scrollHandle.cover()
      Task { @MainActor in
        defer { ScrollViewHandle.fadeAway(cover) }
        // The last row into the lazy stack by its ID (as a far jump
        // does), and the end's place from its real frame: the content's
        // height is an estimate that changes on the way, so the bottom of
        // the content is not the end.
        guard let last = tracker.lastRowID else { return endJump(token) }
        // To its place from before when it was measured (an ID scroll often
        // landed on the estimate, past the rows); else by its ID.
        if tracker.frame(last) == nil {
          if let frame = tracker.rows[last] {
            position.scrollTo(y: max(0, frame.maxY + 18 + 1 + ScrollTracker.padding - tracker.visible))
          } else {
            reader?.scrollTo(last, anchor: .top)
          }
        }
        for _ in 0..<20 where tracker.frame(last) == nil {
          try? await Task.sleep(for: .milliseconds(16))
          guard tracker.jumpToken == token, !tracker.userScrolling else { return }
        }
        // The ID scroll can land on the estimate, in space past the rows:
        // then back to the rows as the open placement does.
        for _ in 0..<30 where tracker.frame(last) == nil {
          _ = settleAtEnd()
          try? await Task.sleep(for: .milliseconds(50))
          guard tracker.jumpToken == token, !tracker.userScrolling else { return }
        }
        @MainActor func endPlace() -> CGFloat? {
          // The stack's spacing, the room, the spacing, the 1 pt marker, and
          // the bottom padding (as `overshoot` counts them).
          tracker.frame(last).map {
            max(0, $0.maxY + 18 + tracker.reserve + 18 + 1 + ScrollTracker.padding - tracker.visible)
          }
        }
        guard let end = endPlace() else { return endJump(token) }
        if !reduceMotion {
          // One screen above the end, and the glide the last screen.
          position.scrollTo(y: max(0, end - max(tracker.visible, 200)))
          try? await Task.sleep(for: .milliseconds(34))
          guard tracker.jumpToken == token, !tracker.userScrolling else { return }
          ScrollViewHandle.fadeAway(cover)
        }
        withAnimation(reduceMotion ? nil : Self.glide) { position.scrollTo(y: endPlace() ?? end) }
        // After the spring's tail.
        try? await Task.sleep(for: .milliseconds(reduceMotion ? 100 : 650))
        for _ in 0..<10 {
          if tracker.jumpToken != token || tracker.userScrolling || settleAtEnd() { break }
          try? await Task.sleep(for: .milliseconds(50))
        }
        endJump(token)
      }
    }
  }

  /// To the end of the content (below the room for an anchored message).
  /// By the ID of a view at the end: `ScrollPosition.scrollTo(edge:)` did
  /// nothing after the first time, as the position keeps the same edge
  /// value without scroll targets.
  private func scrollToBottom() {
    if let reader {
      reader.scrollTo(Self.endID, anchor: .bottom)
    } else {
      position.scrollTo(edge: .bottom)
    }
  }

  static let endID = "conversation-end"

  /// One step toward the end; true when the view is there.
  ///
  /// `scrollTo(endID)` goes to the end of UIKit's content size. A lazy
  /// stack placed at once at its end can report a content size far taller
  /// than its rows (900 pt in a 320-item history of short turns, 5000 pt
  /// with code blocks): the view sat in empty room below the end, with no
  /// rows, until you scrolled up. So only the end marker's frame, while the
  /// marker is in the lazy stack, says where the end is: then a UIKit jump
  /// puts its bottom at the bottom of the view (after that, the content
  /// size is right again). Without it, the rows on screen decide: none
  /// (empty room past the rows) goes up a screen; rows but no marker go
  /// down half a screen, until the marker comes in.
  private func settleAtEnd() -> Bool {
    if tracker.endShows {
      // At the end; or the rows are shorter than the view, and it is at
      // the bottom of the content.
      let atContentEnd = tracker.overshoot < -2 && tracker.offset + tracker.visible >= tracker.height - 1
      if (abs(tracker.overshoot) <= 2 || atContentEnd) && lastRowInView() { return true }
      jumpToRealEnd()
    } else {
      let step = tracker.anyRowInView() ? tracker.visible / 2 : -tracker.visible
      scrollHandle.jump(to: tracker.offset - tracker.topInset + step, animated: false)
    }
    return false
  }

  /// A page is pushed over the tabs (a file, a diff, a job's output, the
  /// browser): the conversation's rows leave the stack (`onDisappear`),
  /// which is not a blank view. Back shows them where they were.
  private var covered: Bool {
    files?.path.isEmpty == false || changesRoute != nil || pushedJob != nil || pushedAgent != nil
      || store?.browserRequest != nil || pushedRun != nil
  }

  /// The view shows no row, or it is below the end of the rows, and
  /// nothing of yours or of the app moves it: a row measured smaller, the
  /// bar or the keyboard changed, or a scroll by ID landed on the lazy
  /// stack's estimate. Never right; `guardTheRows` puts it back.
  private func offTheRows() -> Bool {
    guard positioned, tab == .conversation, !covered, !tracker.userScrolling, tracker.anchorID == nil, !tracker.anchoring,
      tracker.lock == nil, !tracker.holding, !loadingFirst, !tracker.rows.isEmpty
    else { return false }
    if !tracker.anyRowInView() { return true }
    // Below the end, when the rows are taller than the view (a short
    // conversation leaves room below its rows, which is right). More than
    // 40 pt: at the end, the marker's measure differs by up to 13 pt from
    // UIKit's (with the keyboard up).
    let rowsHeight = tracker.endTop + 31
    return tracker.endShows && tracker.overshoot > 40 && rowsHeight > tracker.visible
  }

  /// Back to the end of the rows, when the view stays off them for half a
  /// second (a scroll in its animation passes through).
  private func guardTheRows() {
    tracker.guardTask = Task { @MainActor in
      defer { tracker.guardTask = nil }
      for _ in 0..<2 {
        try? await Task.sleep(for: .milliseconds(250))
        guard !Task.isCancelled, offTheRows() else { return }
      }
      logPlacement(tracker.anyRowInView() ? "guard-past-end" : "guard-no-rows")
      // A view that you scrolled away from the end only gets rows back;
      // one kept to the end goes to the end.
      let toEnd = tracker.stickToEnd || tracker.anyRowInView()
      for _ in 0..<12 {
        if tracker.userScrolling || settleAtEnd() { break }
        if !toEnd && tracker.anyRowInView() { break }
        try? await Task.sleep(for: .milliseconds(50))
      }
      logPlacement("guarded")
    }
  }

  /// To the end of the rows, from the end marker's frame (not UIKit's
  /// content size, which a lazy stack can estimate too tall).
  private func jumpToRealEnd() {
    let target = tracker.offset - tracker.overshoot
    guard abs(target - tracker.offset) > 1 else { return }
    scrollHandle.jump(to: max(0, target) - tracker.topInset, animated: false)
  }

  private func setUpLightbox(_ store: ConversationStore) {
    lightbox.namespace = imageSpace
    lightbox.resolve = { [client = store.client] in client.resource($0) }
    lightbox.collect = { [weak store] in
      guard let store else { return [] }
      return Self.images(store.state.shown) { store.client.resource($0) }
    }
    #if DEBUG
      // Checks of the viewer: `-openImage 2` opens the second image.
      let number = UserDefaults.standard.integer(forKey: "openImage")
      if number > 0 {
        Task {
          try? await Task.sleep(for: .seconds(4))
          let images = lightbox.collect()
          if images.indices.contains(number - 1) { lightbox.open(images[number - 1]) }
        }
      }
    #endif
  }

  /// The images of the conversation in order, for the viewer's swipes:
  /// the images of your messages, of tools, and of markdown.
  static func images(_ items: [ConversationItem], resolve: (String) -> URL?) -> [URL] {
    var result: [URL] = []
    var seen = Set<URL>()
    func add(_ path: String) {
      if let url = resolve(path), seen.insert(url).inserted { result.append(url) }
    }
    for item in items {
      switch item {
      case .user(let user):
        user.images?.forEach { add($0.url) }
      case .assistant(let assistant):
        for block in assistant.blocks {
          switch block {
          case .tool(let tool): tool.images?.forEach { add($0.url) }
          case .text(let text) where text.text.contains("!["):
            for case .image(_, let url) in MarkdownBlock.parse(text.text) { add(url) }
          default: break
          }
        }
      case .other: break
      }
    }
    return result
  }

  /// The size of the round jump buttons (their targets are 44 pt).
  static let downButtonSize: CGFloat = 38

  private func showsFirst(_ store: ConversationStore) -> Bool {
    !store.state.atStart || !jump.atTop || loadingFirst
  }

  /// Whether a jump button has something to do (else the row goes away).
  private func jumpRowShows(_ store: ConversationStore) -> Bool {
    showsFirst(store) || jump.previous != nil || jump.next != nil || !atBottom
  }

  /// The jump buttons, as on the web (`ConversationJumpButtons`): one row
  /// above the composer (and the queue), in the bottom bar, so the
  /// conversation's inset makes room for it. Up at the leading edge (first,
  /// previous), down at the trailing edge (next, latest). A button with
  /// nothing to do hides but keeps its place, so a button does not move
  /// under your finger when another one comes.
  private func jumpButtons(_ store: ConversationStore) -> some View {
    let streaming = store.state.streaming
    return HStack(spacing: 8) {
      jumpButton(
        .jumpFirst, label: loadingFirst ? "Jump to first message, loading" : "Jump to first message",
        shown: showsFirst(store), spinning: loadingFirst
      ) { jumpToFirst(store) }
      jumpButton(.jumpPrevious, label: "Jump to your previous message", shown: jump.previous != nil) {
        if let id = nextStop(previous: true) { jump(to: id) }
      }
      Spacer(minLength: 0)
      jumpButton(.jumpNext, label: "Jump to your next message", shown: jump.next != nil) {
        if let id = nextStop(previous: false) { jump(to: id) }
      }
      jumpButton(
        .jumpEnd,
        label: streaming && !atBottom ? "Jump to latest message, response is streaming" : "Jump to latest message",
        shown: !atBottom, spinning: streaming && !atBottom
      ) { scrollToEnd() }
    }
    .animation(.easeInOut(duration: 0.2), value: jump)
    .animation(.easeInOut(duration: 0.2), value: atBottom)
  }

  private func jumpButton(
    _ symbol: Icon, label: String, shown: Bool, spinning: Bool = false, action: @escaping () -> Void
  ) -> some View {
    Button {
      MotionProbe.mark(label)
      action()
    } label: {
      Image(icon: symbol)
        .font(.subheadline.weight(.medium))
        .foregroundStyle(.primary)
        .frame(width: Self.downButtonSize, height: Self.downButtonSize)
        .glassEffect(.regular.interactive(), in: .circle)
        .overlay {
          if spinning { SpinnerRing().padding(-1) }
        }
        .shadow(color: .black.opacity(0.12), radius: 6, y: 2)
        .frame(width: 44, height: 44)
        .contentShape(.circle)
    }
    .buttonStyle(.plain)
    .scaleEffect(shown ? 1 : 0.6)
    .opacity(shown ? 1 : 0)
    .allowsHitTesting(shown)
    .accessibilityHidden(!shown)
    .accessibilityLabel(label)
    .modifier(AutoJumpTarget(label: label) { if shown { action() } })
  }

  #if DEBUG
    /// `-logJumps YES`: each scroll change for 4 s after a jump, with the
    /// distance of the row from its line (`Documents/jumps.log`).
    private func logJump() {
      guard let log = tracker.jumpLog, Date.now < log.until else { return }
      let frame = tracker.frame(log.id)
      // For Jump to Latest: how far the end is from the bottom of the view.
      let error =
        log.id == "latest"
        ? (tracker.endShows ? -tracker.overshoot : nil)
        : frame.map { $0.minY + ScrollTracker.padding - ScrollTracker.anchorGap - tracker.offset }
      let line = String(
        format: "%.3f %@ offset=%.1f error=%@ height=%.0f\n", Date.now.timeIntervalSince1970, log.id, tracker.offset,
        error.map { String(format: "%.1f", $0) } ?? "nil", tracker.height)
      let url = URL.documentsDirectory.appending(path: "jumps.log")
      if let handle = try? FileHandle(forWritingTo: url) {
        handle.seekToEndOfFile()
        handle.write(Data(line.utf8))
        try? handle.close()
      } else {
        try? Data(line.utf8).write(to: url)
      }
    }

    private func startJumpLog(_ id: String) {
      guard UserDefaults.standard.bool(forKey: "logJumps") else { return }
      tracker.jumpLog = (id, Date.now.addingTimeInterval(4))
      let url = URL.documentsDirectory.appending(path: "jumps.log")
      let line = String(format: "%.3f START %@ offset=%.1f\n", Date.now.timeIntervalSince1970, id, tracker.offset)
      if let handle = try? FileHandle(forWritingTo: url) {
        handle.seekToEndOfFile()
        handle.write(Data(line.utf8))
        try? handle.close()
      } else {
        try? Data(line.utf8).write(to: url)
      }
    }
  #endif

  /// The motion of the app's own scrolls: a sent message to the top, and
  /// the jumps.
  static let glide = Animation.spring(duration: 0.38, bounce: 0)

  /// The place (the scroll position's point) that puts a row's top on the
  /// anchor line, below the soft edge.
  private func place(_ frame: CGRect) -> CGFloat {
    frame.minY + ScrollTracker.padding - ScrollTracker.anchorGap
  }

  /// To a message of yours, at the place of a sent message (below the
  /// soft edge), in two steps, as Telegram does it:
  ///
  /// - Near (the row is in the lazy stack, within about a screen): one
  ///   spring to its place, over rows that are measured.
  /// - Far: under a picture of the view (`ScrollViewHandle.cover`), the row
  ///   comes into the lazy stack (by its ID when it was never measured),
  ///   and the view goes one screen short of it, on the side you come
  ///   from. The rows there build and measure; the picture fades away
  ///   (0.12 s), and the same spring goes the last screen.
  ///
  /// So the moving part always runs over measured rows, alike for every
  /// jump; the estimates of the rows on the way do not matter. With Reduce
  /// Motion, straight to the place. A new jump starts from where the view
  /// is; your drag ends it.
  private func jump(to id: String) {
    #if DEBUG
      startJumpLog(id)
    #endif
    tracker.stickToEnd = false
    tracker.lock = nil
    tracker.anchoring = false
    tracker.anchorID = nil
    // A tap during a fling: stop it first, as Messages does.
    scrollHandle.stopMoving()
    let token = UUID()
    tracker.jumpToken = token
    tracker.jumpTarget = id
    let screen = max(tracker.visible, 200)
    if let frame = tracker.frame(id), abs(place(frame) - tracker.offset) <= screen * 1.2 {
      land(id, token: token)
      return
    }
    // Up or down: by the row's place in the list.
    let shown = tracker.inStack.compactMap { tracker.rowOrder[$0] }
    let up = (tracker.rowOrder[id] ?? 0) < (shown.min() ?? 0)
    let cover = reduceMotion ? nil : scrollHandle.cover()
    Task { @MainActor in
      defer { ScrollViewHandle.fadeAway(cover) }
      // The row into the lazy stack.
      if tracker.frame(id) == nil {
        if let frame = tracker.rows[id] {
          position.scrollTo(y: place(frame))
        } else {
          reader?.scrollTo(id, anchor: .top)
        }
        for _ in 0..<20 where tracker.frame(id) == nil {
          try? await Task.sleep(for: .milliseconds(16))
          guard tracker.jumpToken == token else { return }
        }
      }
      guard tracker.jumpToken == token, let frame = tracker.frame(id) else {
        endJump(token)
        return
      }
      if !reduceMotion {
        // One screen short, on the side you come from; the rows there
        // build and measure in the next frames.
        position.scrollTo(y: max(0, up ? place(frame) + screen : place(frame) - screen))
        try? await Task.sleep(for: .milliseconds(34))
        guard tracker.jumpToken == token else { return }
      }
      land(id, token: token)
    }
  }

  /// The last part of a jump: one spring to the row's place (at once with
  /// Reduce Motion). A row whose height changes after it lands (an image
  /// that loads) gets one short glide back when it moved a little; never a
  /// snap.
  private func land(_ id: String, token: UUID) {
    guard let frame = tracker.frame(id) else { return endJump(token) }
    withAnimation(reduceMotion ? nil : Self.glide) { position.scrollTo(y: place(frame)) }
    Task { @MainActor in
      try? await Task.sleep(for: .milliseconds(reduceMotion ? 60 : 450))
      guard tracker.jumpToken == token, !tracker.userScrolling else { return }
      if let frame = tracker.frame(id) {
        let delta = place(frame) - tracker.offset
        if abs(delta) > 1 && abs(delta) < 80 {
          withAnimation(reduceMotion ? nil : .smooth(duration: 0.2)) { position.scrollTo(y: place(frame)) }
          try? await Task.sleep(for: .milliseconds(250))
        }
      }
      endJump(token)
    }
  }

  /// A jump is over: the buttons show the stops from the new place.
  private func endJump(_ token: UUID) {
    guard tracker.jumpToken == token else { return }
    tracker.jumpToken = nil
    tracker.jumpTarget = nil
    let next = tracker.jumpState(atBottom: atBottom)
    if next != jump { jump = next }
  }

  /// The stop before (`previous`) or after a jump's target: a tap during a
  /// jump goes on from where that jump goes, not from where the view is.
  private func nextStop(previous: Bool) -> String? {
    guard let target = tracker.jumpTarget, let index = tracker.jumpRowIDs.firstIndex(of: target) else {
      return previous ? jump.previous : jump.next
    }
    let next = previous ? index - 1 : index + 1
    return tracker.jumpRowIDs.indices.contains(next) ? tracker.jumpRowIDs[next] : nil
  }

  /// To the first message, as on the web (`jumpToFirstMessage`): when it
  /// is loaded, to the top as a far jump does it (the top's place is 0,
  /// whatever the rows on the way measure); else load the first page (the
  /// head, with a spinner ring; more taps do nothing meanwhile), then the
  /// same. When the load fails, to the top of what is loaded.
  private func jumpToFirst(_ store: ConversationStore) {
    guard !loadingFirst else { return }
    #if DEBUG
      startJumpLog("first")
    #endif
    tracker.stickToEnd = false
    tracker.lock = nil
    tracker.anchoring = false
    tracker.anchorID = nil
    scrollHandle.stopMoving()
    let token = UUID()
    tracker.jumpToken = token
    if store.state.atStart {
      glideToTop(token)
      return
    }
    loadingFirst = true
    Task { @MainActor in
      _ = await store.loadFirst()
      loadingFirst = false
      guard tracker.jumpToken == token, !tracker.userScrolling else { return }
      glideToTop(token)
    }
  }

  private func glideToTop(_ token: UUID) {
    let screen = max(tracker.visible, 200)
    let cover = tracker.offset > screen * 1.2 && !reduceMotion ? scrollHandle.cover() : nil
    Task { @MainActor in
      if cover != nil {
        position.scrollTo(y: screen)
        try? await Task.sleep(for: .milliseconds(34))
        ScrollViewHandle.fadeAway(cover)
        guard tracker.jumpToken == token else { return }
      }
      withAnimation(reduceMotion ? nil : Self.glide) { position.scrollTo(y: 0) }
      try? await Task.sleep(for: .milliseconds(450))
      endJump(token)
    }
  }

  private func rowView(_ row: Row, state: ConversationState) -> some View {
    ConversationRowView(
      row: row, hideThinking: state.hideThinkingBlock, models: state.availableModels, streaming: state.streaming)
      .id(row.id)
      .onGeometryChange(for: CGRect.self) { proxy in
        proxy.frame(in: .named(ScrollTracker.space))
      } action: { frame in
        tracker.rows[row.id] = frame
        if row.id == tracker.anchorID { updateReserve() }
      }
      // The frame stays when a row leaves the stack: a row that comes
      // back at the same place does not report it again.
      .onAppear { tracker.inStack.insert(row.id) }
      .onDisappear { tracker.inStack.remove(row.id) }
  }

  /// A prototype list (`-listEngine`).
  @ViewBuilder
  private func engineList(_ store: ConversationStore) -> some View {
    let state = store.state
    let headRows = Self.rows(state.head)
    let rows = headRows + Self.rows(state.tail, base: state.firstLoadedIndex)
    switch engine {
    case .inverted:
      InvertedConversationList(store: store, rows: rows, autoScroll: autoScroll) { ComposerView() }
    case .collection:
      CollectionConversationList(
        store: store, rows: rows, headRowCount: headRows.count, autoScroll: autoScroll, controller: chat
      ) {
        ComposerView()
      }
    case .window:
      WindowConversationList(store: store, rows: rows, autoScroll: autoScroll) { ComposerView() }
    case .current:
      EmptyView()
    }
  }

  private func messages(_ store: ConversationStore) -> some View {
    let state = store.state
    #if DEBUG
      let _ = Perf.count("body")
    #endif
    let headRows = Self.rows(state.head)
    let tailRows = Self.rows(state.tail, base: state.firstLoadedIndex)
    let rows = headRows + tailRows
    // The order of the rows and your messages, for the jump buttons.
    let _ = tracker.setRows(rows)
    return ScrollViewReader { proxy in
      ScrollView {
        LazyVStack(alignment: .leading, spacing: 18) {
          HistoryEdge(atStart: state.atStart, hasItems: !rows.isEmpty)
            .onAppear {
              tracker.edgeShows = true
              // The live state, not the copy of this render: after Jump to
              // First, the head is there before this row shows.
              if store.state.head.isEmpty { loadOlder(store) }
            }
            .onDisappear { tracker.edgeShows = false }
            // A short page can leave the spinner in view: load the next one.
            .onChange(of: state.firstLoadedIndex) {
              if tracker.edgeShows && store.state.head.isEmpty { loadOlder(store) }
            }
          ForEach(headRows, id: \.id) { row in rowView(row, state: state) }
          if state.hasGap {
            HistoryGap()
              .onGeometryChange(for: CGFloat.self) { proxy in
                proxy.frame(in: .named(ScrollTracker.space)).minY
              } action: { top in
                tracker.gapTop = top
              }
              .onAppear {
                tracker.gapShows = true
                loadGap(store)
              }
              .onDisappear { tracker.gapShows = false }
          }
          ForEach(tailRows, id: \.id) { row in rowView(row, state: state) }
          if state.streaming {
            WorkingIndicator(
              message: state.compacting ? "Compacting…" : state.workingMessage,
              startedAt: state.compacting ? state.compactionStartedAt : nil)
          }
          #if DEBUG
            if debugExtra > 0 {
              Color.red.opacity(0.15).frame(height: debugExtra)
            }
          #endif
          // The room below the end (see `reserve`).
          Color.clear
            .frame(height: reserve)
            .onGeometryChange(for: CGFloat.self) { proxy in
              proxy.frame(in: .named(ScrollTracker.space)).minY
            } action: { top in
              tracker.endTop = top
              updateReserve()
              follow()
            }
          Color.clear.frame(height: 1).id(Self.endID)
            // Its frame (and `endTop`) is current only while it is in the
            // lazy stack.
            .onAppear { tracker.endShows = true }
            .onDisappear { tracker.endShows = false }
          if state.items.isEmpty && !state.streaming && state.older.isEmpty && state.head.isEmpty {
            ContentUnavailableView(
              "No Messages", icon: .noMessages,
              description: Text("Send a message to start."))
          }
        }
        // Row frames in this space are places in the content: a scroll does
        // not change them, only a change of the content above does.
        // No `scrollTargetLayout()`: with it, the scroll position follows the
        // rows' IDs, and a drag that brought a very tall row (an answer with
        // many code blocks) into the lazy stack hung the app in layout. A
        // scroll to a row works by the ForEach's IDs without it. It also
        // moved the content 16 pt sideways now and then.
        .coordinateSpace(.named(ScrollTracker.space))
        .padding(.horizontal)
        .background { ScrollViewHandle.Probe(handle: scrollHandle) }
        .padding(.vertical, ScrollTracker.padding)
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
      .scrollEdgeEffectStyle(.soft, for: .all)
      #if DEBUG
        // Measurements of the soft edge: `-noTopEdge YES` turns it off.
        .scrollEdgeEffectHidden(UserDefaults.standard.bool(forKey: "noTopEdge"), for: .top)
      #endif
      // A bar, not a plain inset: the scroll view's soft edge (the progressive
      // blur) goes under the composer and the queue line, as under the
      // navigation bar.
      // The jump buttons are in the bar, above the composer: the inset
      // below the conversation makes room for them (as an overlay, they
      // covered the right side of messages and question cards).
      .safeAreaBar(edge: .bottom, spacing: 0) {
        let showsRow = positioned && !rows.isEmpty && jumpRowShows(store)
        VStack(spacing: 0) {
          if showsRow {
            jumpButtons(store)
              .padding(.horizontal, 10)
              .padding(.top, 4)
              .frame(maxWidth: 760)
              .transition(.opacity.combined(with: .scale(scale: 0.8, anchor: .bottom)))
          }
          ComposerView()
          #if DEBUG
            Color.clear.frame(height: debugBar)
          #endif
        }
        .animation(.easeInOut(duration: 0.2), value: showsRow)
        .onGeometryChange(for: CGFloat.self) { $0.size.height } action: { height in
          // The bar grew (a new line, or the jump row): keep the end in
          // view. When it gets smaller, the scroll view pulls the offset
          // in to the new end by itself.
          let grew = height > barHeight + 0.5
          barHeight = height
          // Not `scrollTo(endID)`: in the lazy stack it goes to the end of
          // the estimated content size, which can be far below the rows or
          // (seen on a device) at the top. The end marker's frame says
          // where the end is; the inset grows in the next layout pass.
          if grew && tracker.stickToEnd && positioned && tracker.anchorID == nil {
            Task { @MainActor in
              for _ in 0..<12 {
                try? await Task.sleep(for: .milliseconds(50))
                if tracker.userScrolling || settleAtEnd() { break }
              }
            }
          }
        }
      }
      .defaultScrollAnchor(.bottom, for: .initialOffset)
      // One fixed anchor: new content below does not move the rows on screen,
      // and the view does not follow the end (as on the web). A changing
      // anchor made the lazy stack lay out again and again.
      .defaultScrollAnchor(.top, for: .sizeChanges)
      .scrollPosition($position)
      .scrollDismissesKeyboard(.interactively)
      .onScrollPhaseChange { _, phase in
        tracker.userScrolling = phase == .interacting || phase == .decelerating
        // A scroll of your own ends the hold on a row.
        if phase == .interacting {
          tracker.lock = nil
          tracker.jumpToken = nil
          tracker.jumpTarget = nil
          tracker.anchoring = false
          tracker.followAfterPin = false
        }
      }
      .onScrollGeometryChange(for: ScrollTracker.Geometry.self) { geometry in
        // `scrollTo(y:)` counts from the top of the content, without the inset.
        ScrollTracker.Geometry(
          offset: geometry.contentOffset.y + geometry.contentInsets.top, height: geometry.contentSize.height,
          container: geometry.containerSize.height, topInset: geometry.contentInsets.top,
          bottomInset: geometry.contentInsets.bottom)
      } action: { old, geometry in
        tracker.offset = geometry.offset
        #if DEBUG
          logJump()
        #endif
        tracker.topInset = geometry.topInset
        tracker.bottomInset = geometry.bottomInset
        tracker.height = geometry.height
        // The container is the room between the bars (and above the keyboard).
        tracker.visible = geometry.container
        // The end is the last row, not the room below it.
        // (While a message you sent moves to the top, the room below is
        // larger for a moment: the view counts as at the end, so the ↓
        // buttons do not flash.)
        let bottom =
          tracker.anchoring
          || geometry.offset - geometry.topInset + geometry.container
            >= geometry.height - tracker.reserve - geometry.bottomInset - 40
        // The content got shorter while you were at the end (a lazy row
        // measured smaller): the offset can stay past the real end, with no
        // rows on screen until a drag. Go to the end again.
        if atBottom && positioned && geometry.height < old.height - 1 && tracker.anchorID == nil
          && tracker.lock == nil && !tracker.holding && !lastRowInView()
        {
          _ = settleAtEnd()
        }
        if bottom != atBottom { atBottom = bottom }
        if positioned && tracker.guardTask == nil && offTheRows() { guardTheRows() }
        #if DEBUG
          if positioned && !tracker.userScrolling && tracker.overshoot > 60 && !tracker.loggedOvershoot {
            tracker.loggedOvershoot = true
            logPlacement("OVERSHOOT")
          }
        #endif
        // Only a scroll of yours decides whether the view keeps to the end
        // (not a change of the room by the keyboard).
        if tracker.userScrolling { tracker.stickToEnd = bottom }
        // The keyboard came up (the inset below grew; SwiftUI keeps the
        // offset): keep the end in view, by a SwiftUI scroll that moves as
        // the keyboard does (this callback does not carry the keyboard's
        // transaction). When it goes down, the scroll view pulls the offset
        // in by itself.
        if geometry.bottomInset > old.bottomInset + 0.5 && keepsEndAsKeyboardMoves() {
          withAnimation(reduceMotion ? nil : .spring(duration: 0.35, bounce: 0)) {
            reader?.scrollTo(Self.endID, anchor: .bottom)
          }
        }
        // During a jump the stops stay as they were, so the buttons do not
        // show and hide on the way (`endJump` sets them).
        let next = tracker.jumpState(atBottom: bottom)
        if next != jump && tracker.jumpToken == nil { jump = next }
      }
      // A message you just sent goes to the top of the view: a new last
      // user row (the optimistic row, in the frame of the tap; or the
      // server's, for a message that was not optimistic), soon after a send
      // from this app. The server's item of an optimistic row keeps its ID,
      // so it does not move again.
      .onChange(of: Self.lastUserRowKey(state.shown)) { old, new in
        guard positioned, let new, new != old, let sent = store.lastSendAt, Date.now.timeIntervalSince(sent) < 5
        else { return }
        anchor(Self.lastUserRowID(store.state.shown) ?? new)
      }
      #if DEBUG
        // The steps of `-openCycle` (see `MainView`).
        .onReceive(NotificationCenter.default.publisher(for: .debugCycleStep)) { note in
          switch note.object as? String {
          case "agentTab":
            tab = .agent
            Task {
              try? await Task.sleep(for: .seconds(0.8))
              tab = .conversation
            }
          case "scrollUp":
            scrollHandle.jump(to: tracker.offset - tracker.topInset - tracker.visible * 2, animated: true)
          default: break
          }
        }
        // Checks of the jump buttons: `-autoJump first,next,latest` taps
        // them in turn, 2.5 s apart, once the view is placed.
        .task(id: positioned) {
          guard positioned, let script = UserDefaults.standard.string(forKey: "autoJump") else { return }
          for step in script.split(separator: ",") {
            try? await Task.sleep(for: .seconds(2.5))
            switch step {
            case "first": jumpToFirst(store)
            case "previous": if let id = jump.previous { jump(to: id) }
            case "next": if let id = jump.next { jump(to: id) }
            case "latest": scrollToEnd()
            case "down": scrollHandle.jump(to: tracker.offset - tracker.topInset + tracker.visible * 3, animated: true)
            case "up": scrollHandle.jump(to: tracker.offset - tracker.topInset - tracker.visible * 3, animated: true)
            default: break
            }
          }
        }
      #endif
      .onAppear { reader = proxy }
    }
  }

  /// One user message, or the assistant items of a turn (as on the web: the
  /// work before the final answer shows as one "Worked for…" row).
  struct Row {
    var id: String
    var item: ConversationItem
    /// The assistant items of the turn (empty for a user message).
    var assistants: [AssistantItem] = []
  }

  /// The stops of Previous and Next: your messages. A server's pending row
  /// (`pending:`) right after the server's item of the same message (both
  /// show for a moment after a send) is not a stop: a jump from one to the
  /// other went nowhere, or down.
  static func jumpStops(_ rows: [Row]) -> [String] {
    rows.indices.compactMap { index in
      guard case .user(let user) = rows[index].item else { return nil }
      if rows[index].id.hasPrefix("pending:"), index > 0, case .user(let before) = rows[index - 1].item,
        before.text == user.text
      {
        return nil
      }
      return rows[index].id
    }
  }

  /// The key of the last user item, cheaply (each update reads it): a
  /// change of it is a new last user row. (`lastUserRowID` gives its row
  /// ID.)
  static func lastUserRowKey(_ items: [ConversationItem]) -> String? {
    guard let last = items.last(where: { if case .user = $0 { true } else { false } }) else { return nil }
    return last.key ?? lastUserRowID(items)
  }

  /// The items with unique IDs: the item key, or the position.
  /// The row ID of the last user message (as `rows` makes it).
  static func lastUserRowID(_ items: [ConversationItem]) -> String? {
    rows(items).last { if case .user = $0.item { true } else { false } }?.id
  }

  /// `base` is the index of the first item in the conversation, for the
  /// IDs of items without a key.
  static func rows(_ items: [ConversationItem], base: Int = 0) -> [Row] {
    var seen = Set<String>()
    var rows: [Row] = []
    for (index, item) in items.enumerated() {
      // The next assistant item of a turn joins the row of the first.
      if case .assistant(let assistant) = item, let last = rows.last, !last.assistants.isEmpty {
        rows[rows.count - 1].assistants.append(assistant)
        continue
      }
      var id = item.key ?? "index-\(base + index)"
      if !seen.insert(id).inserted { id += "-\(base + index)" }
      var row = Row(id: id, item: item)
      if case .assistant(let assistant) = item { row.assistants = [assistant] }
      rows.append(row)
    }
    return rows
  }

  // MARK: - Actions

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

  private func restore() {
    Task {
      do {
        try await agents.restore(path: agentPath)
        store?.restart()
      } catch {
        store?.error = error.localizedDescription
      }
    }
  }
}

/// The scroll geometry and where the rows on screen are. A reference, so a
/// scroll does not draw the view again.
///
/// When an older page goes in above, the app holds the top row on screen:
/// it scrolls to that row with an anchor that puts it where it was. The
/// lazy stack first guesses the height of the new rows, so the app scrolls
/// to the row again a few times while the stack measures them (until you
/// scroll).
@MainActor
private final class ScrollTracker {
  struct Geometry: Equatable {
    var offset: CGFloat
    var height: CGFloat
    var container: CGFloat
    var topInset: CGFloat
    var bottomInset: CGFloat
  }

  /// The view keeps to the end (as the reply grows and the keyboard comes
  /// up): it was placed there,
  /// or you scrolled there (set only by your scrolls and the app's own
  /// moves, never by a change of the room).
  var stickToEnd = false
  /// Auto-Scroll to Latest was on when you sent the message at the top:
  /// follow the reply once it fills the room below (see `follow()`).
  var followAfterPin = false
  /// You scroll (a drag or its fling).
  var userScrolling = false

  /// The rows in order, and the stops of Previous and Next: your messages
  /// and the notices of other agents, jobs, and timers (as on the web).
  private(set) var rowOrder: [String: Int] = [:]
  private(set) var jumpRowIDs: [String] = []
  private(set) var lastRowID: String?

  func setRows(_ rows: [ConversationView.Row]) {
    guard rows.count != rowOrder.count || rows.last.map({ rowOrder[$0.id] == nil }) == true
      || rows.first.map({ rowOrder[$0.id] != 0 }) == true
    else { return }
    lastRowID = rows.last?.id
    rowOrder = Dictionary(rows.enumerated().map { ($0.element.id, $0.offset) }, uniquingKeysWith: { first, _ in first })
    jumpRowIDs = ConversationView.jumpStops(rows)
  }

  /// Your messages above and below the top of the view (the web's
  /// `previousMessageJumpTop` and `nextMessageJumpTop`): by their frames
  /// when they are in the lazy stack, else by their order.
  func jumpState(atBottom: Bool) -> JumpState {
    let line = offset - Self.padding + Self.anchorGap
    let shownOrder = inStack.compactMap { rowOrder[$0] }
    let low = shownOrder.min() ?? Int.max
    let high = shownOrder.max() ?? Int.min
    var previous: String?
    var next: String?
    var lastTop: CGFloat?
    for id in jumpRowIDs {
      guard let index = rowOrder[id] else { continue }
      let above: Bool
      let below: Bool
      if let frame = frame(id) {
        // One stop per place: a row within 1 pt of the one before is the
        // same stop.
        if let lastTop, abs(frame.minY - lastTop) < 1 { continue }
        lastTop = frame.minY
        // A row near the line is the current stop, not a target.
        above = frame.minY < line - Self.currentStop
        below = frame.minY > line + Self.currentStop
      } else {
        above = index < low
        below = index > high
      }
      if above { previous = id }
      if below && next == nil { next = id }
    }
    return JumpState(atTop: offset <= 1, previous: previous, next: atBottom ? nil : next)
  }

  /// How near the anchor line a row counts as the current stop.
  static let currentStop: CGFloat = 6
  /// The latest jump; a newer jump or a scroll ends its settling.
  var jumpToken: UUID?
  /// The row the running jump goes to.
  var jumpTarget: String?
  #if DEBUG
    /// `-logJumps YES`: the row of the latest jump and until when to log.
    var jumpLog: (id: String, until: Date)?
  #endif

  /// The check that brings the view back to the rows (see
  /// `ConversationView.guardTheRows`).
  var guardTask: Task<Void, Never>?

  /// A row held in place while a page goes in above it.
  struct Lock {
    var id: String
    /// The row's top in the visible area.
    var top: CGFloat
    /// The offset and the content height when the hold started.
    var offset: CGFloat
    var height: CGFloat
  }

  nonisolated static let space = "conversation-content"
  nonisolated static let padding: CGFloat = 12
  /// How far the soft scroll edge reaches below the top bar (the safe area):
  /// measured on iOS 26 (iPhone 16 Pro, inline title) as the rows where the
  /// screen with the edge and without it differ. No API reports it.
  nonisolated static let softEdgeHeight: CGFloat = 28
  /// The gap above a message that sits at the top of the view, below the
  /// safe area (`scrollTo` stops at the safe area): past the soft edge, so
  /// its first line is sharp.
  nonisolated static let anchorGap: CGFloat = softEdgeHeight + 10

  /// The row of the message you sent last, which sits at the top.
  var anchorID: String?
  /// True while the view moves the anchored row to the top.
  var anchoring = false
  /// The top of the room below the last row, in the stack.
  var endTop: CGFloat = 0
  var reserve: CGFloat = 0

  /// The room below the last row that lets the anchored row reach the top.
  func neededReserve() -> CGFloat {
    guard let anchorID, let frame = rows[anchorID] else { return 0 }
    return max(0, visible - Self.anchorGap - Self.padding - (endTop - frame.minY))
  }

  var offset: CGFloat = 0
  /// The top bar's height (the top safe area of the scroll view).
  var topInset: CGFloat = 0
  var bottomInset: CGFloat = 0
  var loggedOvershoot = false
  /// The end marker is in the lazy stack: `endTop` is current.
  var endShows = false

  /// How far the bottom of the visible area is below the real end of the
  /// content (the end marker), from the rows' frames, not UIKit's content
  /// size. About 0 at the end; large when the view sits in empty room
  /// below the end.
  var overshoot: CGFloat {
    // The end marker's bottom, in the offset's space: the room, the stack
    // spacing, the 1 pt marker, and the stack's bottom padding.
    let end = endTop + reserve + 18 + 1 + Self.padding
    return offset + visible - end
  }
  var height: CGFloat = 0
  /// The height of the visible area (between the bars).
  var visible: CGFloat = 0
  /// True while the spinner at the top is in the lazy stack (near the view).
  var edgeShows = false
  /// The place and height of each row in the lazy stack (only rows in the
  /// stack report).
  var rows: [String: CGRect] = [:]
  /// The rows in the lazy stack now (the others' frames may be old).
  var inStack: Set<String> = []
  /// The gap row between the head and the tail: in the lazy stack, and its
  /// top in the content.
  var gapShows = false
  var gapTop: CGFloat = 0

  /// A row of the lazy stack is in the visible area.
  func anyRowInView() -> Bool {
    let top = offset - Self.padding
    return inStack.contains { id in
      guard let frame = rows[id] else { return false }
      return frame.maxY > top && frame.minY < top + visible
    }
  }

  /// The frame of a row in the stack.
  func frame(_ id: String) -> CGRect? {
    inStack.contains(id) ? rows[id] : nil
  }
  var lock: Lock?
  /// True while the app scrolls a held row back to its place.
  var holding = false

  /// Hold the topmost row that starts on screen where it is.
  func lockTopRow() {
    // The first row that starts on screen and fits in it: rows above may
    // leave the lazy stack and stop reporting.
    let candidates = rows.compactMap { id, frame -> (String, CGFloat)? in
      guard inStack.contains(id) else { return nil }
      let top = frame.minY + Self.padding - offset
      // On screen, at least in part.
      return top + frame.height > 0 && top < visible ? (id, top) : nil
    }
    // The first row that starts on screen, or else the one that starts
    // just above it.
    let below = candidates.filter { $0.1 >= 0 }
    guard
      let (id, top) = below.min(by: { $0.1 < $1.1 }) ?? candidates.max(by: { $0.1 < $1.1 })
    else { return }
    lock = Lock(id: id, top: top, offset: offset, height: height)
  }
}

/// The items between the head and the tail that are not loaded: a spinner
/// that loads them when it comes into view.
struct HistoryGap: View {
  var body: some View {
    SmithSpinner(size: .sm, label: "Loading earlier messages")
      .frame(maxWidth: .infinity)
      .padding(.vertical, 16)
      .accessibilityLabel("Loading messages")
    .accessibilityIdentifier("history-gap")
  }
}

/// The top of the conversation: a spinner while older messages load (it
/// starts the load when it shows), or the start of the conversation.
struct HistoryEdge: View {
  let atStart: Bool
  let hasItems: Bool

  var body: some View {
    Group {
      if atStart {
        if hasItems {
          HStack(spacing: 10) {
            line
            Text("Start of conversation")
              .font(.caption)
              .foregroundStyle(.tertiary)
              .fixedSize()
            line
          }
          .accessibilityElement(children: .combine)
          .accessibilityIdentifier("conversation-start")
        }
      } else {
        SmithSpinner(size: .sm, label: "Loading earlier messages")
          .accessibilityIdentifier("history-loading")
      }
    }
    .frame(maxWidth: .infinity)
    .padding(.vertical, 4)
  }

  private var line: some View {
    Rectangle().fill(.quaternary).frame(height: 1)
  }
}

struct WorkingIndicator: View {
  let message: String?
  /// A compaction counts up from its start.
  var startedAt: Double?

  var body: some View {
    HStack(spacing: 8) {
      SmithSpinner(size: .sm, label: message ?? "Working")
      Text(message ?? "Working…")
        .font(.subheadline)
        .foregroundStyle(.secondary)
        .modifier(Shimmer(active: true))
      if let startedAt {
        Elapsed(start: startedAt).font(.subheadline)
      }
    }
    .accessibilityElement(children: .combine)
  }
}

private struct MoreMenu: View, Equatable {
  enum Action {
    case rename, pin, unread, archive, restore
  }

  /// Nil when the agent is not in the list.
  let pinned: Bool?
  let archived: Bool
  let action: (Action) -> Void

  nonisolated static func == (lhs: MoreMenu, rhs: MoreMenu) -> Bool {
    lhs.pinned == rhs.pinned && lhs.archived == rhs.archived
  }

  var body: some View {
    Menu {
      Button("Rename", icon: .rename) { action(.rename) }
      if let pinned {
        Button(pinned ? "Unpin" : "Pin", icon: pinned ? .unpin : .pin) { action(.pin) }
        Button("Mark as Unread", icon: .markUnread) { action(.unread) }
      }
      Divider()
      if archived {
        Button("Restore", icon: .restore) { action(.restore) }
      } else {
        Button("Archive", icon: .archive, role: .destructive) { action(.archive) }
      }
    } label: {
      Label("More", icon: .more)
    }
    .accessibilityLabel("More")
    .accessibilityIdentifier("more-menu")
  }
}

/// What the jump buttons can do now.
struct JumpState: Equatable {
  var atTop = true
  /// Your message above the top of the view, and the one below it.
  var previous: String?
  var next: String?
}

/// The ring that turns around a jump button while something loads or a
/// reply streams out of view (the web's Spinner on the button).
private struct SpinnerRing: View {
  @Environment(\.accessibilityReduceMotion) private var reduceMotion

  var body: some View {
    TimelineView(.animation(paused: reduceMotion)) { context in
      let angle = context.date.timeIntervalSinceReferenceDate.truncatingRemainder(dividingBy: 1) * 360
      Circle()
        .trim(from: 0, to: 0.3)
        .stroke(Color.accentColor, style: StrokeStyle(lineWidth: 1.5, lineCap: .round))
        .rotationEffect(.degrees(angle))
    }
    .allowsHitTesting(false)
    .accessibilityHidden(true)
  }
}

/// The tabs of a conversation, in the tab bar's order.
enum ConversationTab: Int, Hashable, CaseIterable {
  // The web's phone layout has the same order.
  case conversation, agent, changes, files
  /// Only when the folder's repository is on GitHub.
  case github
}

/// Tells when a SwiftUI view goes into a window and out of it (an empty
/// UIKit view in its background). Out of the window counts after 1 s, so a
/// view that moves between containers does not stop and start.
/// Tells whether a page is in a window: true when it comes in; false when
/// it stays out for 1 s, except while a page pushed over it covers it (its
/// own page is still in the navigation stack, and the stack in a window).
struct WindowProbe: UIViewRepresentable {
  let changed: (Bool) -> Void

  final class Probe: UIView {
    var changed: (Bool) -> Void = { _ in }
    private var pending: Task<Void, Never>?
    /// The page of the navigation stack that holds this probe.
    private weak var page: UIViewController?

    override func didMoveToWindow() {
      super.didMoveToWindow()
      pending?.cancel()
      if window != nil {
        page = Self.stackPage(of: self)
        changed(true)
      } else {
        // A probe that is gone (the view was taken down) is out too.
        let changed = changed
        pending = Task { [weak self] in
          try? await Task.sleep(for: .seconds(1))
          guard !Task.isCancelled, self?.window == nil, self?.isCovered != true else { return }
          changed(false)
        }
      }
    }

    /// A page pushed over this one: this page is still in its stack, and
    /// the stack shows.
    private var isCovered: Bool {
      guard let page, let stack = page.navigationController else { return false }
      return stack.viewControllers.contains(page) && stack.view.window != nil
    }

    /// The child of a navigation controller that holds `view`.
    private static func stackPage(of view: UIView) -> UIViewController? {
      var responder: UIResponder? = view
      while let next = responder?.next {
        if let controller = next as? UIViewController, controller.parent is UINavigationController {
          return controller
        }
        responder = next
      }
      return nil
    }
  }

  func makeUIView(context: Context) -> Probe {
    let view = Probe()
    view.isUserInteractionEnabled = false
    view.isAccessibilityElement = false
    view.changed = changed
    return view
  }

  func updateUIView(_ view: Probe, context: Context) { view.changed = changed }
}

/// "Agent opened greet.ts:3-5", with Open: an `open_file` of the agent
/// that shows the conversation does not switch tabs by itself.
private struct OpenedFileBanner: View {
  let opened: ConversationStore.OpenedFile
  let open: () -> Void
  let close: () -> Void

  var body: some View {
    HStack(spacing: 10) {
      Image(icon: .openedFile)
        .foregroundStyle(.tint)
      VStack(alignment: .leading, spacing: 1) {
        Text("Agent opened \(opened.target.label)")
          .font(.subheadline.weight(.medium))
          .lineLimit(1)
          .truncationMode(.middle)
        if let note = opened.note, !note.isEmpty {
          Text(note)
            .font(.caption)
            .foregroundStyle(.secondary)
            .lineLimit(1)
        }
      }
      .accessibilityElement(children: .combine)
      Spacer(minLength: 8)
      Button("Open", action: open)
        .buttonStyle(.borderedProminent)
        .controlSize(.small)
        .accessibilityIdentifier("opened-file-open")
      Button("Dismiss", icon: .close, action: close)
        .labelStyle(.iconOnly)
        .buttonStyle(.borderless)
        .foregroundStyle(.secondary)
    }
    .padding(.horizontal, 14)
    .padding(.vertical, 10)
    .glassEffect(.regular, in: .capsule)
    .accessibilityElement(children: .contain)
    .accessibilityIdentifier("opened-file-banner")
  }
}

/// The Auto-Scroll to Latest setting (Settings, Conversation). A launch
/// argument sets it too: `-smith.autoScroll YES`.
enum AutoScroll {
  static let key = "smith.autoScroll"
}
