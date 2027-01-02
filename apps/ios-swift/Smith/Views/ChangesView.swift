import SwiftUI

enum ChangesRoute: Hashable, Identifiable {
  case diff(DiffSource, index: Int)
  case commit(GitCommit)
  case allHistory
  case compare(GitCommit, mode: String)

  var id: Self { self }
}

enum DiffSource: Hashable {
  case workTree([GitFile])
  case commit(hash: String, files: [GitFile])

  var files: [GitFile] {
    switch self {
    case .workTree(let files), .commit(_, let files): files
    }
  }
}

struct ChangesView: View {
  let changes: GitChanges
  let visible: Bool
  var startAtHistory = false
  var pullRequest: BranchPullRequest?
  let open: (ChangesRoute) -> Void

  @State private var fileFilter = ""

  static let historyRows = 20

  @AppStorage("smith.changesHistoryOpen") private var historyOpen = true
  @State private var scrolledToHistory = false
  @State private var committing = false
  @State private var showBranches = false
  @State private var failure: GitFailure?
  @State private var discardFile: GitFile?
  @State private var dialogs = CommitDialogs()
  @Environment(ConversationStore.self) private var store: ConversationStore?

  var body: some View {
    Group {
      if changes.notRepository {
        ContentUnavailableView(
          "Not a Git Repository", icon: .notARepository,
          description: Text("\(Format.shortPath(changes.cwd)) is not in a Git repository."))
      } else {
        list
      }
    }
    .task(id: visible) {
      guard visible else { return }
      async let files: Void = changes.loadFiles()
      async let commits: Void = changes.loadCommits()
      _ = await (files, commits)
      while !Task.isCancelled {
        try? await Task.sleep(for: .seconds(60))
        guard !Task.isCancelled else { return }
        await changes.loadStatus()
      }
    }
  }

  private var list: some View {
    ScrollViewReader { proxy in
      List {
        if let error = changes.error {
          Section {
            Label(error, icon: .warning)
              .font(.footnote)
              .foregroundStyle(.orange)
          }
        }
        if let status = changes.status {
          Section {
            Button {
              showBranches = true
            } label: {
              BranchLine(status: status)
            }
            .foregroundStyle(.primary)
            .disabled(changes.busy != nil)
            .accessibilityHint("Switches the branch.")
            .accessibilityIdentifier("branch-line")
            if let pullRequest { pullRequest }
          }
        }
        filesSection
        historySection
      }
      .listStyle(.insetGrouped)
      .pageMargins()
      .scrollEdgeEffectStyle(.soft, for: .all)
      .refreshable { await changes.refresh() }
      .safeAreaInset(edge: .bottom) {
        GitActionBar(changes: changes, commit: { committing = true }, report: { failure = $0 })
      }
      .sheet(isPresented: $committing) {
        CommitSheet(changes: changes)
      }
      .sheet(isPresented: $showBranches) {
        BranchPicker(changes: changes)
      }
      .alert(failure?.title ?? "", isPresented: Binding(get: { failure != nil }, set: { if !$0 { failure = nil } })) {
        Button("OK") {}
      } message: {
        Text(failure?.message ?? "")
      }
      .commitDialogs($dialogs, changes: changes)
      .gitNotice(changes)
      .onChange(of: changes.commitsLoaded && changes.filesLoaded, initial: true) { _, loaded in
        guard startAtHistory, loaded, !scrolledToHistory else { return }
        scrolledToHistory = true
        historyOpen = true
        Task { @MainActor in
          try? await Task.sleep(for: .milliseconds(200))
          withAnimation { proxy.scrollTo(Self.historyID, anchor: .top) }
        }
      }
    }
  }

  private static let historyID = "before-history"

  @ViewBuilder private var filesSection: some View {
    let files = fileFilter.isEmpty ? changes.files : changes.files.filter { $0.path.localizedCaseInsensitiveContains(fileFilter) }
    Section {
      if changes.files.count > 5 || !fileFilter.isEmpty {
        TextField("Filter changed files", text: $fileFilter)
          .textInputAutocapitalization(.never).autocorrectionDisabled()
      }
      if !changes.filesLoaded {
        loadingRow.id(Self.historyID)
      } else if files.isEmpty && !fileFilter.isEmpty {
        ContentUnavailableView.search(text: fileFilter).id(Self.historyID)
      } else if files.isEmpty {
        Label("No Changes", icon: .noChanges)
          .foregroundStyle(.secondary)
          .accessibilityHint("The files match the last commit.")
          .accessibilityIdentifier("no-changes")
          .id(Self.historyID)
      } else {
        ForEach(Array(files.enumerated()), id: \.element.id) { index, file in
          Button {
            open(.diff(.workTree(files), index: index))
          } label: {
            GitFileRow(file: file, workTree: true, busy: busyText(file))
          }
          .foregroundStyle(.primary)
          .swipeActions(edge: .leading) {
            if file.canStage {
              Button("Stage", icon: .stage) { stage(file, "stage") }
                .tint(.green)
            } else if file.canUnstage {
              Button("Unstage", icon: .unstage) { stage(file, "unstage") }
                .tint(.orange)
            }
          }
          .swipeActions(edge: .trailing) {
            Button("Discard", icon: .discard) { discardFile = file }
              .tint(.red)
          }
          .contextMenu {
            fileMenu(file)
          }
          .confirmationDialog(
            "Discard changes to \(file.name)?",
            isPresented: Binding(get: { discardFile == file }, set: { if !$0 { discardFile = nil } }),
            titleVisibility: .visible
          ) {
            Button("Discard Changes", role: .destructive) { discard(file) }
            Button("Cancel", role: .cancel) {}
          } message: {
            Text(
              file.status.hasPrefix("??")
                ? "This deletes the untracked file. This cannot be undone from Smith."
                : "This restores the file to its last commit. This cannot be undone from Smith.")
          }
          .id(index == files.count - 1 ? Self.historyID : file.id)
        }
      }
    } header: {
      FilesHeader(files: changes.filesLoaded ? files : [])
        .accessibilityAddTraits(.isHeader)
    }
  }

  @ViewBuilder private var historySection: some View {
    Section {
      if historyOpen {
        if !changes.commitsLoaded {
          loadingRow
        } else if changes.commits.isEmpty {
          Text("This branch has no commits yet.")
            .foregroundStyle(.secondary)
        } else {
          ForEach(changes.commits.prefix(Self.historyRows)) { commit in
            CommitButton(changes: changes, commit: commit, open: open, dialogs: $dialogs)
          }
          do {
            let more = changes.commits.count > Self.historyRows || changes.hasMoreCommits
            Button {
              open(.allHistory)
            } label: {
              HStack {
                Text(more ? "Show All History" : "Search History")
                Spacer()
                Image(icon: .chevronRight)
                  .font(.footnote.weight(.semibold))
                  .foregroundStyle(.tertiary)
                  .accessibilityHidden(true)
              }
              .contentShape(.rect)
            }
            .foregroundStyle(.tint)
            .accessibilityIdentifier("show-all-history")
          }
        }
      }
    } header: {
      historyHeader
    }
  }

  private var historyHeader: some View {
    let count = changes.commits.count
    let countText: String? =
      changes.commitsLoaded ? (changes.hasMoreCommits ? "\(count)+" : "\(count)") : nil
    return Button {
      withAnimation(.snappy(duration: 0.25)) { historyOpen.toggle() }
    } label: {
      HStack(spacing: 6) {
        Text("History")
        Spacer(minLength: 8)
        if let countText {
          Text(countText).monospacedDigit().foregroundStyle(.secondary)
        }
        Image(icon: .chevronDown)
          .font(.footnote.weight(.semibold))
          .foregroundStyle(.secondary)
          .rotationEffect(.degrees(historyOpen ? 0 : -90))
      }
      .contentShape(.rect)
    }
    .buttonStyle(.plain)
    .accessibilityElement(children: .ignore)
    .accessibilityLabel("History")
    .accessibilityValue(
      [
        countText.map { _ in count == 1 ? "1 commit" : "\(count)\(changes.hasMoreCommits ? " or more" : "") commits" },
        historyOpen ? "expanded" : "collapsed",
      ].compactMap { $0 }.joined(separator: ", "))
    .accessibilityAddTraits([.isHeader, .isButton])
    .accessibilityIdentifier("history-header")
  }

  private var loadingRow: some View {
    SmithSpinner(size: .md)
      .frame(maxWidth: .infinity)
      .listRowBackground(Color.clear)
  }

  @ViewBuilder private func fileMenu(_ file: GitFile) -> some View {
    let disabled = changes.busy != nil
    if let store {
      Button("Open File", icon: .file) { store.fileToShow = FileTarget(path: file.path) }
    }
    Button("Copy Path", icon: .copy) { UIPasteboard.general.string = file.path }
    Divider()
    Button("Stage Changes", icon: .stage) { stage(file, "stage") }
      .disabled(disabled || !file.canStage)
    Button("Unstage Changes", icon: .unstage) { stage(file, "unstage") }
      .disabled(disabled || !file.canUnstage)
    Button("Discard Changes…", icon: .discard, role: .destructive) { discardFile = file }
      .disabled(disabled)
  }

  private func busyText(_ file: GitFile) -> String? {
    guard let busy = changes.busy, busy.hasSuffix(":\(file.path)") else { return nil }
    return GitNoticeBanner.busyText(busy)
  }

  private func stage(_ file: GitFile, _ action: String) {
    Task {
      let failed = await changes.run(
        "\(action):\(file.path)", failure: action == "unstage" ? "Failed to unstage changes" : "Failed to stage changes"
      ) {
        try await changes.api.gitStage(cwd: changes.cwd, action: action, file: file)
        return GitNotice(title: action == "unstage" ? "Unstaged changes" : "Staged changes", detail: file.path)
      }
      if let failed { failure = failed }
    }
  }

  private func discard(_ file: GitFile) {
    Task {
      let failed = await changes.run("discard:\(file.path)", failure: "Failed to discard changes") {
        try await changes.api.gitDiscard(cwd: changes.cwd, file: file)
        return GitNotice(title: "Discarded changes", detail: file.path)
      }
      if let failed { failure = failed }
    }
  }
}

private struct CommitButton: View {
  let changes: GitChanges
  let commit: GitCommit
  let open: (ChangesRoute) -> Void
  @Binding var dialogs: CommitDialogs
  var highlight = ""

  var body: some View {
    Button {
      open(.commit(commit))
    } label: {
      CommitRow(commit: commit, highlight: highlight)
    }
    .foregroundStyle(.primary)
    .contextMenu {
      CommitActionsMenu(changes: changes, commit: commit, showViewDiff: false, open: open, dialogs: $dialogs)
    }
  }
}

struct HistoryPage: View {
  @Environment(ConversationStore.self) private var store: ConversationStore?
  @Environment(\.addSourceComment) private var addComment
  let changes: GitChanges
  @State private var route: ChangesRoute?
  @State private var dialogs = CommitDialogs()
  @State private var query = ""
  @State private var mode: GitSearchMode = .message
  @State private var results: [GitCommit]?
  @State private var resultsMore = false
  @State private var resultsTotal: Int?
  @State private var resultsLimit = GitChanges.pageSize
  @State private var searchError: String?

  static let maxQuery = 200

  private var trimmed: String {
    String(query.trimmingCharacters(in: .whitespaces).prefix(Self.maxQuery))
  }

  var body: some View {
    List {
      if !trimmed.isEmpty {
        searchResults
      } else if !changes.commitsLoaded {
        SmithSpinner(size: .md).frame(maxWidth: .infinity)
      } else if changes.commits.isEmpty {
        ContentUnavailableView("No Commits", icon: .history, description: Text("This branch has no commits yet."))
          .listRowBackground(Color.clear)
      } else {
        Section {
          ForEach(changes.commits) { commit in
            CommitButton(changes: changes, commit: commit, open: { route = $0 }, dialogs: $dialogs)
          }
          if changes.hasMoreCommits {
            SmithSpinner(size: .md, label: "Loading more commits")
              .frame(maxWidth: .infinity)
              .task { await changes.loadMoreCommits() }
          }
        }
      }
    }
    .listStyle(.insetGrouped)
    .navigationTitle("History")
    .navigationBarTitleDisplayMode(.inline)
    .searchable(text: $query, placement: .navigationBarDrawer(displayMode: .always), prompt: mode.prompt)
    .searchScopes($mode) {
      ForEach(GitSearchMode.allCases) { Text($0.title).tag($0) }
    }
    .autocorrectionDisabled()
    .textInputAutocapitalization(.never)
    .refreshable { await changes.refresh() }
    .commitDialogs($dialogs, changes: changes)
    .gitNotice(changes)
    .navigationDestination(item: $route) { route in
      ChangesDestination(changes: changes, route: route)
        .environment(store)
        .environment(\.addSourceComment, addComment)
    }
    .task(id: "\(mode.rawValue):\(trimmed):\(resultsLimit)") {
      guard !trimmed.isEmpty else {
        results = nil
        return
      }
      try? await Task.sleep(for: .milliseconds(250))
      guard !Task.isCancelled else { return }
      await search()
    }
    .onChange(of: "\(mode.rawValue):\(trimmed)") {
      resultsLimit = GitChanges.pageSize
      results = nil
      resultsMore = false
      searchError = nil
    }
  }

  @ViewBuilder private var searchResults: some View {
    if let searchError {
      Label(searchError, icon: .warning).foregroundStyle(.orange)
      Button("Retry") { Task { await search() } }
    } else if let results {
      if results.isEmpty {
        ContentUnavailableView.search(text: trimmed)
          .listRowBackground(Color.clear)
      } else {
        Section {
          ForEach(results) { commit in
            CommitButton(
              changes: changes, commit: commit, open: { route = $0 }, dialogs: $dialogs,
              highlight: mode == .message ? trimmed : "")
          }
          if resultsMore {
            Button("Load More Matches") { resultsLimit += GitChanges.pageSize }
              .disabled(searching)
              .overlay(alignment: .trailing) { if searching { SmithSpinner(size: .md) } }
          }
        } header: {
          let count = resultsTotal ?? results.count
          Text(count == 1 ? "1 match" : "\(count.formatted()) matches")
        }
      }
    } else {
      SmithSpinner(size: .md, label: "Searching").frame(maxWidth: .infinity)
    }
  }

  @State private var searching = false

  private func search() async {
    let request = "\(mode.rawValue):\(trimmed):\(resultsLimit)"
    searching = true
    defer { if !Task.isCancelled { searching = false } }
    do {
      let found = try await changes.api.gitSearchCommits(
        cwd: changes.cwd, mode: mode, query: trimmed, limit: resultsLimit)
      guard !Task.isCancelled, request == "\(mode.rawValue):\(trimmed):\(resultsLimit)" else { return }
      results = found.commits
      resultsMore = found.hasMore
      resultsTotal = found.total
      searchError = nil
    } catch is CancellationError {
    } catch {
      guard !Task.isCancelled, request == "\(mode.rawValue):\(trimmed):\(resultsLimit)" else { return }
      searchError = (error as? APIError)?.message ?? error.localizedDescription
    }
  }
}

private struct BranchLine: View {
  let status: GitStatus

  var body: some View {
    HStack(spacing: 10) {
      Image(icon: .branch)
        .foregroundStyle(.secondary)
      Text(status.name)
        .lineLimit(1)
        .truncationMode(.middle)
      Spacer(minLength: 8)
      if status.ahead > 0 {
        Text("↑\(status.ahead)").monospacedDigit().foregroundStyle(.orange)
      }
      if status.behind > 0 {
        Text("↓\(status.behind)").monospacedDigit().foregroundStyle(.orange)
      }
    }
    .accessibilityElement(children: .ignore)
    .accessibilityLabel("Branch \(status.name)")
    .accessibilityValue(
      [
        status.ahead > 0 ? "\(status.ahead) ahead" : nil,
        status.behind > 0 ? "\(status.behind) behind" : nil,
      ].compactMap { $0 }.joined(separator: ", "))
  }
}

private struct FilesHeader: View {
  let files: [GitFile]

  var body: some View {
    let added = files.reduce(0) { $0 + $1.added }
    let deleted = files.reduce(0) { $0 + $1.deleted }
    ViewThatFits(in: .horizontal) {
      HStack {
        title.fixedSize()
        Spacer()
        counts(added, deleted)
      }
      VStack(alignment: .leading, spacing: 2) {
        title
        HStack { counts(added, deleted) }
      }
    }
    .monospacedDigit()
    .accessibilityElement(children: .combine)
  }

  private var title: Text {
    Text(files.isEmpty ? "Changes" : files.count == 1 ? "1 Changed File" : "\(files.count) Changed Files")
  }

  @ViewBuilder private func counts(_ added: Int, _ deleted: Int) -> some View {
    if added > 0 { Text("+\(added)").foregroundStyle(.green) }
    if deleted > 0 { Text("−\(deleted)").foregroundStyle(.red) }
  }
}

struct GitFileRow: View {
  let file: GitFile
  let workTree: Bool
  var busy: String?

  @Environment(\.dynamicTypeSize) private var typeSize

  var body: some View {
    let large = typeSize.isAccessibilitySize
    HStack(alignment: large ? .firstTextBaseline : .center, spacing: 10) {
      GitStatusLetters(status: file.status, workTree: workTree)
      VStack(alignment: .leading, spacing: 2) {
        Text(file.previousPath.map { "\($0) → \(file.name)" } ?? file.name)
          .lineLimit(large ? 3 : 1)
          .truncationMode(.middle)
        if !file.folder.isEmpty {
          Text(file.folder)
            .font(.caption)
            .foregroundStyle(.secondary)
            .lineLimit(large ? 2 : 1)
            .truncationMode(.head)
        }
        if large { counts }
      }
      Spacer(minLength: 8)
      if !large { counts }
    }
    .contentShape(.rect)
    .accessibilityElement(children: .ignore)
    .accessibilityLabel(file.name)
    .accessibilityValue(
      [
        GitStatusLetters.description(file.status, workTree: workTree),
        file.added > 0 ? "\(file.added) added" : nil,
        file.deleted > 0 ? "\(file.deleted) removed" : nil,
        file.folder.isEmpty ? nil : "in \(file.folder)",
      ].compactMap { $0 }.joined(separator: ", "))
    .accessibilityAddTraits(.isButton)
  }

  @ViewBuilder private var counts: some View {
    if let busy {
      SmithSpinner(size: .md, label: busy)
    } else {
      HStack(spacing: 6) {
        if file.added > 0 { Text("+\(file.added)").foregroundStyle(.green) }
        if file.deleted > 0 { Text("−\(file.deleted)").foregroundStyle(.red) }
      }
      .font(.caption.monospacedDigit())
    }
  }
}

struct GitStatusLetters: View {
  let status: String
  let workTree: Bool

  var body: some View {
    let characters = Array(status.padding(toLength: 2, withPad: " ", startingAt: 0).prefix(2))
    HStack(spacing: 0) {
      if workTree {
        Text(String(characters[0])).foregroundStyle(Self.color(characters[0], index: true))
        Text(String(characters[1])).foregroundStyle(Self.color(characters[1], index: false))
      } else {
        Text(String(characters[0])).foregroundStyle(Self.color(characters[0], index: true))
      }
    }
    .font(.body.monospaced().weight(.semibold))
    .frame(minWidth: 22, alignment: .leading)
  }

  static func color(_ character: Character, index: Bool) -> Color {
    switch character {
    case " ": .secondary
    case "?": .blue
    case "U", "!": .red
    default: index ? .green : .orange
    }
  }

  static func description(_ status: String, workTree: Bool) -> String {
    let characters = Array(status.padding(toLength: 2, withPad: " ", startingAt: 0).prefix(2))
    if !workTree {
      switch characters[0] {
      case "A": return "Added"
      case "D": return "Deleted"
      case "R": return "Renamed"
      case "C": return "Copied"
      case "T": return "Type changed"
      default: return "Modified"
      }
    }
    if characters[0] == "?" { return "Untracked" }
    if characters.contains("U") || status.hasPrefix("AA") || status.hasPrefix("DD") { return "Conflict" }
    let names: [Character: String] = [
      "A": "added", "C": "copied", "D": "deleted", "M": "modified", "R": "renamed", "T": "type changed",
    ]
    var parts: [String] = []
    if let staged = names[characters[0]] { parts.append("\(staged.capitalized), staged") }
    if let unstaged = names[characters[1]] { parts.append("\(unstaged.capitalized), not staged") }
    return parts.joined(separator: "; ")
  }
}

private struct CommitRow: View {
  let commit: GitCommit
  var highlight = ""

  var body: some View {
    HStack(alignment: .top, spacing: 12) {
      AuthorAvatar(name: commit.author, email: commit.email, size: 32)
      VStack(alignment: .leading, spacing: 3) {
        Text(Self.marked(commit.subject, highlight))
          .lineLimit(2)
        HStack(spacing: 6) {
          Text(commit.hash).monospaced()
          if !commit.author.isEmpty { Text(commit.author).lineLimit(1) }
          Spacer(minLength: 4)
          Text(commit.compactDate).monospacedDigit()
        }
        .font(.caption)
        .foregroundStyle(.secondary)
      }
    }
    .contentShape(.rect)
    .accessibilityElement(children: .ignore)
    .accessibilityLabel(commit.subject)
    .accessibilityValue(
      [commit.author, commit.relativeDate, "commit \(commit.hash)"].filter { !$0.isEmpty }.joined(separator: ", "))
    .accessibilityAddTraits(.isButton)
  }
}

extension CommitRow {
  static func marked(_ text: String, _ query: String) -> AttributedString {
    var value = AttributedString(text)
    let needle = query.trimmingCharacters(in: .whitespaces)
    guard !needle.isEmpty else { return value }
    var start = value.startIndex
    while let range = value[start...].range(of: needle, options: .caseInsensitive) {
      value[range].inlinePresentationIntent = .stronglyEmphasized
      value[range].foregroundColor = .accentColor
      start = range.upperBound
    }
    return value
  }
}

struct AuthorAvatar: View {
  let name: String
  let email: String
  let size: CGFloat

  var body: some View {
    let rgb = GitAuthor.color(name: name, email: email)
    let color = Color(
      red: Double((rgb >> 16) & 0xff) / 255, green: Double((rgb >> 8) & 0xff) / 255, blue: Double(rgb & 0xff) / 255)
    ZStack {
      Circle().fill(color)
      Text(GitAuthor.initials(name: name, email: email))
        .font(.system(size: size * 0.4, weight: .semibold))
        .foregroundStyle(.white)
      if let url = GitAuthor.avatarURL(email: email, size: Int(size * 3)) {
        AsyncImage(url: url) { image in
          image.resizable().scaledToFill()
        } placeholder: {
          Color.clear
        }
      }
    }
    .frame(width: size, height: size)
    .clipShape(.circle)
    .accessibilityHidden(true)
  }
}

struct ChangesDestination: View {
  let changes: GitChanges
  let route: ChangesRoute

  var body: some View {
    switch route {
    case .diff(let source, let index): DiffPage(changes: changes, source: source, index: index)
    case .commit(let commit): CommitPage(changes: changes, commit: commit)
    case .allHistory: HistoryPage(changes: changes)
    case .compare(let commit, let mode): ComparePage(changes: changes, commit: commit, mode: mode)
    }
  }
}

struct CommitPage: View {
  @Environment(ConversationStore.self) private var store: ConversationStore?
  @Environment(\.addSourceComment) private var addComment
  let changes: GitChanges
  let commit: GitCommit
  @State private var message: String?
  @State private var files: [GitFile]?
  @State private var error: String?
  @State private var route: ChangesRoute?
  @State private var dialogs = CommitDialogs()

  var body: some View {
    List {
      Section {
        HStack(spacing: 12) {
          AuthorAvatar(name: commit.author, email: commit.email, size: 40)
          VStack(alignment: .leading, spacing: 2) {
            Text(commit.author.isEmpty ? "Unknown author" : commit.author)
              .font(.headline)
            Text(commit.date.map { $0.formatted(date: .abbreviated, time: .shortened) } ?? commit.relativeDate)
              .font(.subheadline)
              .foregroundStyle(.secondary)
          }
        }
        .accessibilityElement(children: .combine)
        Text(message ?? commit.subject)
          .textSelection(.enabled)
      }
      if let error {
        Section {
          Label(error, icon: .warning)
            .font(.footnote)
            .foregroundStyle(.orange)
        }
      }
      if let files {
        Section {
          ForEach(Array(files.enumerated()), id: \.element.id) { index, file in
            Button {
              route = .diff(.commit(hash: commit.fullHash.isEmpty ? commit.hash : commit.fullHash, files: files), index: index)
            } label: {
              GitFileRow(file: file, workTree: false)
            }
            .foregroundStyle(.primary)
          }
        } header: {
          FilesHeader(files: files)
        }
      } else if error == nil {
        Section {
          SmithSpinner(size: .md).frame(maxWidth: .infinity)
        }
      }
    }
    .listStyle(.insetGrouped)
    .scrollEdgeEffectStyle(.soft, for: .all)
    .navigationTitle(commit.hash)
    .navigationBarTitleDisplayMode(.inline)
    .toolbar {
      ToolbarItem(placement: .primaryAction) {
        Menu {
          CommitActionsMenu(changes: changes, commit: commit, showViewDiff: false, open: { route = $0 }, dialogs: $dialogs)
        } label: {
          Label("Commit Actions", icon: .more)
        }
        .accessibilityIdentifier("commit-actions")
      }
    }
    .commitDialogs($dialogs, changes: changes)
    .gitNotice(changes)
    .navigationDestination(item: $route) { route in
      ChangesDestination(changes: changes, route: route)
        .environment(store)
        .environment(\.addSourceComment, addComment)
    }
    .task {
      let hash = commit.fullHash.isEmpty ? commit.hash : commit.fullHash
      do {
        async let body = changes.api.gitCommitMessage(cwd: changes.cwd, commit: hash)
        async let list = changes.api.gitCommitFiles(cwd: changes.cwd, commit: hash)
        let (text, items) = try await (body, list)
        message = text.trimmingCharacters(in: .whitespacesAndNewlines)
        files = items
      } catch {
        self.error = error.localizedDescription
      }
    }
  }
}

struct DiffPage: View {
  let changes: GitChanges
  let source: DiffSource
  @State var index: Int
  @State private var rows: [DiffRow]?
  @State private var loadedPath: String?
  @State private var binary = false
  @State private var refresh = 0

  private var revision: String {
    switch source {
    case .workTree: "working tree changes"
    case .commit(let hash, _): String(hash.prefix(8))
    }
  }
  @State private var error: String?

  var body: some View {
    let files = source.files
    let file = files[min(index, files.count - 1)]
    Group {
      if binary {
        ContentUnavailableView("Binary File", icon: .file, description: Text("This file has no text diff."))
      } else if let error {
        ContentUnavailableView("Could Not Load the Diff", icon: .warning, description: Text(error))
      } else if let rows, loadedPath == file.path {
        if rows.isEmpty {
          ContentUnavailableView("No Text Changes", icon: .textFile)
        } else {
          DiffView(rows: rows, path: file.path, revision: revision)
            .id(file.path)
        }
      } else {
        SmithLoader()
      }
    }
    .navigationTitle(file.name)
    .navigationSubtitle(file.folder)
    .navigationBarTitleDisplayMode(.inline)
    .toolbar {
      ToolbarItemGroup(placement: .primaryAction) {
        Menu {
          Button("Reload", systemImage: "arrow.clockwise") { refresh += 1 }
          Button("Copy Path", icon: .copy) { UIPasteboard.general.string = file.path }
          Picker("File", selection: $index) {
            ForEach(Array(files.enumerated()), id: \.element.id) { i, item in
              Text(item.path).tag(i)
            }
          }
        } label: { Label("Files", icon: .filesTab) }
        Button("Previous File", icon: .chevronUp) { index -= 1 }
          .disabled(index == 0)
        Button("Next File", icon: .chevronDown) { index += 1 }
          .disabled(index >= files.count - 1)
      }
    }
    .task(id: [index, refresh]) { await load(file) }
  }

  private func load(_ file: GitFile) async {
    rows = nil
    loadedPath = file.path
    binary = false
    error = nil
    let api = changes.api
    let cwd = changes.cwd
    do {
      switch source {
      case .workTree:
        if (file.sizeBytes ?? 0) <= 1_000_000 {
          let review = try await api.gitReview(cwd: cwd, file: file)
          try Task.checkCancellation()
          if review.binary {
            binary = true
            return
          }
          if !review.old.isEmpty || !review.new.isEmpty {
            let value = await Task.detached { DiffBuilder.rows(old: review.old, new: review.new) }.value
            try Task.checkCancellation()
            rows = value
            return
          }
        }
        let patch = try await api.gitDiff(cwd: cwd, path: file.path)
        try Task.checkCancellation()
        if let value = DiffBuilder.rows(patch: patch) { rows = value } else { binary = true }
      case .commit(let hash, _):
        let patch = try await api.gitCommitDiff(cwd: cwd, commit: hash, file: file)
        try Task.checkCancellation()
        if let value = DiffBuilder.rows(patch: patch) { rows = value } else { binary = true }
      }
    } catch is CancellationError {
    } catch {
      if !Task.isCancelled { self.error = error.localizedDescription }
    }
  }
}

struct DiffView: View {
  let rows: [DiffRow]
  let path: String
  let revision: String
  @AppStorage("smith.diffSplit") private var split = false
  @State private var finding = false
  @State private var match: String?
  @State private var opened: Set<Int> = []
  @State private var viewWidth: CGFloat = 0
  @ScaledMetric(relativeTo: .footnote) private var fontSize: CGFloat = 13

  private var longest: Int {
    rows.reduce(0) { result, row in
      switch row {
      case .line(let line): max(result, Self.shown(line.text).count)
      case .fold(_, _, let hidden): hidden.reduce(result) { max($0, Self.shown($1.text).count) }
      }
    }
  }

  private var largestNumber: Int {
    rows.reduce(0) { result, row in
      switch row {
      case .line(let line): max(result, line.old ?? 0, line.new ?? 0)
      case .fold(_, _, let hidden): hidden.reduce(result) { max($0, $1.old ?? 0, $1.new ?? 0) }
      }
    }
  }

  static func shown(_ text: String) -> String {
    let value = text.replacingOccurrences(of: "\t", with: "    ")
    return value.count > 2000 ? String(value.prefix(2000)) + "…" : value
  }

  var body: some View {
    let font = UIFont.monospacedSystemFont(ofSize: fontSize, weight: .regular)
    let character = ("0" as NSString).size(withAttributes: [.font: font]).width
    let digits = max(2, String(largestNumber).count)
    let gutter = CGFloat(digits) * character + 10
    let lineWidth = split ? 0 : gutter * 2 + character * 2 + CGFloat(longest) * character + 16
    let width = split ? max(viewWidth, 2 * gutter + 260) : max(viewWidth, lineWidth)
    let shown = rows.flatMap { row -> [DiffRow] in
      if case .fold(let id, _, let hidden) = row, (finding || opened.contains(id)), !hidden.isEmpty {
        return hidden.map(DiffRow.line)
      }
      return [row]
    }
    let layout = ReviewRow.layout(shown, split: split)
    ScrollViewReader { proxy in
      ScrollView([.vertical, .horizontal]) {
        LazyVStack(alignment: .leading, spacing: 0) {
          ForEach(layout) { pair in
            switch pair.row {
            case .line(let line):
              HStack(alignment: .top, spacing: 0) {
                if split {
                  if line.kind == .added { Color.clear.frame(width: width / 2, height: 1) }
                  else { cell(line, pair.other, gutter, character, true).frame(width: width / 2) }
                  if line.kind != .removed {
                    cell(line, pair.other, gutter, character, false).frame(width: width / 2)
                  } else if let other = pair.other {
                    cell(other, line, gutter, character, false).frame(width: width / 2)
                  }
                } else {
                  cell(line, pair.other, gutter, character, false)
                }
              }
              .font(.system(size: fontSize, design: .monospaced))
              .frame(width: width, alignment: .leading)
              .background(pair.id == match ? Color.yellow.opacity(0.3) : .clear)
              .id(pair.id)
            case .fold(let id, let count, let hidden):
              FoldRow(count: count, canOpen: !hidden.isEmpty) {
                withAnimation(.snappy(duration: 0.2)) { _ = opened.insert(id) }
              }
              .frame(width: viewWidth > 0 ? viewWidth : nil)
            }
          }
        }
        .padding(.vertical, 8)
      }
      .scrollEdgeEffectStyle(.soft, for: .all)
      .onGeometryChange(for: CGFloat.self) { $0.size.width } action: { viewWidth = $0 }
      .onChange(of: match) { _, id in
        if let id { proxy.scrollTo(id, anchor: UnitPoint(x: 0, y: 0.3)) }
      }
      .safeAreaInset(edge: .top) {
        if finding {
          SourceFind(selection: $match) { query in
            layout.compactMap { $0.matches(query, split: split) ? $0.id : nil }
          } close: {
            if let match {
              for case .fold(let id, _, let hidden) in rows where hidden.contains(where: { DiffRow.line($0).id == match }) {
                opened.insert(id)
              }
            }
            finding = false
          }
        } else {
          HStack {
            Picker("Diff Style", selection: $split) {
              Text("Unified").tag(false)
              Text("Split").tag(true)
            }
            .pickerStyle(.segmented)
            Button("Find", icon: .search) { finding = true }
              .labelStyle(.iconOnly).buttonStyle(.bordered).keyboardShortcut("f")
          }
          .padding(8).background(.bar)
        }
      }
      .accessibilityIdentifier("diff")
    }
  }

  private func cell(_ line: DiffLine, _ other: DiffLine?, _ gutter: CGFloat, _ character: CGFloat, _ left: Bool) -> some View {
    ReviewLine(line: line, other: other, path: path, revision: revision, gutter: gutter,
      marker: character * 2, split: split, left: left)
  }
}

private struct FoldRow: View {
  let count: Int
  let canOpen: Bool
  let open: () -> Void

  var body: some View {
    Group {
      if canOpen {
        Button(action: open) {
          Label(count == 1 ? "Show 1 line" : "Show \(count) lines", icon: .showLines)
            .frame(maxWidth: .infinity)
        }
        .buttonStyle(.borderless)
      } else {
        Text(count == 1 ? "1 unchanged line" : "\(count) unchanged lines")
          .frame(maxWidth: .infinity)
          .foregroundStyle(.secondary)
      }
    }
    .font(.footnote)
    .padding(.vertical, 8)
    .background(Color(.secondarySystemFill))
  }
}
