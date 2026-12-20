import SwiftUI

// The web's git actions on iOS: the toolbar's Commit, Fetch, Pull, Push
// and Force Push (`right-sidebar-git-toolbar.tsx`), the commit dialog
// (`…-git-commit-dialog.tsx`), the branch dialog (`…-git-branch-dialog.tsx`),
// the review's bulk actions (`…-git-review.tsx`), and the commit actions of
// History (`…-git-commits.tsx`). The texts are the web's.

// MARK: - The action bar

/// The icon and the title, or only the icon (the title stays for
/// VoiceOver).
private struct IconOrTitle: LabelStyle {
  let iconOnly: Bool
  func makeBody(configuration: Configuration) -> some View {
    if iconOnly {
      configuration.icon
    } else {
      Label { configuration.title } icon: { configuration.icon }
    }
  }
}

/// Commit…, Fetch, Pull, Push, Force Push, and the bulk actions, in glass buttons
/// over the bottom of the Changes tab. Each shows when the web shows it.
struct GitActionBar: View {
  let changes: GitChanges
  let commit: () -> Void
  let report: (GitFailure) -> Void
  @State private var confirm: BulkConfirm?

  enum BulkConfirm: String, Identifiable {
    case discardAll, nuke, forcePush
    var id: Self { self }
  }

  var body: some View {
    let showMore = !changes.files.isEmpty
    if changes.status != nil || showMore {
      // As the web's narrow toolbar: the names, or else only the icons
      // (the names stay for VoiceOver).
      ViewThatFits(in: .horizontal) {
        bar(compact: false, showMore: showMore)
        bar(compact: true, showMore: showMore)
        bar(compact: true, iconCommit: true, showMore: showMore)
        ScrollView(.horizontal) {
          bar(compact: true, iconCommit: true, showMore: showMore)
        }
      }
      // As the system's tab bar, it grows only so far; a larger size
      // would push it past the screen.
      .dynamicTypeSize(...DynamicTypeSize.accessibility1)
      .padding(.horizontal, 16)
      .padding(.bottom, 8)
      .confirmationDialog(title(confirm), isPresented: Binding(get: { confirm != nil }, set: { if !$0 { confirm = nil } }), titleVisibility: .visible, presenting: confirm) { kind in
        switch kind {
        case .discardAll:
          Button("Discard All", role: .destructive) { bulk("discard-all") }
        case .nuke:
          Button("Nuke Working Tree", role: .destructive) { bulk("nuke-working-tree") }
        case .forcePush:
          Button("Force Push", role: .destructive) { Task { await push(force: true) } }
        }
        Button("Cancel", role: .cancel) {}
      } message: { kind in
        Text(message(kind))
      }
    }
  }

  private func bar(compact: Bool, iconCommit: Bool = false, showMore: Bool) -> some View {
    GlassEffectContainer(spacing: 8) {
      HStack(spacing: 8) {
        if changes.hasChanges {
          Button(action: commit) {
            Label("Commit…", icon: .commit)
              .labelStyle(IconOrTitle(iconOnly: iconCommit))
              .lineLimit(1)
              .fixedSize()
              .frame(minHeight: 30)
          }
          .buttonStyle(.glassProminent)
          .disabled(changes.busy != nil)
          .accessibilityIdentifier("git-commit")
        }
        remote("Fetch", icon: .fetch, key: "fetch", compact: compact) { await fetch() }
        if changes.canPull {
          remote("Pull", icon: .pull, key: "pull", compact: compact) { await pull() }
        }
        if changes.canPush {
          remote("Push", icon: .push, key: "push", compact: compact) { await push(force: false) }
        }
        if changes.hasDiverged {
          remote("Force Push", icon: .forcePush, key: "force-push", compact: compact) { confirm = .forcePush }
        }
        if showMore { moreMenu }
      }
      .fixedSize()
    }
  }

  private func remote(
    _ title: String, icon: Icon, key: String, compact: Bool, action: @escaping () async -> Void
  ) -> some View {
    Button {
      Task { await action() }
    } label: {
      HStack(spacing: 6) {
        if changes.isBusy(key) {
          SmithSpinner(size: .sm, label: title)
        } else {
          Image(icon: icon)
        }
        if !compact { Text(title).lineLimit(1) }
      }
      .fixedSize()
      .frame(minWidth: 30, minHeight: 30)
    }
    .buttonStyle(.glass)
    .disabled(changes.busy != nil)
    .accessibilityLabel(title)
    .accessibilityIdentifier("git-\(key)")
  }

  /// The review's "Diff actions" menu.
  private var moreMenu: some View {
    Menu {
      Button("Stage All", icon: .stage) { bulk("stage-all") }
        .disabled(!changes.files.contains(where: \.canStage))
      Button("Unstage All", icon: .unstage) { bulk("unstage-all") }
        .disabled(!changes.files.contains(where: \.canUnstage))
      Divider()
      Button("Discard All…", icon: .discard, role: .destructive) { confirm = .discardAll }
      Button("Nuke Working Tree…", icon: .delete, role: .destructive) { confirm = .nuke }
    } label: {
      Group {
        if let busy = changes.busy, busy.hasSuffix("-all") || busy == "nuke-working-tree" {
          SmithSpinner(size: .sm, label: "Working")
        } else {
          Image(icon: .more)
        }
      }
      .frame(minWidth: 30, minHeight: 30)
    }
    .buttonStyle(.glass)
    .disabled(changes.busy != nil)
    .accessibilityLabel("Diff Actions")
    .accessibilityIdentifier("git-more")
  }

  private func title(_ kind: BulkConfirm?) -> String {
    switch kind {
    case .discardAll: "Discard all changes?"
    case .nuke: "Nuke working tree?"
    case .forcePush: "Force push?"
    case nil: ""
    }
  }

  private func message(_ kind: BulkConfirm) -> String {
    switch kind {
    case .discardAll:
      "This restores the changed files to HEAD and deletes untracked files. This cannot be undone from Smith."
    case .nuke:
      "This restores tracked files to HEAD and deletes untracked and ignored files in this repository. This cannot be undone from Smith."
    case .forcePush:
      "This pushes with --force-with-lease and replaces the remote branch's commits that you do not have."
    }
  }

  private func bulk(_ action: String) {
    let labels: [String: (String, String)] = [
      "stage-all": ("Staged all changes", "Failed to stage changes"),
      "unstage-all": ("Unstaged all changes", "Failed to unstage changes"),
      "discard-all": ("Discarded all changes", "Failed to discard changes"),
      "nuke-working-tree": ("Nuked working tree", "Failed to nuke working tree"),
    ]
    let (done, failed) = labels[action] ?? ("Done", "Failed")
    Task {
      let failure = await changes.run(action, failure: failed) {
        if action.hasPrefix("stage") || action.hasPrefix("unstage") {
          try await changes.api.gitStage(cwd: changes.cwd, action: action)
        } else {
          try await changes.api.gitDiscard(cwd: changes.cwd, action: action)
        }
        return GitNotice(title: done)
      }
      if let failure { report(failure) }
    }
  }

  private func push(force: Bool) async {
    let key = force ? "force-push" : "push"
    let failure = await changes.run(key, failure: force ? "Failed to force push changes" : "Failed to push changes") {
      let result = try await changes.api.gitPush(cwd: changes.cwd, force: force)
      return GitNotice(title: force ? "Force pushed changes" : "Pushed changes", detail: result.pushedSummary)
    }
    if let failure { report(failure) }
  }

  private func fetch() async {
    let failure = await changes.run("fetch", failure: "Failed to fetch changes") {
      let result = try await changes.api.gitFetch(cwd: changes.cwd)
      return GitNotice(title: result.message ?? "Fetched changes")
    }
    if let failure { report(failure) }
  }

  private func pull() async {
    let failure = await changes.run("pull", failure: "Failed to pull changes") {
      _ = try await changes.api.gitPull(cwd: changes.cwd)
      return GitNotice(title: "Pulled changes")
    }
    if let failure { report(failure) }
  }
}

// MARK: - Commit

/// The commit dialog: the branch and the changes, the message (blank:
/// generated first, as on the web), Generate, Include Unstaged Changes, and
/// Commit, Commit and Push, Commit and Force Push.
struct CommitSheet: View {
  let changes: GitChanges
  @Environment(\.dismiss) private var dismiss
  @State private var message = ""
  @AppStorage("smith.commitIncludeUnstaged") private var includeUnstaged = true
  @State private var generating = false
  @State private var reason: String?
  @State private var pending: Run?
  @State private var confirmForcePush = false
  @State private var failure: GitFailure?
  @FocusState private var focused: Bool

  enum Run { case commit, push, forcePush }

  private var busy: Bool { pending != nil || generating }

  var body: some View {
    let files = changes.files
    let added = files.reduce(0) { $0 + $1.added }
    let deleted = files.reduce(0) { $0 + $1.deleted }
    NavigationStack {
      Form {
        Section {
          LabeledContent("Branch") {
            Text(branchName)
              .lineLimit(1)
              .truncationMode(.middle)
          }
          LabeledContent("Changes") {
            HStack(spacing: 6) {
              Text(files.count == 1 ? "1 file" : "\(files.count) files")
              if added > 0 { Text("+\(added)").foregroundStyle(.green) }
              if deleted > 0 { Text("−\(deleted)").foregroundStyle(.red) }
            }
            .monospacedDigit()
          }
        }
        Section {
          TextField("Leave blank to generate a message", text: $message, axis: .vertical)
            .lineLimit(4...12)
            .focused($focused)
            .disabled(busy)
            .accessibilityIdentifier("commit-message")
        } header: {
          HStack {
            Text("Message")
            Spacer()
            Button {
              Task { await generate() }
            } label: {
              HStack(spacing: 4) {
                if generating {
                  SmithSpinner(size: .xs, label: "Generating")
                } else {
                  Image(icon: .generate)
                }
                Text("Generate")
              }
              .font(.subheadline)
              .frame(minHeight: 44)
              .contentShape(.rect)
            }
            .buttonStyle(.borderless)
            .textCase(nil)
            .disabled(busy || files.isEmpty)
            .accessibilityIdentifier("commit-generate")
          }
        } footer: {
          if let reason {
            Text("AI message unavailable, using heuristic fallback: \(reason)")
          }
        }
        Section {
          Toggle("Include Unstaged Changes", isOn: $includeUnstaged)
            .disabled(busy)
        } footer: {
          Text("Stage unstaged files before committing.")
        }
        Section {
          runButton("Commit and Push", icon: .push, run: .push)
          if changes.hasDiverged {
            runButton("Commit and Force Push", icon: .forcePush, run: .forcePush, role: .destructive)
              .confirmationDialog("Commit and force push \(branchName)?", isPresented: $confirmForcePush, titleVisibility: .visible) {
                Button("Commit and Force Push", role: .destructive) { Task { await commit(.forcePush) } }
                Button("Cancel", role: .cancel) {}
              } message: {
                Text("This can replace commits on the remote branch. Smith uses --force-with-lease.")
              }
          }
        } footer: {
          if changes.hasDiverged {
            Text("Force push uses --force-with-lease.")
          }
        }
      }
      .scrollDismissesKeyboard(.interactively)
      .navigationTitle("Commit")
      .navigationBarTitleDisplayMode(.inline)
      .toolbar {
        ToolbarItem(placement: .cancellationAction) {
          Button("Cancel", role: .cancel) { dismiss() }
            .disabled(pending != nil)
        }
        ToolbarItem(placement: .confirmationAction) {
          if pending == .commit {
            SmithSpinner(size: .md, label: "Committing")
          } else {
            Button("Commit") { Task { await commit(.commit) } }
              .disabled(busy || files.isEmpty)
              .accessibilityIdentifier("commit-confirm")
          }
        }
      }
      .interactiveDismissDisabled(pending != nil)
      .alert(failure?.title ?? "", isPresented: Binding(get: { failure != nil }, set: { if !$0 { failure = nil } })) {
        Button("OK") {}
      } message: {
        Text(failure?.message ?? "")
      }
    }
  }

  private var branchName: String {
    guard let status = changes.status else { return "Unknown branch" }
    return status.detached ? "Detached \(status.revision ?? "HEAD")" : status.branch ?? "Unknown branch"
  }

  private func runButton(_ title: String, icon: Icon, run: Run, role: ButtonRole? = nil) -> some View {
    Button(role: role) {
      if run == .forcePush { confirmForcePush = true } else { Task { await commit(run) } }
    } label: {
      HStack {
        Label(title, icon: icon)
        Spacer()
        if pending == run { SmithSpinner(size: .md, label: title) }
      }
    }
    .disabled(busy || changes.files.isEmpty)
  }

  private func requestMessage() async -> GitGeneratedMessage? {
    do {
      let generated = try await changes.api.gitGenerateMessage(cwd: changes.cwd)
      message = generated.message
      reason = generated.source == "ai" ? nil : generated.reason
      return generated
    } catch {
      failure = GitFailure(
        title: "Failed to generate commit message",
        message: (error as? APIError)?.message ?? error.localizedDescription)
      return nil
    }
  }

  private func generate() async {
    guard !busy else { return }
    generating = true
    defer { generating = false }
    _ = await requestMessage()
  }

  private func commit(_ run: Run) async {
    guard !busy, !changes.files.isEmpty else { return }
    pending = run
    defer { pending = nil }
    focused = false
    var text = message.trimmingCharacters(in: .whitespacesAndNewlines)
    if text.isEmpty {
      generating = true
      let generated = await requestMessage()
      generating = false
      guard let generated else { return }
      text = generated.message.trimmingCharacters(in: .whitespacesAndNewlines)
    }
    guard !text.isEmpty else { return }
    let push = run != .commit
    let force = run == .forcePush
    let title =
      force ? "Committed and force pushed changes" : push ? "Committed and pushed changes" : "Committed changes"
    let failed =
      force
      ? "Failed to commit and force push changes"
      : push ? "Failed to commit and push changes" : "Failed to commit changes"
    let include = includeUnstaged
    let result = await changes.run(push ? (force ? "commit-force-push" : "commit-push") : "commit", failure: failed) {
      _ = try await changes.api.gitCommit(
        cwd: changes.cwd, message: text, includeUnstaged: include, push: push, forcePush: force)
      return GitNotice(title: title, detail: text)
    }
    if let result {
      failure = result
    } else {
      message = ""
      dismiss()
    }
  }
}

// MARK: - Branches

/// The branch dialog: search, the local branches (switch), the remote
/// branches (switch, or track a new local branch), and New Branch.
struct BranchPicker: View {
  let changes: GitChanges
  @Environment(\.dismiss) private var dismiss
  @State private var query = ""
  @State private var creating = false
  @State private var newName = ""
  @State private var pending: String?
  @State private var failure: GitFailure?

  var body: some View {
    let local = changes.localBranches.filter { matches($0.name, $0.upstream, $0.subject) }
    let localNames = Set(changes.localBranches.map(\.name))
    let remote = changes.remoteBranches.filter { matches($0.name, $0.parts.branch, $0.subject) }
    NavigationStack {
      List {
        if !changes.branchesLoaded, let error = changes.error {
          Label(error, icon: .warning).foregroundStyle(.orange)
          Button("Retry") { Task { await changes.loadBranches() } }
        } else if !changes.branchesLoaded {
          SmithSpinner(size: .md, label: "Loading branches").frame(maxWidth: .infinity)
        } else {
          Section("Local Branches · \(changes.localBranches.count)") {
            ForEach(local) { branch in
              Button {
                guard !branch.current else { return }
                switchTo(branch.name)
              } label: {
                LocalBranchRow(branch: branch, pending: pending == branch.name)
              }
              .foregroundStyle(.primary)
              .disabled(pending != nil)
            }
          }
          if !changes.remoteBranches.isEmpty {
            Section("Remote Branches · \(changes.remoteBranches.count)") {
              ForEach(remote) { branch in
                let name = branch.parts.branch.isEmpty ? branch.name : branch.parts.branch
                let exists = localNames.contains(name)
                Button {
                  if exists {
                    switchTo(name)
                  } else {
                    switchTo(name, create: true, startPoint: branch.name, track: true)
                  }
                } label: {
                  RemoteBranchRow(branch: branch, exists: exists, pending: pending == name)
                }
                .foregroundStyle(.primary)
                .disabled(pending != nil)
              }
            }
          }
          if !query.isEmpty && local.isEmpty && remote.isEmpty {
            ContentUnavailableView.search(text: query)
          }
        }
      }
      .listStyle(.insetGrouped)
      .searchable(text: $query, placement: .navigationBarDrawer(displayMode: .always), prompt: "Search Branches")
      .textInputAutocapitalization(.never)
      .autocorrectionDisabled()
      .refreshable { await changes.loadBranches() }
      .interactiveDismissDisabled(pending != nil)
      .navigationTitle("Branches")
      .navigationBarTitleDisplayMode(.inline)
      .toolbar {
        ToolbarItem(placement: .cancellationAction) {
          Button("Done") { dismiss() }.disabled(pending != nil)
        }
        ToolbarItem(placement: .primaryAction) {
          Button("New Branch", icon: .add) {
            newName = ""
            creating = true
          }
          .disabled(pending != nil)
          .accessibilityIdentifier("new-branch")
        }
      }
      .alert("New Branch", isPresented: $creating) {
        TextField("branch-name", text: $newName)
          .textInputAutocapitalization(.never)
          .autocorrectionDisabled()
        Button("Create") {
          let name = newName.trimmingCharacters(in: .whitespaces)
          if !name.isEmpty { switchTo(name, create: true) }
        }
        Button("Cancel", role: .cancel) {}
      } message: {
        Text("From the current HEAD.")
      }
      .alert(failure?.title ?? "", isPresented: Binding(get: { failure != nil }, set: { if !$0 { failure = nil } })) {
        Button("OK") {}
      } message: {
        Text(failure?.message ?? "")
      }
      .task { await changes.loadBranches() }
    }
  }

  private func matches(_ values: String?...) -> Bool {
    let needle = query.trimmingCharacters(in: .whitespaces).lowercased()
    guard !needle.isEmpty else { return true }
    return values.contains { $0?.lowercased().contains(needle) == true }
  }

  private func switchTo(_ branch: String, create: Bool = false, startPoint: String? = nil, track: Bool = false) {
    guard pending == nil else { return }
    pending = branch
    Task {
      defer { pending = nil }
      let result = await changes.run("checkout", failure: create ? "Failed to create branch" : "Failed to switch branch") {
        try await changes.api.gitCheckout(
          cwd: changes.cwd, branch: branch, create: create, startPoint: startPoint, track: track)
        return GitNotice(title: create ? "Created and switched to \(branch)" : "Switched to \(branch)")
      }
      if let result { failure = result } else { dismiss() }
    }
  }
}

private struct LocalBranchRow: View {
  let branch: GitLocalBranch
  let pending: Bool

  var body: some View {
    let track = branch.trackText
    HStack(spacing: 10) {
      Image(icon: .check)
        .foregroundStyle(.green)
        .opacity(branch.current ? 1 : 0)
        .accessibilityHidden(true)
      VStack(alignment: .leading, spacing: 2) {
        Text(branch.name)
          .font(.body.monospaced().weight(.medium))
          .lineLimit(1)
          .truncationMode(.middle)
        Text([branch.upstream, branch.subject].compactMap { $0 }.filter { !$0.isEmpty }.joined(separator: " · ").nonEmpty ?? "Local branch")
          .font(.caption)
          .foregroundStyle(.secondary)
          .lineLimit(1)
      }
      Spacer(minLength: 8)
      if pending {
        SmithSpinner(size: .md, label: "Switching")
      } else {
        Text(track.isEmpty ? (branch.current ? "current" : compact(branch.relativeDate)) : track)
          .font(.caption.monospacedDigit())
          .foregroundStyle(
            branch.upstreamGone ? Color.red : track == "synced" ? .green : track.isEmpty ? .secondary : .orange)
      }
    }
    .contentShape(.rect)
    .accessibilityElement(children: .combine)
    .accessibilityAddTraits(branch.current ? [.isSelected] : [.isButton])
    .accessibilityHint(branch.current ? "" : "Switches to this branch.")
  }

  private func compact(_ date: String?) -> String {
    guard let date, !date.isEmpty else { return "" }
    return GitCommit.compact(date)
  }
}

private struct RemoteBranchRow: View {
  let branch: GitRemoteBranch
  let exists: Bool
  let pending: Bool

  var body: some View {
    let parts = branch.parts
    HStack(spacing: 10) {
      Image(icon: .branch)
        .foregroundStyle(.secondary)
        .accessibilityHidden(true)
      VStack(alignment: .leading, spacing: 2) {
        Text(
          "\(Text(parts.remote.isEmpty ? "" : "\(parts.remote)/").foregroundStyle(.secondary))\(parts.branch.isEmpty ? branch.name : parts.branch)"
        )
          .font(.body.monospaced().weight(.medium))
          .lineLimit(1)
          .truncationMode(.middle)
        Text(branch.subject?.nonEmpty ?? "Remote branch")
          .font(.caption)
          .foregroundStyle(.secondary)
          .lineLimit(1)
      }
      Spacer(minLength: 8)
      if pending {
        SmithSpinner(size: .md, label: "Switching")
      } else {
        Text(exists ? "Switch" : "Track")
          .font(.caption)
          .foregroundStyle(.tint)
      }
    }
    .contentShape(.rect)
    .accessibilityElement(children: .combine)
    .accessibilityAddTraits(.isButton)
  }
}

extension String {
  /// Nil for an empty string.
  var nonEmpty: String? { isEmpty ? nil : self }
}

// MARK: - The banner

/// The web's toasts: a glass capsule under the navigation bar for 3 s
/// (and read by VoiceOver), and "Pushing…" while a write runs.
struct GitNoticeBanner: View {
  let changes: GitChanges

  var body: some View {
    Group {
      if let busy = changes.busy {
        capsule {
          SmithSpinner(size: .sm, label: Self.busyText(busy))
          Text(Self.busyText(busy)).font(.subheadline.weight(.medium))
        }
        .transition(.move(edge: .top).combined(with: .opacity))
      } else if let notice = changes.notice {
        capsule {
          Image(icon: .done).foregroundStyle(.green)
          VStack(alignment: .leading, spacing: 1) {
            Text(notice.title).font(.subheadline.weight(.semibold))
            if let detail = notice.detail {
              Text(detail).font(.caption).foregroundStyle(.secondary).lineLimit(2)
            }
          }
        }
        .onTapGesture { changes.notice = nil }
        .task(id: notice.id) {
          AccessibilityNotification.Announcement(
            [notice.title, notice.detail].compactMap { $0 }.joined(separator: ". ")
          ).post()
          try? await Task.sleep(for: .seconds(3))
          guard !Task.isCancelled else { return }
          withAnimation { changes.notice = nil }
        }
        .transition(.move(edge: .top).combined(with: .opacity))
      }
    }
    .animation(.snappy(duration: 0.25), value: changes.busy)
    .animation(.snappy(duration: 0.25), value: changes.notice)
    .accessibilityIdentifier("git-notice")
  }

  private func capsule(@ViewBuilder _ content: () -> some View) -> some View {
    HStack(spacing: 10) { content() }
      .padding(.horizontal, 16)
      .padding(.vertical, 10)
      .glassEffect(.regular, in: .capsule)
      .padding(.horizontal, 16)
      .accessibilityElement(children: .combine)
  }

  static func busyText(_ key: String) -> String {
    if key.hasPrefix("stage:") { return "Staging…" }
    if key.hasPrefix("unstage:") { return "Unstaging…" }
    if key.hasPrefix("discard:") { return "Discarding…" }
    switch key {
    case "push": return "Pushing…"
    case "force-push": return "Force pushing…"
    case "fetch": return "Fetching…"
    case "pull": return "Pulling…"
    case "commit": return "Committing…"
    case "commit-push", "commit-force-push": return "Committing and pushing…"
    case "checkout": return "Switching…"
    case "stage-all": return "Staging all…"
    case "unstage-all": return "Unstaging all…"
    case "discard-all", "nuke-working-tree": return "Discarding…"
    default: return "Working…"
    }
  }
}

extension View {
  /// The git writes' banner at the top of a page, under its bar.
  func gitNotice(_ changes: GitChanges?) -> some View {
    overlay(alignment: .top) {
      if let changes {
        GitNoticeBanner(changes: changes).padding(.top, 8)
      }
    }
  }
}

// MARK: - Commit actions

/// The commit actions that wait for an answer: a confirmation, a name
/// (branch, tag, squash message), or a failure.
struct CommitDialogs {
  var confirm: GitCommitActionRequest?
  var prompt: Prompt?
  var value = ""
  var failure: GitFailure?

  struct Prompt: Identifiable, Hashable {
    enum Kind { case branch, tag, squash }
    var kind: Kind
    var commit: String
    var title: String
    var detail: String
    var id: String { "\(kind):\(commit)" }
  }
}

/// The web's commit menu (`GitCommitActionsMenu`), as a context menu and as
/// the commit page's More menu.
struct CommitActionsMenu: View {
  let changes: GitChanges
  let commit: GitCommit
  var showViewDiff = true
  let open: (ChangesRoute) -> Void
  @Binding var dialogs: CommitDialogs
  @Environment(\.openURL) private var openURL

  private var hash: String { commit.fullHash.isEmpty ? commit.hash : commit.fullHash }
  private var title: String { commit.subject.trimmingCharacters(in: .whitespaces) }

  var body: some View {
    let disabled = changes.busy != nil
    Section("Commit") {
      if showViewDiff {
        Button("View Diff", icon: .changes) { open(.commit(commit)) }
      }
      Button("Compare with HEAD", icon: .changes) { open(.compare(commit, mode: "head")) }
      Button("Compare with Previous Commit", icon: .changes) { open(.compare(commit, mode: "previous")) }
      Button("Open on Remote", icon: .externalLink) { openRemote() }
    }
    Section {
      Button("Copy Commit Hash", icon: .copy) { UIPasteboard.general.string = hash }
      Button("Copy Commit Message", icon: .copy) { UIPasteboard.general.string = title }
        .disabled(title.isEmpty)
    }
    Section {
      Button("Create Branch from Commit…", icon: .branch) {
        prompt(.branch, "Create branch from commit", "Create and check out a new branch at \(commit.hash).",
          value: Self.branchName(title, commit.hash))
      }
      .disabled(disabled)
      Button("Checkout Commit…") {
        confirm(
          "checkout", label: "Checked out commit", title: "Checkout \(commit.hash)?",
          detail: "This switches to a detached HEAD at the selected commit. Commit or stash local changes first.",
          confirmLabel: "Checkout")
      }
      .disabled(disabled)
      Button("Cherry-pick Commit…") {
        confirm(
          "cherry-pick", label: "Cherry-picked commit", title: "Cherry-pick \(commit.hash)?",
          detail: "This applies the selected commit on top of the current branch.", confirmLabel: "Cherry-pick")
      }
      .disabled(disabled)
      Button("Revert Commit…") {
        confirm(
          "revert", label: "Reverted commit", title: "Revert \(commit.hash)?",
          detail: "This creates a new commit that reverses the selected commit.", confirmLabel: "Revert")
      }
      .disabled(disabled)
      Button("Tag Commit…", icon: .tag) {
        prompt(.tag, "Tag commit", "Create a lightweight tag at \(commit.hash).", value: "v-\(commit.hash)")
      }
      .disabled(disabled)
    }
    Section("Dangerous") {
      ForEach(["soft", "mixed", "hard"], id: \.self) { mode in
        Button("Reset \(mode.capitalized) to Commit…", role: mode == "hard" ? .destructive : nil) { reset(mode) }
          .disabled(disabled)
      }
      Button("Rebase onto This Commit…") {
        confirm(
          "rebase", label: "Rebased branch", title: "Rebase onto \(commit.hash)?",
          detail:
            "This rebases the current branch onto the selected commit. Conflicts may need to be resolved from the terminal.",
          confirmLabel: "Rebase", destructive: true)
      }
      .disabled(disabled)
      Button("Drop Commit…", role: .destructive) {
        confirm(
          "drop", label: "Dropped commit", title: "Drop \(commit.hash)?",
          detail: "This rewrites the current branch by replaying commits after the selected commit onto its parent.",
          confirmLabel: "Drop Commit", destructive: true)
      }
      .disabled(disabled)
      Button("Squash Commits After This…", role: .destructive) {
        prompt(
          .squash, "Squash commits after this commit",
          "Soft reset to \(commit.hash), then create one replacement commit from all newer commits.",
          value: title.isEmpty ? "Squash after \(commit.hash)" : "Squash changes after \(title)")
      }
      .disabled(disabled)
    }
  }

  private func confirm(
    _ action: String, label: String, title: String, detail: String, confirmLabel: String, destructive: Bool = false,
    resetMode: String? = nil
  ) {
    dialogs.confirm = GitCommitActionRequest(
      action: action, commit: hash, label: label, resetMode: resetMode, title: title, detail: detail,
      confirmLabel: confirmLabel, destructive: destructive)
  }

  private func reset(_ mode: String) {
    let detail =
      mode == "hard"
      ? "Hard reset moves the current branch and discards working tree and staged changes. This cannot be undone from Smith."
      : mode == "soft"
        ? "Soft reset moves the current branch and keeps changes staged."
        : "Mixed reset moves the current branch and keeps changes in the working tree."
    confirm(
      "reset", label: "Reset branch (\(mode))", title: "Reset branch to \(commit.hash)?", detail: detail,
      confirmLabel: "Reset \(mode.capitalized)", destructive: mode == "hard", resetMode: mode)
  }

  private func prompt(_ kind: CommitDialogs.Prompt.Kind, _ title: String, _ detail: String, value: String) {
    dialogs.value = value
    dialogs.prompt = CommitDialogs.Prompt(kind: kind, commit: hash, title: title, detail: detail)
  }

  private func openRemote() {
    Task {
      do {
        if let url = try await changes.api.gitCommitRemoteURL(cwd: changes.cwd, commit: hash) { openURL(url) }
      } catch {
        dialogs.failure = GitFailure(
          title: "Failed to open remote commit", message: (error as? APIError)?.message ?? error.localizedDescription)
      }
    }
  }

  /// The web's `defaultGitBranchName`: "commit/<subject-slug>".
  static func branchName(_ subject: String, _ shortHash: String) -> String {
    var slug = subject.trimmingCharacters(in: .whitespaces).lowercased()
      .replacing(/[^a-z0-9._-]+/, with: "-")
    while slug.hasPrefix("-") { slug.removeFirst() }
    while slug.hasSuffix("-") { slug.removeLast() }
    slug = String(slug.prefix(48))
    return "commit/\(slug.isEmpty ? shortHash : slug)"
  }
}

extension View {
  /// The confirmation, name, and failure dialogs of the commit actions.
  func commitDialogs(_ dialogs: Binding<CommitDialogs>, changes: GitChanges) -> some View {
    modifier(CommitDialogsModifier(dialogs: dialogs, changes: changes))
  }
}

private struct CommitDialogsModifier: ViewModifier {
  @Binding var dialogs: CommitDialogs
  let changes: GitChanges

  func body(content: Content) -> some View {
    content
      .confirmationDialog(
        dialogs.confirm?.title ?? "",
        isPresented: Binding(get: { dialogs.confirm != nil }, set: { if !$0 { dialogs.confirm = nil } }),
        titleVisibility: .visible, presenting: dialogs.confirm
      ) { request in
        Button(request.confirmLabel, role: request.destructive ? .destructive : nil) { run(request) }
        Button("Cancel", role: .cancel) {}
      } message: { request in
        Text(request.detail)
      }
      .alert(
        dialogs.prompt?.title ?? "",
        isPresented: Binding(get: { dialogs.prompt != nil }, set: { if !$0 { dialogs.prompt = nil } }),
        presenting: dialogs.prompt
      ) { prompt in
        TextField(prompt.kind == .squash ? "Commit message" : "Name", text: $dialogs.value)
          .textInputAutocapitalization(prompt.kind == .squash ? .sentences : .never)
          .autocorrectionDisabled(prompt.kind != .squash)
        Button(prompt.kind == .branch ? "Create" : prompt.kind == .tag ? "Tag" : "Squash") { submit(prompt) }
        Button("Cancel", role: .cancel) {}
      } message: { prompt in
        Text(prompt.detail)
      }
      .alert(
        dialogs.failure?.title ?? "",
        isPresented: Binding(get: { dialogs.failure != nil }, set: { if !$0 { dialogs.failure = nil } })
      ) {
        Button("OK") {}
      } message: {
        Text(dialogs.failure?.message ?? "")
      }
  }

  private func run(_ request: GitCommitActionRequest) {
    Task {
      let failure = await changes.run("commit-action", failure: Self.failureTitle(request.action)) {
        try await changes.api.gitCommitAction(cwd: changes.cwd, request)
        return GitNotice(title: request.label)
      }
      if let failure { dialogs.failure = failure }
    }
  }

  /// "Failed to revert the commit" (the web says "Failed to Reverted commit").
  static func failureTitle(_ action: String) -> String {
    switch action {
    case "checkout": "Failed to check out the commit"
    case "cherry-pick": "Failed to cherry-pick the commit"
    case "revert": "Failed to revert the commit"
    case "tag": "Failed to tag the commit"
    case "reset": "Failed to reset the branch"
    case "rebase": "Failed to rebase the branch"
    case "drop": "Failed to drop the commit"
    case "squash": "Failed to squash the commits"
    default: "The commit action failed"
    }
  }

  private func submit(_ prompt: CommitDialogs.Prompt) {
    let value = dialogs.value.trimmingCharacters(in: .whitespacesAndNewlines)
    guard !value.isEmpty else { return }
    Task {
      let failure: GitFailure?
      switch prompt.kind {
      case .branch:
        failure = await changes.run("checkout", failure: "Failed to create branch") {
          try await changes.api.gitCheckout(cwd: changes.cwd, branch: value, create: true, startPoint: prompt.commit)
          return GitNotice(title: "Created and checked out branch", detail: value)
        }
      case .tag:
        failure = await changes.run("commit-action", failure: Self.failureTitle("tag")) {
          try await changes.api.gitCommitAction(
            cwd: changes.cwd,
            GitCommitActionRequest(action: "tag", commit: prompt.commit, label: "Tagged commit", tagName: value))
          return GitNotice(title: "Tagged commit", detail: value)
        }
      case .squash:
        failure = await changes.run("commit-action", failure: Self.failureTitle("squash")) {
          try await changes.api.gitCommitAction(
            cwd: changes.cwd,
            GitCommitActionRequest(action: "squash", commit: prompt.commit, label: "Squashed commits", message: value))
          return GitNotice(title: "Squashed commits", detail: value)
        }
      }
      if let failure { dialogs.failure = failure }
    }
  }
}

// MARK: - Compare

/// "Compare with HEAD" or "with the previous commit": the files of the
/// whole patch; a tap shows one file's diff.
struct ComparePage: View {
  @Environment(ConversationStore.self) private var store: ConversationStore?
  @Environment(\.addSourceComment) private var addComment
  let changes: GitChanges
  let commit: GitCommit
  let mode: String
  @State private var files: [ComparedFile]?
  @State private var title = ""
  @State private var error: String?
  @State private var shown: ComparedFile?

  struct ComparedFile: Identifiable, Hashable {
    var path: String
    var patch: String
    var added: Int
    var deleted: Int
    var id: String { path }
  }

  var body: some View {
    List {
      if let error {
        Label(error, icon: .warning).foregroundStyle(.orange)
      } else if let files {
        if files.isEmpty {
          ContentUnavailableView("No Changes", icon: .noChanges, description: Text("The commits have the same files."))
            .listRowBackground(Color.clear)
        } else {
          Section {
            ForEach(files) { file in
              Button {
                shown = file
              } label: {
                GitFileRow(
                  file: GitFile(status: "M", path: file.path, linesAdded: file.added, linesDeleted: file.deleted),
                  workTree: false)
              }
              .foregroundStyle(.primary)
            }
          } header: {
            Text(title)
          }
        }
      } else {
        SmithSpinner(size: .md).frame(maxWidth: .infinity)
      }
    }
    .listStyle(.insetGrouped)
    .navigationTitle(mode == "head" ? "Compare with HEAD" : "Compare with Previous")
    .navigationSubtitle(commit.hash)
    .navigationBarTitleDisplayMode(.inline)
    .navigationDestination(item: $shown) { file in
      let rows = DiffBuilder.rows(patch: file.patch)
      Group {
        if let rows, !rows.isEmpty {
          DiffView(rows: rows, path: file.path, revision: title.isEmpty ? commit.hash : title)
            .environment(store)
            .environment(\.addSourceComment, addComment)
        } else {
          ContentUnavailableView("Binary File", icon: .file, description: Text("This file has no text diff."))
        }
      }
      .navigationTitle((file.path as NSString).lastPathComponent)
      .navigationBarTitleDisplayMode(.inline)
    }
    .task {
      do {
        let result = try await changes.api.gitCompare(
          cwd: changes.cwd, commit: commit.fullHash.isEmpty ? commit.hash : commit.fullHash, mode: mode)
        // The server names the commit by its full hash: the short one.
        title = commit.fullHash.isEmpty ? result.title : result.title.replacing(commit.fullHash, with: commit.hash)
        files = Self.split(result.patch)
      } catch {
        self.error = error.localizedDescription
      }
    }
  }

  /// The patch of each file ("diff --git a/x b/x" starts one).
  static func split(_ patch: String) -> [ComparedFile] {
    var files: [ComparedFile] = []
    var current: [Substring] = []
    var path = ""
    func flush() {
      guard !path.isEmpty else { return }
      let text = current.joined(separator: "\n")
      let counted = DiffBuilder.count(patch: text)
      files.append(ComparedFile(path: path, patch: text, added: counted.added, deleted: counted.deleted))
    }
    for line in patch.split(separator: "\n", omittingEmptySubsequences: false) {
      if line.hasPrefix("diff --git ") {
        flush()
        current = []
        let last = line.split(separator: " ").last.map(String.init) ?? ""
        path = last.hasPrefix("b/") ? String(last.dropFirst(2)) : last
      }
      current.append(line)
    }
    flush()
    return files
  }
}
