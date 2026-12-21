import SwiftUI

/// The Files tab: the agent's folder, as the web's Files tab. Folders
/// first, then files; selecting a file opens its tab. Search Files searches the
/// project's files by name and path (`.searchable` does not show in a tab
/// of the conversation: its navigation bar is the conversation's). Up goes
/// past the agent's folder to the folders outside it.
struct FilesTab: View {
  let files: ProjectFiles
  /// Git status letters by path from the agent's folder (the Changes tab).
  let status: [String: String]
  /// The tab shows: it loads only then.
  let visible: Bool

  // Keep the browser inside the Files tab. Pushing onto the enclosing
  // conversation stack hides the tab row and leaves folder pages on top
  // of a newly opened file, so its loading task never starts.
  var body: some View {
    NavigationStack {
      Group {
        if let route = files.path.last {
          FilesDestination(files: files, route: route, index: files.path.count - 1, status: status)
            .id(route)
            .toolbar {
              ToolbarItem(placement: .cancellationAction) {
                Button("Back", systemImage: "chevron.backward") {
                  if !files.path.isEmpty { files.path.removeLast() }
                }
              }
            }
        } else {
          root
        }
      }
      .navigationBarTitleDisplayMode(.inline)
    }
    .task(id: visible) {
      guard visible, !files.loaded else { return }
      await files.load()
    }
    .accessibilityIdentifier("files-tab")
  }

  private var root: some View {
    List {
      Section {
        FolderHeader(files: files, folder: .root)
        Button {
          files.binding(0).wrappedValue = .search
        } label: {
          Label("Search Files", icon: .search)
            .foregroundStyle(.tint)
        }
        .accessibilityIdentifier("files-search")
      }
      FolderContent(files: files, folder: .root, index: 0, status: status)
    }
    .listStyle(.insetGrouped)
    .pageMargins()
    .scrollEdgeEffectStyle(.soft, for: .all)
    .refreshable { await files.load() }
  }
}

/// The folder's place, with Up (the folder above, also past the agent's
/// folder) and Agent's Folder.
private struct FolderHeader: View {
  let files: ProjectFiles
  let folder: FolderRef

  var body: some View {
    HStack(spacing: 10) {
      Image(icon: folder.outside ? .folder : .agentFolder)
        .foregroundStyle(.tint)
      VStack(alignment: .leading, spacing: 2) {
        Text(files.name(folder))
          .font(.headline)
          .lineLimit(1)
        Text(Format.shortPath(files.absolute(folder)))
          .font(.caption)
          .foregroundStyle(.secondary)
          .lineLimit(1)
          .truncationMode(.head)
      }
      .accessibilityElement(children: .combine)
      Spacer(minLength: 8)
      if let parent = files.parents(of: folder).first {
        Button {
          files.show(parent)
        } label: {
          Label("Up", icon: .up)
            .labelStyle(.iconOnly)
            .frame(minWidth: 44, minHeight: 44)
            .contentShape(.rect)
        }
        .buttonStyle(.borderless)
        .accessibilityLabel("Up")
        .accessibilityHint("Shows \(files.name(parent))")
        .accessibilityIdentifier("files-up")
      }
    }
  }
}

/// The breadcrumb of a pushed folder: its title menu has the folders above
/// it and the agent's folder.
private struct FolderTitleMenu: View {
  let files: ProjectFiles
  let folder: FolderRef

  var body: some View {
    ForEach(files.parents(of: folder), id: \.self) { parent in
      Button(files.name(parent), icon: parent == .root ? .agentFolder : .folder) { files.show(parent) }
    }
    if folder != .root {
      Divider()
      Button("Agent's Folder", icon: .agentFolder) { files.show(.root) }
    }
  }
}

/// A pushed page: a folder or a file, with the next page on top of it.
struct FilesDestination: View {
  let files: ProjectFiles
  let route: FilesRoute
  /// Its place in `files.path`.
  let index: Int
  let status: [String: String]

  var body: some View {
    Group {
      switch route {
      case .folder(let folder):
        FolderPage(files: files, folder: folder, index: index + 1, status: status)
      case .file(let target):
        FilePage(files: files, target: target)
      case .search:
        FileSearchPage(files: files, index: index + 1, status: status)
      }
    }
  }
}

/// A folder's page: its name as the title, the folders above it in the
/// title menu, and Up.
private struct FolderPage: View {
  let files: ProjectFiles
  let folder: FolderRef
  let index: Int
  let status: [String: String]

  var body: some View {
    List {
      FolderContent(files: files, folder: folder, index: index, status: status).id(refresh)
    }
    .listStyle(.insetGrouped)
    .pageMargins()
    .navigationTitle(files.name(folder))
    .navigationBarTitleDisplayMode(.inline)
    .toolbarTitleMenu { FolderTitleMenu(files: files, folder: folder) }
    .toolbar {
      ToolbarItem(placement: .primaryAction) {
        Button("Search Project", icon: .search) { files.binding(index).wrappedValue = .search }
      }
      if let parent = files.parents(of: folder).first {
        ToolbarItem(placement: .primaryAction) {
          Button("Up", icon: .up) { files.show(parent) }
            .accessibilityIdentifier("files-up")
        }
      }
    }
    .refreshable {
      if folder.outside { refresh += 1 } else { await files.load() }
    }
  }

  @State private var refresh = 0
}

/// The folders and files of a folder: from the tree in the project, from
/// `/api/files/list` outside it.
private struct FolderContent: View {
  let files: ProjectFiles
  let folder: FolderRef
  /// Where its pushes go in `files.path`.
  let index: Int
  let status: [String: String]

  @State private var listing: DirectoryListing?
  @State private var error: String?

  var body: some View {
    if let error = files.error, !folder.outside {
      Section { Label(error, icon: .warning).foregroundStyle(.orange).font(.footnote) }
    }
    if folder.outside {
      outside
    } else if !files.loaded {
      Section { SmithSpinner(size: .md).frame(maxWidth: .infinity) }
    } else {
      inside
    }
  }

  @ViewBuilder private var inside: some View {
    let children = files.children(of: folder.path)
    if children.folders.isEmpty && children.files.isEmpty {
      Section {
        Text("No files").foregroundStyle(.secondary)
      }
    } else {
      Section {
        ForEach(children.folders, id: \.self) { name in
          let path = folder.path.isEmpty ? name : folder.path + "/" + name
          let changed = status.keys.contains { $0.hasPrefix(path + "/") }
          Button {
            push(.folder(FolderRef(path: path, outside: false)))
          } label: {
            FileRow(name: name, folder: true, status: nil, changed: changed)
          }
          .foregroundStyle(.primary)
          .contextMenu { PathActions(path: path) }
        }
        ForEach(children.files, id: \.self) { name in
          let path = folder.path.isEmpty ? name : folder.path + "/" + name
          Button {
            push(.file(FileTarget(path: path)))
          } label: {
            FileRow(name: name, folder: false, status: status[path], changed: false)
          }
          .foregroundStyle(.primary)
          .contextMenu { PathActions(path: path) }
        }
      }
    }
  }

  @ViewBuilder private var outside: some View {
    if let error {
      Section {
        ContentUnavailableView("Could Not Open the Folder", icon: .warning, description: Text(error))
        Button("Retry") { self.error = nil }
          .listRowBackground(Color.clear)
      }
    } else if let listing {
      let entries = listing.entries.sorted { left, right in
        if (left.kind == "directory") != (right.kind == "directory") { return left.kind == "directory" }
        return left.name.localizedStandardCompare(right.name) == .orderedAscending
      }
      Section {
        ForEach(entries, id: \.self) { entry in
          let path = (listing.dir.hasSuffix("/") ? listing.dir : listing.dir + "/") + entry.name
          Button {
            if entry.kind == "directory" {
              let target = files.folder(absolute: path)
              if target.outside { push(.folder(target)) } else { files.show(target) }
            } else {
              push(.file(FileTarget(path: path)))
            }
          } label: {
            FileRow(name: entry.name, folder: entry.kind == "directory", status: nil, changed: false)
          }
          .foregroundStyle(.primary)
          .contextMenu { PathActions(path: path) }
          .disabled(entry.kind == "other")
        }
      } footer: {
        if let truncated = listing.truncated, truncated > 0 {
          Text("\(truncated) more items are not shown.")
        }
      }
    } else {
      Section { SmithSpinner(size: .md).frame(maxWidth: .infinity) }
        .task { await loadOutside() }
    }
  }

  private func loadOutside() async {
    do {
      listing = try await files.client.listDirectory(folder.path)
      error = nil
    } catch {
      self.error = error.localizedDescription
    }
  }

  private func push(_ route: FilesRoute) {
    files.binding(index).wrappedValue = route
  }
}

/// Search the files of the project by name and path, as the web's Open
/// File. The field has the focus when the page opens.
private struct FileSearchPage: View {
  let files: ProjectFiles
  let index: Int
  let status: [String: String]
  @State private var query = ""
  @State private var searching = true

  var body: some View {
    List {
      if let error = files.error {
        Label(error, icon: .warning).foregroundStyle(.orange)
        Button("Retry") { Task { await files.load() } }
      } else if !files.loaded {
        SmithSpinner(size: .md).frame(maxWidth: .infinity)
      } else if query.trimmingCharacters(in: .whitespaces).isEmpty {
        Section {
          Text(files.paths.count == 1 ? "1 file in the project" : "\(files.paths.count) files in the project")
            .foregroundStyle(.secondary)
        }
      } else {
        SearchResults(files: files, query: query, index: index, status: status)
      }
    }
    .listStyle(.insetGrouped)
    .navigationTitle("Search Files")
    .navigationBarTitleDisplayMode(.inline)
    .searchable(text: $query, isPresented: $searching, prompt: "Name or path:line")
    .autocorrectionDisabled().textInputAutocapitalization(.never)
    .task { if !files.loaded { await files.load() } }
  }
}

private struct PathActions: View {
  let path: String
  @Environment(ConversationStore.self) private var store: ConversationStore?

  var body: some View {
    Button("Copy Path", icon: .copy) { UIPasteboard.general.string = path }
    if let store {
      Button("Add to Composer", icon: .add) { store.composerDraft.append(path: path) }
    }
  }
}

/// Files of the project that match the search.
private struct SearchResults: View {
  let files: ProjectFiles
  let query: String
  let index: Int
  let status: [String: String]

  var body: some View {
    let target = SourceLocation.parse(query)
    let matches = files.search(target.path)
    if matches.isEmpty {
      ContentUnavailableView.search(text: query)
    } else {
      Section {
        ForEach(matches) { match in
          Button {
            files.binding(index).wrappedValue = .file(FileTarget(path: match.path, line: target.line, endLine: target.endLine))
          } label: {
            FileRow(name: match.name, folder: false, status: status[match.path], changed: false, detail: match.folder)
          }
          .foregroundStyle(.primary)
          .contextMenu {
            Button("Show in Files", icon: .filesTab) { files.reveal(FileTarget(path: match.path)) }
            PathActions(path: match.path)
          }
        }
      }
    }
  }
}

/// A folder or a file: its icon, its name (in the Git status color), and
/// its status letters.
struct FileRow: View {
  let name: String
  let folder: Bool
  /// The Git status of a changed file ("M ", "??").
  let status: String?
  /// A folder that has changed files.
  let changed: Bool
  var detail: String? = nil

  var body: some View {
    HStack(spacing: 10) {
      Image(icon: folder ? .folder : FileRow.icon(name))
        .foregroundStyle(folder ? AnyShapeStyle(.tint) : AnyShapeStyle(.secondary))
        .frame(minWidth: 22)
      VStack(alignment: .leading, spacing: 2) {
        Text(name)
          .foregroundStyle(color)
          .lineLimit(1)
          .truncationMode(.middle)
        if let detail, !detail.isEmpty {
          Text(detail)
            .font(.caption)
            .foregroundStyle(.secondary)
            .lineLimit(1)
            .truncationMode(.head)
        }
      }
      Spacer(minLength: 8)
      if let status {
        GitStatusLetters(status: status, workTree: true)
      } else if changed {
        Circle().fill(.orange).frame(width: 7, height: 7)
      }
      if folder {
        Image(icon: .chevronRight)
          .font(.footnote.weight(.semibold))
          .foregroundStyle(.tertiary)
      }
    }
    .contentShape(.rect)
    .accessibilityElement(children: .ignore)
    .accessibilityLabel(name)
    .accessibilityValue(
      [
        folder ? "Folder" : "File",
        status.map { GitStatusLetters.description($0, workTree: true) },
        changed ? "has changes" : nil,
        detail.flatMap { $0.isEmpty ? nil : "in \($0)" },
      ].compactMap { $0 }.joined(separator: ", "))
    .accessibilityAddTraits(.isButton)
  }

  /// The name's color: the status of a changed file, as the web's tree.
  private var color: Color {
    guard let status else { return .primary }
    if status.hasPrefix("?") { return .blue }
    if status.contains("D") { return .red }
    if status.contains("U") { return .red }
    return status.first == " " ? .orange : .green
  }

  static func icon(_ name: String) -> Icon {
    if FilePaths.isImage(name) { return .image }
    if FilePaths.isVideo(name) { return .videoFile }
    if FilePaths.isAudio(name) { return .audioFile }
    if FilePaths.isMarkdown(name) { return .textFile }
    let code: Set<String> = [
      "ts", "tsx", "js", "jsx", "mjs", "cjs", "swift", "py", "rb", "go", "rs", "java", "kt", "c", "h", "cpp", "m",
      "json", "yml", "yaml", "toml", "html", "css", "scss", "sh", "zsh", "sql", "vue", "svelte",
    ]
    return code.contains(FilePaths.ext(name)) ? .codeFile : .file
  }
}
