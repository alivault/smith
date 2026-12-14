import SwiftUI

/// What the Changes tab pushes.
enum ChangesRoute: Hashable, Identifiable {
  /// The diff of a file of a list (the work tree, or a commit), with
  /// Previous and Next for the others.
  case diff(DiffSource, index: Int)
  case commit(GitCommit)
  /// The whole history, a page at a time.
  case allHistory

  var id: Self { self }
}

/// The files of a diff page and where their diffs come from.
enum DiffSource: Hashable {
  case workTree([GitFile])
  case commit(hash: String, files: [GitFile])

  var files: [GitFile] {
    switch self {
    case .workTree(let files), .commit(_, let files): files
    }
  }
}

/// The Changes tab, as the web's: the branch line, the changed files of
/// the agent's folder, then its latest commits (History, which folds), read
/// only. "Show All History" pushes the whole history.
struct ChangesView: View {
  let changes: GitChanges
  /// The tab shows: it loads only then (and each minute, so the server
  /// keeps watching the folder, as the web does).
  let visible: Bool
  /// Scroll to History when it loads (`-openTab history`).
  var startAtHistory = false
  let open: (ChangesRoute) -> Void

  /// The commits that the tab shows; the rest are in Show All History.
  static let historyRows = 20

  /// History is open (for all agents).
  @AppStorage("smith.changesHistoryOpen") private var historyOpen = true
  @State private var scrolledToHistory = false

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
            BranchLine(status: status)
          }
        }
        filesSection
        historySection
      }
      .listStyle(.insetGrouped)
      .scrollEdgeEffectStyle(.soft, for: .all)
      .refreshable { await changes.refresh() }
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

  /// The last row of Changes: History's header is right under it (a
  /// List scrolls to rows, not to section headers).
  private static let historyID = "before-history"

  // MARK: Changes

  @ViewBuilder private var filesSection: some View {
    let files = changes.files
    Section {
      if !changes.filesLoaded {
        loadingRow.id(Self.historyID)
      } else if files.isEmpty {
        // One quiet row, so History stays in view.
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
            GitFileRow(file: file, workTree: true)
          }
          .foregroundStyle(.primary)
          .id(index == files.count - 1 ? Self.historyID : file.id)
        }
      }
    } header: {
      FilesHeader(files: changes.filesLoaded ? files : [])
        .accessibilityAddTraits(.isHeader)
    }
  }

  // MARK: History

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
            CommitButton(commit: commit) { open(.commit(commit)) }
          }
          if changes.commits.count > Self.historyRows || changes.hasMoreCommits {
            Button {
              open(.allHistory)
            } label: {
              HStack {
                Text("Show All History")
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

  /// "History", the count of commits, and the fold chevron.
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
}

/// A commit's row: a tap opens it, a long press copies its hash.
private struct CommitButton: View {
  let commit: GitCommit
  let open: () -> Void

  var body: some View {
    Button(action: open) {
      CommitRow(commit: commit)
    }
    .foregroundStyle(.primary)
    .contextMenu {
      Button("Copy Hash", icon: .copy) {
        UIPasteboard.general.string = commit.fullHash.isEmpty ? commit.hash : commit.fullHash
      }
    }
  }
}

/// All the commits of the branch, a page at a time (Show All History).
struct HistoryPage: View {
  let changes: GitChanges
  @State private var route: ChangesRoute?

  var body: some View {
    List {
      if !changes.commitsLoaded {
        SmithSpinner(size: .md).frame(maxWidth: .infinity)
      } else if changes.commits.isEmpty {
        ContentUnavailableView("No Commits", icon: .history, description: Text("This branch has no commits yet."))
          .listRowBackground(Color.clear)
      } else {
        Section {
          ForEach(changes.commits) { commit in
            CommitButton(commit: commit) { route = .commit(commit) }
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
    .refreshable { await changes.refresh() }
    .navigationDestination(item: $route) { route in
      ChangesDestination(changes: changes, route: route)
    }
  }
}

/// The branch, and how far it is ahead of and behind its upstream.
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

/// "3 Changed Files" and the line counts of all of them.
private struct FilesHeader: View {
  let files: [GitFile]

  var body: some View {
    let added = files.reduce(0) { $0 + $1.added }
    let deleted = files.reduce(0) { $0 + $1.deleted }
    HStack {
      Text(files.isEmpty ? "Changes" : files.count == 1 ? "1 Changed File" : "\(files.count) Changed Files")
      Spacer()
      if added > 0 { Text("+\(added)").foregroundStyle(.green) }
      if deleted > 0 { Text("−\(deleted)").foregroundStyle(.red) }
    }
    .monospacedDigit()
    .accessibilityElement(children: .combine)
  }
}

/// A file: its Git status, name, folder, and line counts.
struct GitFileRow: View {
  let file: GitFile
  /// A work-tree file has two status letters (index and work tree); a
  /// commit's file has one.
  let workTree: Bool

  var body: some View {
    HStack(spacing: 10) {
      GitStatusLetters(status: file.status, workTree: workTree)
      VStack(alignment: .leading, spacing: 2) {
        Text(file.name)
          .lineLimit(1)
          .truncationMode(.middle)
        if !file.folder.isEmpty {
          Text(file.folder)
            .font(.caption)
            .foregroundStyle(.secondary)
            .lineLimit(1)
            .truncationMode(.head)
        }
      }
      Spacer(minLength: 8)
      HStack(spacing: 6) {
        if file.added > 0 { Text("+\(file.added)").foregroundStyle(.green) }
        if file.deleted > 0 { Text("−\(file.deleted)").foregroundStyle(.red) }
      }
      .font(.caption.monospacedDigit())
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
}

/// The web's status letters and colors (`gitFileStatusTone`): staged
/// green, not staged orange, untracked blue, a conflict red.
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

  /// For VoiceOver, as the web's tooltips.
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

/// A commit: the author's avatar, the subject, and the short hash, author,
/// and time.
private struct CommitRow: View {
  let commit: GitCommit

  var body: some View {
    HStack(alignment: .top, spacing: 12) {
      AuthorAvatar(name: commit.author, email: commit.email, size: 32)
      VStack(alignment: .leading, spacing: 3) {
        Text(commit.subject)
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

/// A commit author's GitHub avatar, or the initials on the author's color.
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

// MARK: - Pages

/// The page a route pushes.
struct ChangesDestination: View {
  let changes: GitChanges
  let route: ChangesRoute

  var body: some View {
    switch route {
    case .diff(let source, let index): DiffPage(changes: changes, source: source, index: index)
    case .commit(let commit): CommitPage(changes: changes, commit: commit)
    case .allHistory: HistoryPage(changes: changes)
    }
  }
}

/// A commit: its message, its files, then the diff of each file.
struct CommitPage: View {
  let changes: GitChanges
  let commit: GitCommit
  @State private var message: String?
  @State private var files: [GitFile]?
  @State private var error: String?
  @State private var route: ChangesRoute?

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
        Button("Copy Hash", icon: .copy) {
          UIPasteboard.general.string = commit.fullHash.isEmpty ? commit.hash : commit.fullHash
        }
      }
    }
    .navigationDestination(item: $route) { route in
      ChangesDestination(changes: changes, route: route)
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

/// The unified diff of one file, with Previous and Next for the other files
/// of the list.
struct DiffPage: View {
  let changes: GitChanges
  let source: DiffSource
  @State var index: Int
  @State private var rows: [DiffRow]?
  @State private var binary = false
  @State private var error: String?

  var body: some View {
    let files = source.files
    let file = files[min(index, files.count - 1)]
    Group {
      if binary {
        ContentUnavailableView("Binary File", icon: .file, description: Text("This file has no text diff."))
      } else if let error {
        ContentUnavailableView("Could Not Load the Diff", icon: .warning, description: Text(error))
      } else if let rows {
        if rows.isEmpty {
          ContentUnavailableView("No Text Changes", icon: .textFile)
        } else {
          DiffView(rows: rows)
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
        Button("Previous File", icon: .chevronUp) { index -= 1 }
          .disabled(index == 0)
        Button("Next File", icon: .chevronDown) { index += 1 }
          .disabled(index >= files.count - 1)
      }
    }
    .task(id: index) { await load(file) }
  }

  private func load(_ file: GitFile) async {
    rows = nil
    binary = false
    error = nil
    let api = changes.api
    let cwd = changes.cwd
    do {
      switch source {
      case .workTree:
        // The whole old and new text, so the folds open with their lines;
        // the patch for a very large file.
        if (file.sizeBytes ?? 0) <= 1_000_000 {
          let review = try await api.gitReview(cwd: cwd, file: file)
          if review.binary {
            binary = true
            return
          }
          if !review.old.isEmpty || !review.new.isEmpty {
            rows = await Task.detached { DiffBuilder.rows(old: review.old, new: review.new) }.value
            return
          }
        }
        let patch = try await api.gitDiff(cwd: cwd, path: file.path)
        if let value = DiffBuilder.rows(patch: patch) { rows = value } else { binary = true }
      case .commit(let hash, _):
        let patch = try await api.gitCommitDiff(cwd: cwd, commit: hash, file: file)
        if let value = DiffBuilder.rows(patch: patch) { rows = value } else { binary = true }
      }
    } catch is CancellationError {
    } catch {
      self.error = error.localizedDescription
    }
  }
}

/// The lines of a diff: monospaced, with line numbers and green and red
/// backgrounds, in a lazy stack that scrolls both ways (long lines are not
/// wrapped). A fold of unchanged lines opens on a tap when its text is known.
struct DiffView: View {
  let rows: [DiffRow]
  @State private var opened: Set<Int> = []
  @State private var viewWidth: CGFloat = 0
  @ScaledMetric(relativeTo: .footnote) private var fontSize: CGFloat = 13

  /// The longest line, for the width of the rows (their backgrounds go
  /// to the end of the longest one).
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

  /// A line as it shows: tabs as spaces, at most 2,000 characters.
  static func shown(_ text: String) -> String {
    let value = text.replacingOccurrences(of: "\t", with: "    ")
    return value.count > 2000 ? String(value.prefix(2000)) + "…" : value
  }

  var body: some View {
    let font = UIFont.monospacedSystemFont(ofSize: fontSize, weight: .regular)
    let character = ("0" as NSString).size(withAttributes: [.font: font]).width
    let digits = max(2, String(largestNumber).count)
    let gutter = CGFloat(digits) * character + 10
    let lineWidth = gutter * 2 + character * 2 + CGFloat(longest) * character + 16
    let width = max(viewWidth, lineWidth)
    let shown = rows.flatMap { row -> [DiffRow] in
      if case .fold(let id, _, let hidden) = row, opened.contains(id), !hidden.isEmpty {
        return hidden.map(DiffRow.line)
      }
      return [row]
    }
    ScrollView([.vertical, .horizontal]) {
      LazyVStack(alignment: .leading, spacing: 0) {
        ForEach(shown) { row in
          switch row {
          case .line(let line):
            DiffLineRow(line: line, gutter: gutter, marker: character * 2, fontSize: fontSize, width: width)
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
    .accessibilityIdentifier("diff")
  }
}

private struct DiffLineRow: View {
  let line: DiffLine
  let gutter: CGFloat
  let marker: CGFloat
  let fontSize: CGFloat
  /// The longest line's (or the view's) width: the background goes to it.
  let width: CGFloat

  var body: some View {
    HStack(spacing: 0) {
      Text(line.old.map(String.init) ?? "")
        .frame(width: gutter, alignment: .trailing)
        .foregroundStyle(.tertiary)
      Text(line.new.map(String.init) ?? "")
        .frame(width: gutter, alignment: .trailing)
        .foregroundStyle(.tertiary)
      Text(line.kind == .added ? "+" : line.kind == .removed ? "−" : "")
        .frame(width: marker)
        .foregroundStyle(line.kind == .added ? Color.green : line.kind == .removed ? Color.red : Color.secondary)
      Text(DiffView.shown(line.text))
        .fixedSize()
    }
    .font(.system(size: fontSize, design: .monospaced))
    .lineLimit(1)
    .padding(.vertical, 1)
    .frame(width: width, alignment: .leading)
    .background(background)
    .accessibilityElement(children: .ignore)
    .accessibilityLabel(label)
  }

  private var background: Color {
    switch line.kind {
    case .added: Color.green.opacity(0.16)
    case .removed: Color.red.opacity(0.16)
    case .context: .clear
    }
  }

  private var label: String {
    let text = line.text.trimmingCharacters(in: .whitespaces)
    switch line.kind {
    case .added: return "Added, line \(line.new ?? 0): \(text)"
    case .removed: return "Removed, line \(line.old ?? 0): \(text)"
    case .context: return "Line \(line.new ?? 0): \(text)"
    }
  }
}

/// "Show 24 lines" (or, without their text, "24 unchanged lines").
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
