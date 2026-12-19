import SwiftUI

/// A file of the Files tab: text with line numbers, Markdown rendered
/// (with Source), an image, or a video or audio file in the system player
/// (`MediaFileView`). The lines that `open_file` or a link asked
/// for are marked and in view. While it shows, it checks the file every
/// 3 s with its version (no content while it is the same), as the web does.
/// "Show in Files" on a file page that was opened outside the Files tab:
/// the Files tab, at the file's place in the tree.
struct ShowInFilesAction {
  var run: (FileTarget) -> Void
  func callAsFunction(_ target: FileTarget) { run(target) }
}

extension EnvironmentValues {
  @Entry var showInFiles: ShowInFilesAction? = nil
}

struct FilePage: View {
  let files: ProjectFiles
  let target: FileTarget

  @State private var content: FileContent?
  @State private var error: String?
  @State private var image: UIImage?
  @State private var source = false
  @State private var editing = false
  @State private var finding = false
  @State private var copied = 0
  @State private var sharing = false
  @State private var shareError: String?
  @Environment(\.scenePhase) private var scenePhase
  @Environment(\.showInFiles) private var showInFiles

  private var text: String? { content?.text }

  /// The bytes of an image or a media file, at its version.
  private var rawURL: URL? {
    content.map { files.client.rawFileURL(cwd: files.cwd, path: target.path, version: $0.version) }
  }

  var body: some View {
    Group {
      if let error {
        ContentUnavailableView("Can't Show This File", icon: .file, description: Text(error))
      } else if let content {
        if let media = content.media, let rawURL {
          MediaFileView(url: rawURL, media: media, name: target.name, sharing: sharing, onShare: share)
        } else if content.image != nil {
          if let image {
            ZoomingImage(image: image, onTap: {})
              .accessibilityLabel(target.name)
              .accessibilityAddTraits(.isImage)
          } else {
            SmithLoader()
          }
        } else if FilePaths.isMarkdown(target.path) && !source {
          ScrollView {
            MarkdownView(text: content.content ?? "")
              .textSelection(.enabled)
              .padding()
              .frame(maxWidth: .infinity, alignment: .leading)
          }
          .accessibilityIdentifier("markdown-preview")
        } else {
          FileTextView(text: content.content ?? "", path: target.path, line: target.line, endLine: target.endLine, finding: $finding)
        }
      } else {
        SmithLoader()
      }
    }
    .navigationTitle(target.name)
    .navigationBarTitleDisplayMode(.inline)
    .toolbar { toolbar }
    .onChange(of: target.line, initial: true) { _, line in
      if line != nil { source = true }
    }
    .task(id: scenePhase == .active) {
      guard scenePhase == .active else { return }
      if !editing { await load() }
      while !Task.isCancelled {
        try? await Task.sleep(for: .seconds(3))
        guard !Task.isCancelled, !editing else { continue }
        await load()
      }
    }
    .sheet(isPresented: $editing) {
      if let content, let text {
        FileEditor(files: files, path: content.path, text: text, version: content.version, line: target.line) { saved in
          self.content = saved
        }
      }
    }
    .sensoryFeedback(.success, trigger: copied)
    .alert("Could Not Share", isPresented: Binding(get: { shareError != nil }, set: { if !$0 { shareError = nil } })) {
      Button("OK") {}
    } message: {
      Text(shareError ?? "")
    }
  }

  /// Share a media file: it downloads first (the share sheet needs the
  /// file), with a spinner in place of More.
  private func share() {
    guard let rawURL, !sharing else { return }
    sharing = true
    Task {
      defer { sharing = false }
      do {
        try await FileShare.share(rawURL, name: target.name)
      } catch {
        shareError = error.localizedDescription
      }
    }
  }

  @ToolbarContentBuilder private var toolbar: some ToolbarContent {
    if FilePaths.isMarkdown(target.path), text != nil {
      ToolbarItem(placement: .principal) {
        Picker("View", selection: $source) {
          Text("Preview").tag(false)
          Text("Source").tag(true)
        }
        .pickerStyle(.segmented)
        .fixedSize()
        .accessibilityIdentifier("markdown-mode")
      }
    }
    ToolbarItem(placement: .primaryAction) {
      if sharing {
        SmithSpinner(size: .md, label: "Preparing the file")
      } else {
        moreMenu
      }
    }
  }

  private var moreMenu: some View {
    Menu {
      if let text {
        Button("Copy File", icon: .copy) {
          UIPasteboard.general.string = text
          copied += 1
        }
      }
      Button("Copy Path", icon: .copy) {
        UIPasteboard.general.string = content?.resolved ?? target.path
        copied += 1
      }
      if let text {
        ShareLink(item: text, subject: Text(target.name)) { Label("Share", icon: .share) }
      } else if let image {
        let picture = Image(uiImage: image)
        ShareLink(item: picture, preview: SharePreview(target.name, image: picture)) { Label("Share", icon: .share) }
      } else if content?.media != nil {
        Button("Share…", icon: .share, action: share)
      }
      if let showInFiles {
        Button("Show in Files", icon: .filesTab) { showInFiles(target) }
      }
      if text != nil {
        Divider()
        Button("Find or Go to Line", icon: .search) {
          source = true
          finding = true
        }
        .keyboardShortcut("f")
        Button("Edit", icon: .edit) { editing = true }
      }
    } label: {
      Label("More", icon: .more)
    }
    .accessibilityIdentifier("file-more")
  }

  private func load() async {
    do {
      let value = try await files.client.readFile(cwd: files.cwd, path: target.path, version: content?.version)
      guard !Task.isCancelled, !editing else { return }
      error = nil
      if value.unchanged == true { return }
      content = value
      if value.image != nil {
        let url = files.client.rawFileURL(cwd: files.cwd, path: target.path, version: value.version)
        image = try await ImageCache.load(url)
      }
    } catch {
      // A check that fails keeps the page; a first load shows why.
      if !Task.isCancelled, content == nil || (content?.image != nil && image == nil) {
        content = nil
        self.error = error.localizedDescription
      }
    }
  }
}

/// The lines of a text file: line numbers, monospaced, a sideways scroll
/// for long lines, and lazy rows for big files. The lines that were asked
/// for are marked and scrolled into view.
struct FileTextView: View {
  let text: String
  let path: String
  var line: Int?
  var endLine: Int?
  @Binding var finding: Bool
  @State private var match: Int?
  private struct Selection: Identifiable {
    let comment: SourceComment
    let lines: [String]
    var id: UUID { comment.id }
  }
  @State private var selection: Selection?
  @Environment(\.addSourceComment) private var add
  @Environment(ConversationStore.self) private var store: ConversationStore?
  @State private var viewWidth: CGFloat = 0
  @ScaledMetric(relativeTo: .footnote) private var fontSize: CGFloat = 13

  var body: some View {
    let raw = text.split(omittingEmptySubsequences: false, whereSeparator: \.isNewline).map(String.init)
    let lines = raw.map(DiffView.shown)
    let language = FilePaths.ext(path)
    let font = UIFont.monospacedSystemFont(ofSize: fontSize, weight: .regular)
    let character = ("0" as NSString).size(withAttributes: [.font: font]).width
    let gutter = CGFloat(max(2, String(lines.count).count)) * character + 14
    let longest = lines.reduce(0) { max($0, $1.count) }
    let width = max(viewWidth, gutter + CGFloat(longest) * character + 24)
    let marked = match.map { $0...$0 } ?? line.map { start in start...max(start, endLine ?? start) }
    ScrollViewReader { proxy in
      ScrollView([.vertical, .horizontal]) {
        LazyVStack(alignment: .leading, spacing: 0) {
          ForEach(Array(lines.enumerated()), id: \.offset) { offset, content in
            let number = offset + 1
            VStack(alignment: .leading, spacing: 0) {
              HStack(alignment: .firstTextBaseline, spacing: 0) {
                Text(verbatim: "\(number)")
                  .foregroundStyle(.tertiary)
                  .frame(width: gutter - 10, alignment: .trailing)
                  .padding(.trailing, 10)
                  .contentShape(.rect)
                  .onTapGesture { if add != nil || store != nil { begin(number, lines: raw) } }
                  .accessibilityHidden(true)
                Text(CodeTheme.attributed(SyntaxHighlighter.tokens(content.isEmpty ? " " : content, language: language)))
                  .textSelection(.enabled)
                Spacer(minLength: 0)
              }
              .font(.system(size: fontSize, design: .monospaced))
              .padding(.vertical, 1)
              .frame(width: width, alignment: .leading)
              .background(marked?.contains(number) == true ? Color.yellow.opacity(0.22) : .clear)
              .contentShape(.rect)
              .contextMenu {
                if add != nil || store != nil {
                  Button("Comment on Line", icon: .edit) { begin(number, lines: raw) }
                }
                Button("Copy Line", icon: .copy) { UIPasteboard.general.string = raw[offset] }
                Button("Copy Reference", icon: .copy) { UIPasteboard.general.string = "\(path):L\(number)" }
              }
              .accessibilityElement(children: .combine)
              .accessibilityLabel("Line \(number)\(marked?.contains(number) == true ? ", marked" : ""): \(content)")
              SourceAnnotations(path: path, new: number)
              .frame(maxWidth: viewWidth > 0 ? viewWidth : nil, alignment: .leading)
            }
            .id(number)
          }
        }
        .padding(.vertical, 8)
      }
      .scrollEdgeEffectStyle(.soft, for: .all)
      .onGeometryChange(for: CGFloat.self) { $0.size.width } action: { viewWidth = $0 }
      .safeAreaInset(edge: .top) {
        if finding {
          SourceFind(selection: $match) { query in
            if query.first == ":", let number = Int(query.dropFirst()) {
              return (1...raw.count).contains(number) ? [number] : []
            }
            return raw.indices.compactMap { raw[$0].localizedCaseInsensitiveContains(query) ? $0 + 1 : nil }
          } close: {
            finding = false
          }
        }
      }
      .sheet(item: $selection) { SourceCommentSheet(comment: $0.comment, lines: $0.lines) }
      .task(id: match ?? line) {
        guard let line = match ?? line else { return }
        try? await Task.sleep(for: .milliseconds(150))
        guard !Task.isCancelled else { return }
        // The first marked line a third down, at the start of the lines.
        proxy.scrollTo(line, anchor: UnitPoint(x: 0, y: 0.3))
      }
    }
    .accessibilityIdentifier("file-text")
  }

  private func begin(_ number: Int, lines: [String]) {
    let end = number == line ? min(lines.count, max(number, endLine ?? number)) : number
    selection = Selection(comment: SourceComment(path: path, start: number, end: end), lines: lines)
  }
}

/// A source editor of a text file: Save checks that the file did not change
/// on disk after it was read (409: Overwrite, or Reload the disk's text).
private struct FileEditor: View {
  let files: ProjectFiles
  let path: String
  @State var text: String
  @State var version: String
  let line: Int?
  let onSave: (FileContent) -> Void

  @Environment(\.dismiss) private var dismiss
  @State private var saving = false
  @State private var find = 0
  @State private var discard = false
  @State private var original: String?
  @State private var conflict = false
  @State private var error: String?

  var body: some View {
    NavigationStack {
      SourceEditor(text: $text, language: FilePaths.ext(path), find: find, line: line, saving: saving)
        .padding(.horizontal, 8)
        .allowsHitTesting(!saving)
        .onAppear { if original == nil { original = text } }
        .navigationTitle((path as NSString).lastPathComponent)
        .navigationBarTitleDisplayMode(.inline)
        .toolbar {
          ToolbarItem(placement: .cancellationAction) {
            Button("Cancel", role: .cancel) {
              if text == original { dismiss() } else { discard = true }
            }
            .disabled(saving)
            .confirmationDialog("Discard edits?", isPresented: $discard, titleVisibility: .visible) {
              Button("Discard Edits", role: .destructive) { dismiss() }
            }
          }
          ToolbarItem(placement: .primaryAction) {
            Button("Find and Replace", icon: .search) { find += 1 }.disabled(saving)
          }
          ToolbarItem(placement: .confirmationAction) {
            if saving {
              SmithSpinner(size: .md, label: "Saving")
            } else {
              Button("Save") { Task { await save(version: version) } }
            }
          }
        }
        .alert("The File Changed", isPresented: $conflict) {
          Button("Overwrite", role: .destructive) { Task { await save(version: nil) } }
          Button("Reload") { Task { await reload() } }
          Button("Cancel", role: .cancel) {}
        } message: {
          Text("Someone changed the file on disk after you opened it. Overwrite it with your text, or reload it and lose your changes.")
        }
        .alert("Could Not Save", isPresented: Binding(get: { error != nil }, set: { if !$0 { error = nil } })) {
          Button("OK") {}
        } message: {
          Text(error ?? "")
        }
    }
    .interactiveDismissDisabled()
  }

  private func save(version: String?) async {
    guard !saving else { return }
    saving = true
    let text = self.text
    defer { saving = false }
    do {
      let saved = try await files.client.writeFile(cwd: files.cwd, path: path, content: text, version: version)
      onSave(FileContent(path: path, content: text, version: saved))
      dismiss()
    } catch let failure as APIError where failure.status == 409 {
      conflict = true
    } catch {
      self.error = error.localizedDescription
    }
  }

  private func reload() async {
    saving = true
    defer { saving = false }
    do {
      let value = try await files.client.readFile(cwd: files.cwd, path: path)
      text = value.content ?? ""
      original = text
      version = value.version
    } catch {
      self.error = error.localizedDescription
    }
  }
}
