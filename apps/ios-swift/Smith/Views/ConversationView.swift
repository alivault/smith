import SwiftUI

struct SlashActions: ViewModifier {
  let store: ConversationStore
  var agentAction: ((SlashAction) -> Void)?
  @AppStorage("hideThinking") private var hideThinking = false
  @AppStorage("hideToolCalls") private var hideTools = false
  @State private var provider: SlashAction?

  func body(content: Content) -> some View {
    content
      .onChange(of: hideTools, initial: true) { _, value in store.hideToolBlocks = value }
      .onChange(of: ObjectIdentifier(store)) { store.hideToolBlocks = hideTools }
      .onChange(of: store.slashAction?.id, initial: true) { _, id in
        guard let command = store.slashAction, command.id == id else { return }
        defer { store.slashAction = nil }
        switch command.name {
        case "login", "logout": provider = command
        case "show-tools", "hide-tools": hideTools = command.name == "hide-tools"
        case "show-thinking", "hide-thinking":
          hideThinking = command.name == "hide-thinking"
          if !hideThinking && store.state.hideThinkingBlock { Task { await store.showThinking() } }
        default:
          if let agentAction { agentAction(command) }
          else { store.error = "Start the agent before using /\(command.name)." }
        }
      }
      .sheet(item: $provider) { request in
        NavigationStack {
          ProviderSettingsView(client: store.client, logout: request.name == "logout")
            .toolbar {
              ToolbarItem(placement: .confirmationAction) { Button("Done") { provider = nil } }
            }
        }
      }
  }
}

struct ConversationView: View {
  @Environment(AppModel.self) private var app
  @Environment(AgentsStore.self) private var agents
  @Environment(\.scenePhase) private var scenePhase
  @State private var wasInBackground = false
  let agentPath: String
  private var currentPath: String { store?.api.agentPath ?? agentPath }
  var onReplacement: (String, String) -> Void = { _, _ in }
  var onArchived: () -> Void
  var onOpen: (String) -> Void = { _ in }
  var openMachineAgent: (AgentRef) -> Void
  var newDraft: (ProjectRef, String) -> Void
  @Environment(LinearReferences.self) private var linear
  @State private var issuePreview: LinearLink?
  var openRequest = 0
  private static var launchTabUsed = false

  @State private var store: ConversationStore?
  @AppStorage(AutoScroll.key) private var autoScroll = false
  @State private var renaming = false
  @State private var newName = ""
  @Environment(\.horizontalSizeClass) private var sizeClass
  @State private var tabs = ConversationTabs()
  @State private var pager = TabPager()
  @State private var mounted: Set<ConversationTab> = []
  @State private var revealed: ConversationTab?
  @Environment(\.accessibilityReduceMotion) private var reduceMotion
  @State private var browser = BrowserRequest()
  @State private var preview: DevServer?
  @State private var fileTargets: [String: FileTarget] = [:]
  private var tab: ConversationTab {
    get { tabs.selected }
    nonmutating set { tabs.select(newValue) }
  }
  @State private var terminalJob: String?
  @State private var management: AgentManagement?
  @State private var searchingConversation = false
  @AppStorage("openAgentFiles") private var openAgentFiles = false
  @State private var pushedAgent: PushedAgent?
  struct PushedAgent: Identifiable, Hashable {
    let path: String
    var id: String { path }
  }
  @State private var changes: GitChanges?
  @State private var files: ProjectFiles?
  @State private var changesRoute: ChangesRoute?
  @State private var github: GitHubRuns?
  @State private var pushedRun: GitHubRun?
  @State private var startAtHistory = false
  @State private var lightbox = Lightbox()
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
          .environment(\.addSourceComment, commentAction(store))
          .onAppear { setUpLightbox(store) }
          .modifier(SlashActions(store: store, agentAction: handleCommand))
          .onChange(of: store.revealJob) { _, job in
            guard let job else { return }
            store.revealJob = nil
            showJob(job)
          }
          .onChange(of: store.panel?.runningJobs.first { $0.focus != nil }?.id, initial: true) { _, job in
            if let job { showJob(job) }
          }
          .onChange(of: store.agentOpenedFile) { _, opened in
            guard openAgentFiles, let opened else { return }
            store.agentOpenedFile = nil
            store.fileToShow = opened.target
          }
          .environment(\.openURL, OpenURLAction { url in
            if let issue = linear.reference(url, session: store.panel?.linearIssue) {
              issuePreview = issue
              return .handled
            }
            guard let target = Self.fileLink(url) else { return .systemAction }
            store.fileToShow = target
            return .handled
          })
          .overlay(alignment: .top) { ExtensionNotice(store: store) }
          .sheet(item: .constant(store.extensionRequests.first)) { request in
            ExtensionRequestView(store: store, request: request).id(request.id)
          }
          .sheet(isPresented: $searchingConversation) {
            ConversationSearch(store: store) { tab = .conversation }.id(store.api.agentPath)
          }
          .fullScreenCover(item: $lightbox.request) { request in
            LightboxView(images: request.images, namespace: imageSpace, current: request.start) { url in
              tab = .conversation
              lightbox.reveal = Lightbox.Reveal(url: url)
            }
          }
      } else {
        loading
      }
    }
    .navigationTitle(title)
    .navigationBarTitleDisplayMode(.inline)
    .toolbar {
      if let agent = agents.agent(path: currentPath), let parent = agents.parent(of: agent) {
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
      if let issue = store?.panel?.linearIssue {
        ToolbarItem(placement: .topBarTrailing) {
          Button { issuePreview = issue } label: {
            Text(issue.identifier).font(.caption.weight(.semibold)).monospacedDigit().lineLimit(1)
          }
          .accessibilityLabel("\(issue.identifier): \(issue.title)")
          .accessibilityIdentifier("linear-session")
        }
      }
      ToolbarItem(placement: .primaryAction) {
        moreMenu
      }
    }
    .sheet(item: $issuePreview) { issue in
      LinearIssueSheet(hub: agents.client.on(SmithClient.localMachine), reference: issue, onOpen: openMachineAgent)
        .presentationDetents([.medium, .large])
    }
    .sheet(item: $management) { item in
      AgentManagementView(target: item, agents: agents, onOpen: onOpen, onArchived: onArchived)
    }
    .alert("Rename Agent", isPresented: $renaming) {
      TextField("Name", text: $newName)
      Button("Cancel", role: .cancel) {}
      Button("Rename") { rename() }
    }
    .background(
      WindowProbe { inWindow in
        if inWindow { store?.start() } else { store?.stop() }
      })
    .onChange(of: currentPath) { old, new in
      if let store { tabs.save(store) }
      onReplacement(old, new)
    }
    .task(id: agentPath) {
      if store != nil { return }
      let store = ConversationStore.open(
        client: agents.client, context: app.context(for: agentPath), agentPath: agentPath)
      store.linearReferences = linear
      tabs.restore(store)
      self.store = store
      if chat.opened { chat = ChatController() }
      applyEditor(store)
      store.start()
      if let pending = ConversationStore.pendingReveal, pending.agentPath == agentPath {
        ConversationStore.pendingReveal = nil
        showJob(pending.jobId)
      }
      #if DEBUG
        AutoJumps.start()
        if !Self.launchTabUsed {
          Self.launchTabUsed = true
          if UserDefaults.standard.bool(forKey: "openPanel") { tab = .agent }
          switch UserDefaults.standard.string(forKey: "openTab") {
          case "changes", "diffs": tab = .changes
          case "history":
            tab = .changes
            startAtHistory = true
          case "linear": tab = .linear
          case "terminal": tab = .terminal
          case "browser": tab = .browser
          case "preview": tab = .preview
          case "files": tab = .files
          case "agent": tab = .agent
          case "github": tab = .github
          default: break
          }
        }
        if UserDefaults.standard.bool(forKey: "autoTabs") {
          for step in 1...6 {
            try? await Task.sleep(for: .seconds(2.5))
            let cycle = ConversationTab.fixed + [.files]
            tab = cycle[step % cycle.count]
            print("[pager] switch to \(tab)")
          }
        }
        if let job = UserDefaults.standard.string(forKey: "revealJob") {
          try? await Task.sleep(for: .seconds(3))
          store.revealJob = job
        }
      #endif
    }
    .onChange(of: scenePhase) { _, phase in
      if phase == .background { wasInBackground = true }
      if phase == .active && wasInBackground {
        wasInBackground = false
        store?.restart()
      }
    }
    .onChange(of: openRequest) {
      changesRoute = nil
      terminalJob = nil
      pushedRun = nil
      pushedAgent = nil
      if let store { applyEditor(store) }
      files?.path = []
      tab = .conversation
    }
  }

  static func fileLink(_ url: URL) -> FileTarget? {
    var scheme = url.scheme?.lowercased()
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

  private func workspace(_ store: ConversationStore) -> some View {
    GeometryReader { geometry in
      let width = geometry.size.width
      let height = geometry.size.height
      let wide = sizeClass == .regular && width >= 680
      let split = wide && tab != .conversation
      let side = wide ? (width * 0.46).rounded() : width
      let order = tabs.all
      let top = geometry.safeAreaInsets.top
      let tall = height + top + geometry.safeAreaInsets.bottom
      ZStack(alignment: .leading) {
        content(store)
          .frame(width: split ? width - side : width, height: height)
          .modifier(PagerSlot(pager: pager, width: width, reduceMotion: reduceMotion) { wide ? 0 : -$0 })
          .allowsHitTesting(wide || tab == .conversation)
          .accessibilityHidden(!wide && tab != .conversation)
        ZStack(alignment: .leading) {
          ForEach(order.filter { $0 != .conversation && mounted.contains($0) }, id: \.self) { page in
            let index = CGFloat(order.firstIndex(of: page) ?? 0)
            panel(store, page)
              .frame(width: side, height: height)
              .modifier(PagerSlot(pager: pager, width: side, reduceMotion: reduceMotion) {
                index - (wide ? max($0, 1) : $0)
              })
              .allowsHitTesting(page == tab)
              .accessibilityHidden(page != tab)
          }
        }
        .frame(width: side, height: height, alignment: .leading)
        .overlay(alignment: .leading) {
          if wide { Rectangle().fill(.separator).frame(width: 0.5) }
        }
        .clipShape(Path(CGRect(x: 0, y: -top, width: side, height: tall)))
        .modifier(PagerSlot(pager: pager, width: side, reduceMotion: reduceMotion) { wide ? 1 - min($0, 1) : 0 })
        .frame(width: width, alignment: .trailing)
      }
      .clipShape(Path(CGRect(x: 0, y: -top, width: width, height: tall)))
      .contentShape(.rect)
      .gesture(TabSwipe(selection: tab) { drag($0, pageWidth: side) })
      .animation(reduceMotion ? nil : .snappy(duration: 0.3), value: split)
    }
    .modifier(PagerRest(pager: pager, action: rest))
    .onChange(of: tabs.selected, initial: true) { old, selected in
      mounted.insert(selected)
      pager.settle(to: tabs.all.firstIndex(of: selected) ?? 0, animated: !reduceMotion && old != selected)
      if !pager.moving { rest() }
    }
    .onChange(of: tabs.all) { old, all in
      mounted.formIntersection(all)
      if all.count < old.count { pager.jump(to: all.firstIndex(of: tabs.selected) ?? 0) }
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
    .safeAreaBar(edge: .top, spacing: 0) {
      ConversationTabStrip(tabs: $tabs, pager: pager, running: runningCount(store),
        changed: changes?.status?.changedFiles ?? 0, githubAvailable: github?.available == true)
    }
    .onChange(of: tabs.extra) { _, extra in
      tabs.save(store)
      if !extra.contains(.preview) { preview = nil }
      if !extra.contains(.browser) { browser = BrowserRequest() }
      fileTargets = fileTargets.filter { extra.contains(.file($0.key)) }
    }
  }

  private func commentAction(_ store: ConversationStore) -> AddSourceCommentAction {
    AddSourceCommentAction { comment in
      changesRoute = nil
      tab = .conversation
      store.addSourceComment(comment)
    }
  }

  private func drag(_ event: TabSwipe.Event, pageWidth: CGFloat) {
    let order = tabs.all
    let current = order.firstIndex(of: tab) ?? 0
    func select(_ index: Int, speed: CGFloat = 0) {
      let index = min(max(index, 0), order.count - 1)
      pager.endDrag()
      tab = order[index]
      pager.settle(to: index, speed: speed, animated: !reduceMotion)
    }
    switch event {
    case .began:
      if !reduceMotion { pager.beginDrag() }
    case .moved(let distance):
      guard !reduceMotion, pageWidth > 0 else { return }
      let position = pager.drag(by: -distance / pageWidth, pages: order.count)
      let before = Int(position.rounded(.down))
      let shown = [before, before + 1].filter { order.indices.contains($0) && $0 != current }
      for index in shown where !mounted.contains(order[index]) { mounted.insert(order[index]) }
      if let index = position > CGFloat(current) ? shown.last : shown.first, revealed != order[index] {
        revealed = order[index]
      }
    case .ended(let delta, let speed):
      if reduceMotion {
        guard abs(delta.width) > abs(delta.height) * 1.5,
          abs(delta.width) > 54 || (abs(delta.width) > 16 && abs(speed) > 480 && speed * delta.width > 0)
        else { return }
        return select(current + (delta.width < 0 ? 1 : -1))
      }
      guard pageWidth > 0 else { return select(current) }
      let position = pager.drag(by: -delta.width / pageWidth, pages: order.count)
      if speed < -350 { return select(Int(position.rounded(.down)) + 1, speed: -speed / pageWidth) }
      if speed > 350 { return select(Int(position.rounded(.up)) - 1, speed: -speed / pageWidth) }
      select(Int(position.rounded()), speed: -speed / pageWidth)
    case .cancelled:
      select(current)
    }
  }

  private func rest() {
    if revealed != nil { revealed = nil }
    let gone = mounted.filter { $0 != tab && !staysBuilt($0) }
    if !gone.isEmpty { mounted.subtract(gone) }
  }

  private func staysBuilt(_ page: ConversationTab) -> Bool {
    switch page {
    case .conversation, .agent, .changes, .github, .linear: true
    case .files: files?.path.isEmpty != false
    case .browser, .terminal, .preview, .file: false
    }
  }

  private func shows(_ page: ConversationTab) -> Bool { tab == page || revealed == page }

  @ViewBuilder private func panel(_ store: ConversationStore, _ page: ConversationTab) -> some View {
    switch page {
    case .conversation: EmptyView()
    case .agent:
      AgentPanelView(onOpen: onOpen, onOpenJob: showJob, openMachineAgent: openMachineAgent) { server in
        preview = server
        tab = .preview
      }
    case .changes: changesPage
    case .files:
      filesPage
    case .github:
      if let github {
        GitHubTab(github: github, branch: changes?.status?.branch, visible: shows(.github)) { pushedRun = $0 }
          .gitNotice(changes)
      } else { SmithLoader() }
    case .browser:
      NavigationStack {
        BrowserLiveView(request: browser) { tab = .conversation }
          .id(browser.id)
      }
    case .preview:
      PreviewTab(hub: store.client.on(SmithClient.localMachine), selection: $preview)
    case .file(let path):
      if let files {
        let request = fileTargets[path]
        NavigationStack {
          FilePage(files: files, target: request ?? FileTarget(path: path))
            .environment(\.showInFiles, ShowInFilesAction { target in
              files.reveal(target)
              tab = .files
            })
            .id(request?.id)
        }
        .id(path)
      } else { SmithLoader() }
    case .terminal:
      TerminalPane(store: store, requestedJob: $terminalJob)
    case .linear:
      LinearPane(store: store, onOpen: openMachineAgent)
    }
  }

  private func pages(_ store: ConversationStore) -> some View {
    workspace(store)
    .sensoryFeedback(.success, trigger: changes?.successes ?? 0)
    .sensoryFeedback(.error, trigger: changes?.failures ?? 0)
    .task(id: [store.state.cwd, currentPath]) {
      guard let cwd = store.state.cwd,
        changes?.cwd != cwd || changes?.api.agentPath != currentPath else { return }
      let value = GitChanges(api: store.api, cwd: cwd)
      changes = value
      let project = ProjectFiles(client: store.client, cwd: cwd)
      project.openFile = { [weak conversation = store] in conversation?.fileToShow = $0 }
      files = project
      let hub = GitHubRuns(api: store.api, cwd: cwd)
      hub.agentId = store.state.agentId ?? agents.agent(path: currentPath)?.id
      hub.openAgent = { [onOpen] id in onOpen(id.hasPrefix("smith:") ? id : "smith:" + id) }
      let projectRef = ProjectRef(store.client.machine, cwd)
      hub.newAgentDraft = { [newDraft] text in newDraft(projectRef, text) }
      hub.insertPrompt = { [weak conversation = store, selection = $tabs] text in
        selection.wrappedValue.select(.conversation)
        conversation?.insertPrompt(text)
      }
      github = hub
      await value.loadStatus()
      if !value.notRepository { await hub.loadRepo() }
    }
    .onChange(of: store.state.agentId) { _, id in
      if let id { github?.agentId = id }
    }
    .task(id: shows(.files) ? changes?.cwd : nil) {
      guard shows(.files) else { return }
      await changes?.loadFiles()
    }
    .onChange(of: store.fileToShow) { _, target in
      guard let target else { return }
      store.fileToShow = nil
      changesRoute = nil
      fileTargets[target.path] = target
      tab = .file(target.path)
    }
    .task(id: store.gitChange) {
      guard store.gitChange > 0 else { return }
      try? await Task.sleep(for: .milliseconds(300))
      guard !Task.isCancelled else { return }
      await changes?.refresh()
      await files?.load()
    }
    .navigationDestination(item: $changesRoute) { route in
      if let changes {
        ChangesDestination(changes: changes, route: route)
          .environment(store)
          .environment(\.addSourceComment, commentAction(store))
      }
    }
    .navigationDestination(item: $pushedRun) { run in
      if let github { RunPage(github: github, changes: changes, run: run) }
    }
    .onChange(of: tab) { _, now in
      UIApplication.shared.sendAction(#selector(UIResponder.resignFirstResponder), to: nil, from: nil, for: nil)
    }
    .navigationDestination(item: $pushedAgent) { pushed in
      ConversationView(agentPath: pushed.path, onArchived: { pushedAgent = nil }, onOpen: onOpen,
        openMachineAgent: openMachineAgent, newDraft: newDraft)
    }
    .onChange(of: store.browserRequest) { _, request in
      guard let request else { return }
      store.browserRequest = nil
      browser = request
      tab = .browser
    }
  }

  private var gitStatus: [String: String] {
    Dictionary((changes?.files ?? []).map { ($0.path, $0.status) }, uniquingKeysWith: { a, _ in a })
  }

  @ViewBuilder private var filesPage: some View {
    if let files {
      FilesTab(files: files, status: gitStatus, visible: shows(.files))
    } else {
      SmithLoader()
        .frame(maxWidth: .infinity, maxHeight: .infinity)
    }
  }

  @ViewBuilder private var changesPage: some View {
    if let changes {
      ChangesView(changes: changes, visible: shows(.changes), startAtHistory: startAtHistory,
        pullRequest: github.flatMap { hub in
          guard hub.available, !app.isDemo, let branch = changes.status?.branch,
            branch != hub.repo?.defaultBranch else { return nil }
          return BranchPullRequest(hub: hub, branch: branch) { tab = .github }
        }) { changesRoute = $0 }
    } else {
      SmithLoader()
        .frame(maxWidth: .infinity, maxHeight: .infinity)
    }
  }

  private func runningCount(_ store: ConversationStore) -> Int {
    let panel = store.panel
    let jobs = panel?.runningJobs.count ?? 0
    let timers = panel?.pendingTimers.count ?? 0
    var subagents = panel?.workingSubagents.count ?? 0
    if let agent = agents.agent(path: currentPath) {
      subagents = max(subagents, agents.subagents(of: agent).filter { AgentStatus($0) == .working }.count)
    }
    return jobs + timers + subagents
  }

  private var moreMenu: some View {
    let agent = agents.agent(path: currentPath)
    return MoreMenu(
      pinned: agent.map { agents.isPinned($0) }, archived: store?.state.archived == true,
      canManage: agent != nil && !app.isDemo,
      action: { action in
        switch action {
        case .search: searchingConversation = true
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
        case .manage(let action): manage(action)
        case .archive:
          if app.isDemo { archive() } else { manage(.archive) }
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
    return agents.agent(path: currentPath)?.displayTitle ?? "Agent"
  }

  private var loading: some View {
    SmithLoader(text: "Loading agent…")
      .frame(maxWidth: .infinity, maxHeight: .infinity)
  }

  @ViewBuilder
  private func content(_ store: ConversationStore) -> some View {
    if store.missing {
      ContentUnavailableView(
        "Agent Not Found", icon: .agent,
        description: Text("This agent is not on the server. It was deleted, or it belongs to another server."))
    } else if store.state.loaded {
      list(store)
    } else {
      loading
    }
  }

  private func setUpLightbox(_ store: ConversationStore) {
    lightbox.namespace = imageSpace
    lightbox.resolve = { [client = store.client] in client.resource($0) }
    lightbox.collect = { [weak store] in
      guard let store else { return [] }
      return Self.images(store.state.shown) { store.client.resource($0) }
    }
    #if DEBUG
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
          case .tool(let tool): tool.chatImages.forEach { add($0.url) }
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

  private func list(_ store: ConversationStore) -> some View {
    let state = store.state
    let headRows = Self.rows(state.head, base: state.headOffset)
    let rows = headRows + Self.rows(state.tail, base: state.firstLoadedIndex)
    return CollectionConversationList(
      store: store, rows: rows, headRowCount: headRows.count, autoScroll: autoScroll, controller: chat
    ) {
      ComposerView()
    }
  }

  struct Row {
    var id: String
    var item: ConversationItem
    var assistants: [AssistantItem] = []
  }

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

  static func lastUserRowKey(_ items: [ConversationItem]) -> String? {
    guard let last = items.last(where: { if case .user = $0 { true } else { false } }) else { return nil }
    return last.key ?? lastUserRowID(items)
  }

  static func lastUserRowID(_ items: [ConversationItem]) -> String? {
    rows(items).last { if case .user = $0.item { true } else { false } }?.id
  }

  static func rows(_ items: [ConversationItem], base: Int = 0) -> [Row] {
    var seen = Set<String>()
    var rows: [Row] = []
    for (index, item) in items.enumerated() {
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

  private func showJob(_ id: String) {
    terminalJob = id
    tab = .terminal
  }

  private func applyEditor(_ store: ConversationStore) {
    if let seed = agents.takeEditor(path: store.api.agentPath) { store.applyEditor(seed) }
  }

  private func manage(_ action: AgentManagement.Action) {
    guard let agent = agents.agent(path: currentPath), !app.isDemo, store?.state.archived != true else {
      store?.error = "This action is unavailable for this agent."
      return
    }
    management = AgentManagement(action: action, agent: agent)
  }

  private func handleCommand(_ command: SlashAction) {
    switch command.name {
    case "rename":
      if command.args.isEmpty { newName = title; renaming = true }
      else { rename(command.args) }
    case "archive":
      if app.isDemo { archive() } else { manage(.archive) }
    case "clone": manage(.clone)
    case "fork": manage(.fork)
    case "tree": manage(.tree)
    default: store?.error = "Unsupported command: /\(command.name)"
    }
  }

  private func rename(_ value: String? = nil) {
    let name = (value ?? newName).trimmingCharacters(in: .whitespacesAndNewlines)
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
    guard let agent = agents.agent(path: currentPath) else { return }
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
        try await agents.restore(path: currentPath)
        store?.restart()
      } catch {
        store?.error = error.localizedDescription
      }
    }
  }
}

struct HistoryGap: View {
  var body: some View {
    SmithSpinner(size: .sm, label: "Loading earlier messages")
      .frame(maxWidth: .infinity)
      .padding(.vertical, 16)
      .accessibilityLabel("Loading messages")
    .accessibilityIdentifier("history-gap")
  }
}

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
    case search, rename, pin, unread, archive, restore
    case manage(AgentManagement.Action)
  }

  let pinned: Bool?
  let archived: Bool
  let canManage: Bool
  let action: (Action) -> Void

  nonisolated static func == (lhs: MoreMenu, rhs: MoreMenu) -> Bool {
    lhs.pinned == rhs.pinned && lhs.archived == rhs.archived && lhs.canManage == rhs.canManage
  }

  var body: some View {
    Menu {
      Button("Search Conversation", icon: .search) { action(.search) }
      Button("Rename", icon: .rename) { action(.rename) }
      if let pinned {
        Button(pinned ? "Unpin" : "Pin", icon: pinned ? .unpin : .pin) { action(.pin) }
        Button("Mark as Unread", icon: .markUnread) { action(.unread) }
      }
      if canManage && !archived { AgentManagementButtons { action(.manage($0)) } }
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

struct WindowProbe: UIViewRepresentable {
  let changed: (Bool) -> Void

  final class Probe: UIView {
    var changed: (Bool) -> Void = { _ in }
    private var pending: Task<Void, Never>?
    private weak var page: UIViewController?

    override func didMoveToWindow() {
      super.didMoveToWindow()
      pending?.cancel()
      if window != nil {
        page = Self.stackPage(of: self)
        changed(true)
      } else {
        let changed = changed
        pending = Task { [weak self] in
          try? await Task.sleep(for: .seconds(1))
          guard !Task.isCancelled, self?.window == nil, self?.isCovered != true else { return }
          changed(false)
        }
      }
    }

    private var isCovered: Bool {
      guard let page, let stack = page.navigationController else { return false }
      return stack.viewControllers.contains(page) && stack.view.window != nil
    }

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

enum AutoScroll {
  static let key = "smith.autoScroll"
}
