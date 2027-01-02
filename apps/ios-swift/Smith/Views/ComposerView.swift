import PhotosUI
import SwiftUI
import UniformTypeIdentifiers

struct ComposerView: View {
  static let controlHeight: CGFloat = 36

  @Environment(ConversationStore.self) private var store
  @AppStorage("hideThinking") private var hideThinking = false
  private var draft: ComposerDraft { store.composerDraft }
  private var text: String {
    get { draft.text }
    nonmutating set { draft.replace(newValue, skill: draft.skill) }
  }
  private var images: [PromptImage] {
    get { draft.images }
    nonmutating set { draft.images = newValue }
  }
  @State private var menu = ComposerMenu()
  @State private var compacting = false
  @State private var picks: [PhotosPickerItem] = []
  @State private var showPhotos = false
  @State private var showCamera = false
  @State private var showFiles = false
  @State private var showAttach = false
  @State private var afterAttach: AttachAction?
  private var sending: Bool { draft.sending || draft.importing > 0 || store.editingMessage }
  @State private var sent = 0
  @State private var stopped = 0
  @State private var focused = false
  @State private var showQueue = false
  @State private var showModels = false
  @ScaledMetric(relativeTo: .body) private var control = ComposerView.controlHeight
  @Environment(\.dynamicTypeSize) private var typeSize
  private let placeholderText: String?
  private let focusOnAppear: Bool

  init(placeholder: String? = nil, focusOnAppear: Bool = false) {
    placeholderText = placeholder
    self.focusOnAppear = focusOnAppear
  }

  private var hasContent: Bool {
    !text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty || !images.isEmpty || !draft.sourceComments.isEmpty
  }

  var body: some View {
    let state = store.state
    let request = assistRequest
    VStack(spacing: 8) {
      if let error = store.error {
        HStack {
          Label(error, icon: .warning)
            .font(.footnote)
            .foregroundStyle(.red)
          Spacer()
          Button("Dismiss", icon: .close) { store.error = nil }
            .labelStyle(.iconOnly)
            .font(.footnote)
        }
      }
      if !store.queue.isEmpty {
        QueueView(open: $showQueue)
      }
      if menu.shown && menu.request == request {
        ComposerMenuView(menu: menu, apply: apply)
      }
      composer(state)
    }
    .task(id: request) { await menu.load(request, api: store.api) }
    .padding(.horizontal, 12)
    .padding(.top, 8)
    .padding(.bottom, 8)
    .frame(maxWidth: 760)
    .frame(maxWidth: .infinity)
    .photosPicker(
      isPresented: $showPhotos, selection: $picks, maxSelectionCount: ImageProcessing.maxImages,
      matching: .images, preferredItemEncoding: .current)
    .onChange(of: picks) { _, items in load(items) }
    .sheet(isPresented: $showQueue) {
      QueueDrawer()
        .environment(store)
    }
    .alert(
      "Replace Unsent Draft?",
      isPresented: Binding(get: { store.pendingMessageEdit != nil }, set: { if !$0 { store.pendingMessageEdit = nil } }),
      presenting: store.pendingMessageEdit
    ) { item in
      Button("Replace Draft", role: .destructive) { store.edit(item, replacingDraft: true) }
      Button("Cancel", role: .cancel) {}
    } message: { _ in
      Text("Editing this message replaces the text, attachments and line comments in your draft. It also removes the messages after it.")
    }
    .sheet(isPresented: $showModels) {
      ModelSheet()
        .environment(store)
    }
    .task(id: store.state.model?.provider) { store.refreshProviderUsage() }
    .onChange(of: store.state.streaming) { _, streaming in
      if !streaming { store.refreshProviderUsage() }
    }
    .fileImporter(isPresented: $showFiles, allowedContentTypes: [.data], allowsMultipleSelection: true) { result in
      switch result {
      case .success(let urls): loadFiles(urls)
      case .failure(let error): store.error = error.localizedDescription
      }
    }
    #if DEBUG
      .task {
        if UserDefaults.standard.bool(forKey: "openAttach") {
          try? await Task.sleep(for: .seconds(2))
          showAttach = true
        }
      }
    #endif
    .sheet(
      isPresented: $showAttach,
      onDismiss: {
        guard let action = afterAttach else { return }
        afterAttach = nil
        switch action {
        case .camera: showCamera = true
        case .allPhotos: showPhotos = true
        case .files: showFiles = true
        case .paste: pasteFromMenu()
        }
      }
    ) {
      AttachPanel(
        onAdd: { datas in
          add(datas)
          showAttach = false
        },
        onAction: { action in
          afterAttach = action
          showAttach = false
        }
      )
      .equatable()
      .presentationDetents([.height(300), .large])
      .presentationDragIndicator(.visible)
    }
    .fullScreenCover(isPresented: $showCamera) {
      CameraPicker { data in add([data]) }
        .ignoresSafeArea()
    }
    .onChange(of: store.composerFill) { _, fill in
      guard fill != nil else { return }
      menu.dismiss()
      focused = true
    }
    .sensoryFeedback(.impact(weight: .light), trigger: sent)
    .sensoryFeedback(.impact(weight: .medium), trigger: stopped)
    .task {
      guard focusOnAppear else { return }
      try? await Task.sleep(for: .milliseconds(400))
      focused = true
    }
  }

  private func placeholder(_ state: ConversationState) -> String {
    if let placeholderText { return placeholderText }
    if state.waitsForAnswer { return "Type your answer…" }
    if state.streaming { return "Queue a message…" }
    return "Reply to Smith…"
  }

  private func composer(_ state: ConversationState) -> some View {
    @Bindable var draft = draft
    return VStack(alignment: .leading, spacing: 10) {
      if let skill = draft.skill {
        Button { draft.skill = nil } label: {
          HStack {
            Image(systemName: "sparkles")
            Text(skill).lineLimit(1)
            Image(icon: .close)
          }
          .font(.subheadline)
          .padding(.horizontal, 12)
          .padding(.vertical, 6)
          .background(.thinMaterial, in: .capsule)
          .frame(minHeight: 44)
        }
        .accessibilityLabel("Remove skill \(skill)")
      }
      if draft.importing > 0 || compacting || store.editingMessage {
        HStack {
          ProgressView().controlSize(.small)
          Text(store.editingMessage ? "Editing message…" : draft.importing > 0 ? "Attaching files…" : "Compacting…")
            .font(.footnote)
        }
      }
      if !draft.sourceComments.isEmpty {
        ScrollView(.horizontal) {
          HStack(spacing: 8) {
            ForEach(draft.sourceComments) { comment in
              SourceCommentChip(comment: comment, draft: draft)
            }
          }
        }
        .scrollIndicators(.hidden)
      }
      if !images.isEmpty || !store.editPreviews.isEmpty {
        attachments
      }
      ComposerTextView(
        text: $draft.text, placeholder: placeholder(state), focused: $focused, selection: $draft.selection,
        menuOpen: menu.shown && menu.request == assistRequest, onKey: handleKey,
        maxLines: menu.shown ? 3 : 8, onPasteImages: add
      )
      .id(ObjectIdentifier(draft))
      .padding(.horizontal, 4)
      toolbar(state)
    }
    .padding(.top, 14)
    .padding(.horizontal, 12)
    .padding(.bottom, 10)
    .glassEffect(.regular.interactive(), in: .rect(cornerRadius: 26))
    .contentShape(.rect(cornerRadius: 26))
    .onTapGesture { focused = true }
    #if DEBUG
      .task {
        let mode = UserDefaults.standard.string(forKey: "keyboardCycle")
        if mode == "fast" {
          try? await Task.sleep(for: .seconds(3))
          for index in 0..<10 {
            focused = index % 2 == 0
            try? await Task.sleep(for: .seconds(0.25))
          }
          for index in 0..<4 {
            try? await Task.sleep(for: .seconds(1.5))
            focused = index % 2 == 0
          }
          return
        }
        guard UserDefaults.standard.bool(forKey: "keyboardCycle") else { return }
        for value in [true, false, true] {
          try? await Task.sleep(for: .seconds(3))
          focused = value
        }
      }
      .task {
        if let value = UserDefaults.standard.string(forKey: "prefill") { text = value }
      }
      .task {
        guard UserDefaults.standard.bool(forKey: "openQueue") else { return }
        for _ in 0..<40 where !showQueue {
          if !store.queue.isEmpty { showQueue = true }
          try? await Task.sleep(for: .seconds(0.5))
        }
      }
      .task {
        guard UserDefaults.standard.bool(forKey: "editLast") else { return }
        try? await Task.sleep(for: .seconds(3))
        let last = store.state.items.reversed().lazy.compactMap { item -> UserItem? in
          if case .user(let user) = item, user.forkEntryId != nil { return user }
          return nil
        }.first
        if let last { store.edit(last) }
      }
      .task {
        try? await Task.sleep(for: .seconds(2))
        if UserDefaults.standard.bool(forKey: "openModels") { showModels = true }
      }
      .onReceive(NotificationCenter.default.publisher(for: .debugCycleStep)) { note in
        switch note.object as? String {
        case "keyboard": focused = true
        case "send":
          focused = true
          text = "Short reply, no tools"
          send(nil)
        default: break
        }
      }
      .task {
        guard let message = UserDefaults.standard.string(forKey: "autoSend") else { return }
        try? await Task.sleep(for: .seconds(3))
        focused = true
        try? await Task.sleep(for: .seconds(3))
        text = message
        send(nil)
      }
    #endif
    .accessibilityElement(children: .contain)
    .accessibilityIdentifier("composer-box")
  }

  private func toolbar(_ state: ConversationState) -> some View {
    HStack(spacing: 8) {
      attachMenu(size: control)
      modelButton(state)
      Spacer(minLength: 0)
      actionButton(streaming: state.streaming, answers: state.waitsForAnswer, size: control)
    }
    .frame(minHeight: control)
  }

  @ViewBuilder
  private func modelButton(_ state: ConversationState) -> some View {
    let hasModels = !state.availableModels.isEmpty
    let model = hasModels ? state.model.map { ModelOption.shortLabel($0, in: state.availableModels) } ?? "Model" : nil
    let effort = state.availableThinkingLevels.isEmpty ? nil : state.thinkingLevel.map(Self.effortLabel)
    if model != nil || effort != nil {
      Button {
        showModels = true
      } label: {
        ViewThatFits(in: .horizontal) {
          HStack(spacing: 5) {
            if let model { Text(model).lineLimit(1).fixedSize() }
            if let effort, model == nil || !typeSize.isAccessibilitySize {
              Text(effort).lineLimit(1).foregroundStyle(.secondary).fixedSize()
            }
          }
          Text(model ?? effort ?? "")
            .lineLimit(1)
            .truncationMode(.tail)
            .foregroundStyle(model == nil ? .secondary : .primary)
        }
        .font(.subheadline.weight(.medium))
        .padding(.horizontal, 12)
        .frame(height: control)
        .background(Capsule().fill(Color(.tertiarySystemFill)))
        .contentShape(.capsule.inset(by: -max(0, (44 - control) / 2)))
      }
      .buttonStyle(.plain)
      .foregroundStyle(.primary)
      .accessibilityLabel(
        [model.map { "Model, \($0)" } ?? "Model", effort.map { "effort \($0)" }].compactMap { $0 }.joined(
          separator: ", "))
      .accessibilityHint("Shows the models and the effort")
      .accessibilityIdentifier("model-button")
    }
  }

  private func attachMenu(size: CGFloat) -> some View {
    AttachButton(size: size) { showAttach = true }
      .equatable()
  }

  static func effortLabel(_ level: String) -> String {
    level == "xhigh" ? "Extra High" : level.capitalized
  }

  @ViewBuilder
  private func actionButton(streaming: Bool, answers: Bool, size: CGFloat) -> some View {
    if answers && hasContent {
      Button {
        send(.steer)
      } label: {
        CircleIcon(symbol: .send, fill: Color.accentColor, foreground: .white, size: size)
      }
      .buttonStyle(.plain)
      .disabled(sending)
      .accessibilityLabel("Send Answer")
    } else if streaming {
      HStack(spacing: 8) {
        Button {
          send(.followUp)
        } label: {
          RoundFace(style: .gray, size: size) { Image(icon: .followUp).roundGlyph(size: size) }
        }
        .buttonStyle(.plain)
        .disabled(!hasContent || sending)
        .opacity(hasContent && !sending ? 1 : 0.5)
        .accessibilityLabel("Follow-up")
        .accessibilityHint("Sends the message after this turn")
        Button {
          send(.steer)
        } label: {
          RoundFace(style: .gray, size: size) { Image(icon: .steer).roundGlyph(size: size) }
        }
        .buttonStyle(.plain)
        .disabled(!hasContent || sending)
        .opacity(hasContent && !sending ? 1 : 0.5)
        .accessibilityLabel("Steer")
        .accessibilityHint("Sends the message into this turn")
        Button {
          stopped += 1
          Task { await store.abort() }
        } label: {
          RoundFace(style: .filled(Color(.systemRed)), size: size) {
            Image(icon: .stop).roundGlyph(size: size).foregroundStyle(.white)
          }
        }
        .buttonStyle(.plain)
        .accessibilityLabel("Stop")
      }
    } else {
      let enabled = hasContent && !sending
      Button {
        send(nil)
      } label: {
        CircleIcon(
          symbol: .send, fill: enabled ? Color.accentColor : Color(.tertiarySystemFill),
          foreground: enabled ? .white : Color(.tertiaryLabel), size: size)
      }
      .buttonStyle(.plain)
      .disabled(!enabled)
      .accessibilityLabel("Send")
    }
  }

  private var attachments: some View {
    ScrollView(.horizontal, showsIndicators: false) {
      HStack(spacing: 8) {
        ForEach(store.editPreviews.keys.sorted(), id: \.self) { index in
          if let image = store.editPreviews[index] {
            RemoteImage(url: store.client.resource(image.url)) { _ in Color(.secondarySystemBackground) }
              .frame(width: 64, height: 64)
              .clipShape(.rect(cornerRadius: 12))
              .overlay(alignment: .topTrailing) {
                Button { store.removeEditPreview(index) } label: {
                  Image(icon: .close).font(.caption2.weight(.bold)).foregroundStyle(.white)
                    .frame(width: 20, height: 20).background(.black.opacity(0.6), in: .circle)
                    .padding(4).frame(width: 44, height: 44, alignment: .topTrailing).contentShape(.rect)
                }
                .accessibilityLabel("Remove Photo \(index + 1)")
              }
              .id(image.url)
          }
        }
        ForEach(Array(images.enumerated()), id: \.element.id) { index, image in
          if let picture = UIImage(data: image.data) {
            Image(uiImage: picture)
              .resizable()
              .scaledToFill()
              .frame(width: 64, height: 64)
              .clipShape(.rect(cornerRadius: 12))
              .overlay {
                RoundedRectangle(cornerRadius: 12).stroke(.separator, lineWidth: 0.5)
              }
              .overlay(alignment: .topTrailing) {
                Button {
                  withAnimation(.snappy) { images.removeAll { $0.id == image.id } }
                } label: {
                  Image(icon: .close)
                    .font(.caption2.weight(.bold))
                    .foregroundStyle(.white)
                    .frame(width: 20, height: 20)
                    .background(.black.opacity(0.6), in: .circle)
                    .padding(4)
                    .frame(width: 44, height: 44, alignment: .topTrailing)
                    .contentShape(.rect)
                }
                .accessibilityLabel("Remove Photo \(index + 1)")
              }
              .accessibilityElement(children: .contain)
              .accessibilityLabel("Attached image \(index + 1)")
          }
        }
      }
      .padding(.horizontal, 2)
    }
  }

  private func add(_ datas: [Data]) { process(datas, for: store) }

  private func process(_ datas: [Data], for store: ConversationStore) {
    let draft = store.composerDraft
    draft.importing += 1
    Task { [store] in
      defer { draft.importing -= 1 }
      let processed = await Task.detached(priority: .userInitiated) {
        datas.compactMap { ImageProcessing.promptImage(from: $0) }
      }.value
      withAnimation(.snappy) {
        draft.images = Array((draft.images + processed).prefix(ImageProcessing.maxImages))
        if processed.count != datas.count { store.error = "Could not read one or more photos." }
      }
    }
  }

  private func pasteFromMenu() {
    let providers = UIPasteboard.general.itemProviders
    let draft = draft
    draft.importing += 1
    Task { [store] in
      defer { draft.importing -= 1 }
      var datas: [Data] = []
      for provider in providers {
        if let data = await PastingTextView.imageData(from: provider) { datas.append(data) }
      }
      if datas.isEmpty { store.error = "Could not paste the image." }
      else { process(datas, for: store) }
    }
  }

  private func load(_ items: [PhotosPickerItem]) {
    guard !items.isEmpty else { return }
    picks = []
    let draft = draft
    draft.importing += 1
    Task { [store] in
      defer { draft.importing -= 1 }
      var datas: [Data] = []
      for item in items {
        if let data = try? await item.loadTransferable(type: Data.self) { datas.append(data) }
      }
      if datas.count != items.count { store.error = "Could not load one or more photos." }
      process(datas, for: store)
    }
  }

  private func loadFiles(_ urls: [URL]) {
    let draft = draft
    draft.importing += 1
    Task { [store] in
      defer { draft.importing -= 1 }
      var failures: [String] = []
      for url in urls {
        let scoped = url.startAccessingSecurityScopedResource()
        defer { if scoped { url.stopAccessingSecurityScopedResource() } }
        do {
          let type = UTType(filenameExtension: url.pathExtension)
          if let type, [.png, .jpeg, .gif, .webP, .heic, .heif].contains(type) {
            guard draft.images.count < ImageProcessing.maxImages else {
              throw APIError(status: 0, message: "Attach up to \(ImageProcessing.maxImages) images.")
            }
            let image = try await Task.detached(priority: .userInitiated) {
              ImageProcessing.promptImage(from: try Data(contentsOf: url, options: .mappedIfSafe))
            }.value
            guard let image else { throw APIError(status: 0, message: "Could not read the image.") }
            draft.images.append(image)
          } else {
            let path = try await store.client.upload(url, context: store.api.context)
            draft.append(path: path)
          }
        } catch { failures.append("\(url.lastPathComponent): \(error.localizedDescription)") }
      }
      if !failures.isEmpty { store.error = failures.joined(separator: "\n") }
      if self.draft === draft { focused = true }
    }
  }

  private var commands: [ComposerCommand] {
    ComposerCommand.commands(skills: store.composerSkills, hideThinking: hideThinking || store.state.hideThinkingBlock,
                             hideTools: store.hideToolBlocks)
  }

  private var assistRequest: ComposerMenu.Request {
    let query = focused ? ComposerQuery.current(text, selection: draft.selection, hasSkill: draft.skill != nil) : nil
    return ComposerMenu.Request(store: ObjectIdentifier(store), query: query, commands: query?.kind == .slash ? commands : [])
  }

  private func apply(_ item: ComposerMenu.Item) {
    guard let request = menu.request, request == assistRequest, let query = request.query else { return }
    menu.dismiss()
    switch item {
    case .command(let command):
      if let skill = command.skill { draft.replace("", skill: skill) }
      else { draft.replace(String(text.prefix(while: \.isWhitespace)) + "/\(command.name) ") }
    case .upload, .match:
      let match: ComposerMatch?
      if case .match(let value) = item { match = value } else { match = nil }
      guard let (next, caret) = query.replacement(match, in: text) else { return }
      draft.text = next
      draft.selection = caret
      if match == nil { showFiles = true }
    }
    focused = true
  }

  private func handleKey(_ key: ComposerKey) {
    switch key {
    case .next: menu.move(1)
    case .previous: menu.move(-1)
    case .dismiss: menu.dismiss()
    case .accept:
      if let item = menu.selected { apply(item) }
    case .send, .followUp:
      if let item = menu.selected, menu.request == assistRequest, menu.request?.query?.kind != .slash {
        apply(item)
      } else if store.state.waitsForAnswer { send(.steer) }
      else if store.state.streaming { send(key == .followUp ? .followUp : .steer) }
      else { send(nil) }
    case .backspace:
      if draft.skill != nil { draft.skill = nil }
      else if !images.isEmpty { images.removeLast() }
    }
  }

  private func runCommand() -> Bool {
    guard draft.skill == nil, let parsed = ComposerCommand.parse(text) else { return false }
    let args = parsed.args.trimmingCharacters(in: .whitespacesAndNewlines)
    var command = commands.first { $0.name == parsed.name }
    if ["show-tools", "hide-tools", "show-thinking", "hide-thinking"].contains(parsed.name) {
      command = ComposerCommand(name: parsed.name, detail: "")
    }
    if command == nil, menu.request == assistRequest, case .command(let selected) = menu.selected {
      command = selected
    }
    guard let command else { return false }
    if let skill = command.skill {
      guard args.isEmpty else { return false }
      draft.replace("", skill: skill)
      return true
    }
    let name = command.name
    if store.api.isDraft && !["login", "logout", "show-tools", "hide-tools", "show-thinking", "hide-thinking"].contains(name) {
      store.error = "Start the agent before using /\(name)."
    } else if !args.isEmpty && ["login", "logout", "clone", "fork", "tree"].contains(name) {
      store.error = "/\(name) does not take arguments."
    } else if !images.isEmpty && ["compact", "clone"].contains(name) {
      store.error = "Remove the images before using /\(name)."
    } else if name == "compact" && (compacting || store.state.compacting) {
      store.error = "The conversation is already compacting."
    } else {
      draft.replace("")
      menu.dismiss()
      focused = false
      if name == "compact" {
        compacting = true
        Task { [store] in
          defer { compacting = false }
          do {
            if try await !store.api.compactConversation() { store.error = "There was nothing to compact." }
          } catch { store.error = error.localizedDescription }
        }
      } else {
        store.slashAction = SlashAction(name: name, args: args)
      }
    }
    return true
  }

  private func send(_ behavior: AgentAPI.StreamingBehavior?) {
    guard hasContent, !sending else { return }
    guard !runCommand() else { return }
    let draft = draft
    let original = draft.serialized
    let comments = draft.takeSourceComments()
    let message = SourceComment.prompt(text: original, comments: comments)
    let sentImages = images
    draft.sending = true
    draft.replace("")
    draft.images = []
    focused = false
    sent += 1
    let outgoing = store.beginSend(message, images: sentImages, behavior: behavior)
    Task { [store] in
      do {
        try await store.send(message, images: sentImages, behavior: behavior, outgoing: outgoing)
      } catch {
        let next = draft.serialized
        draft.restore(original + (next.isEmpty ? "" : "\n" + next))
        draft.images = sentImages + draft.images
        draft.restoreSourceComments(comments)
        store.error = error.localizedDescription
      }
      draft.sending = false
    }
  }
}

private struct CircleIcon: View {
  let symbol: Icon
  let fill: Color
  let foreground: Color
  let size: CGFloat

  var body: some View {
    RoundFace(style: .filled(fill), size: size) {
      Image(icon: symbol).roundGlyph(size: size).foregroundStyle(foreground)
    }
  }
}

private struct RoundFace<Glyph: View>: View {
  enum Style {
    case filled(Color)
    case gray
  }

  let style: Style
  let size: CGFloat
  @ViewBuilder let glyph: () -> Glyph

  var body: some View {
    glyph()
      .frame(width: size, height: size)
      .background {
        switch style {
        case .filled(let color):
          Circle().fill(color)
        case .gray:
          Circle().fill(Color(.tertiarySystemFill))
        }
      }
      .contentShape(.rect.inset(by: -max(0, (44 - size) / 2)))
  }
}

extension Image {
  fileprivate func roundGlyph(size: CGFloat) -> some View {
    font(.system(size: size * 0.45))
  }
}

private struct CameraPicker: UIViewControllerRepresentable {
  let onPicture: (Data) -> Void
  @Environment(\.dismiss) private var dismiss

  func makeUIViewController(context: Context) -> UIImagePickerController {
    let picker = UIImagePickerController()
    picker.sourceType = .camera
    picker.delegate = context.coordinator
    return picker
  }

  func updateUIViewController(_ controller: UIImagePickerController, context: Context) {}

  func makeCoordinator() -> Coordinator { Coordinator(parent: self) }

  final class Coordinator: NSObject, UIImagePickerControllerDelegate, UINavigationControllerDelegate {
    let parent: CameraPicker
    init(parent: CameraPicker) { self.parent = parent }

    func imagePickerController(
      _ picker: UIImagePickerController, didFinishPickingMediaWithInfo info: [UIImagePickerController.InfoKey: Any]
    ) {
      if let image = info[.originalImage] as? UIImage, let data = image.jpegData(compressionQuality: 0.9) {
        parent.onPicture(data)
      }
      parent.dismiss()
    }

    func imagePickerControllerDidCancel(_ picker: UIImagePickerController) {
      parent.dismiss()
    }
  }
}


#if DEBUG
  extension Notification.Name {
    static let debugCycleStep = Notification.Name("debugCycleStep")
  }
#endif

private struct AttachButton: View, Equatable {
  let size: CGFloat
  let open: () -> Void

  nonisolated static func == (left: AttachButton, right: AttachButton) -> Bool { left.size == right.size }

  var body: some View {
    Button(action: open) {
      RoundFace(style: .gray, size: size) {
        Image(icon: .attach).roundGlyph(size: size)
      }
    }
    .buttonStyle(.plain)
    .foregroundStyle(.primary)
    .accessibilityLabel("Attach")
    .accessibilityIdentifier("attach-button")
  }
}
