import PhotosUI
import SwiftUI
import UniformTypeIdentifiers

/// The composer, like the Claude app: one rounded container with the
/// attachments, the text, and a toolbar row (attach, the model and its
/// effort, Send or Stop). The queue sits above it. The context and usage
/// meters are at the top of the Agent tab.
struct ComposerView: View {
  /// The height of the composer's controls and of the Model sheet's
  /// effort pills (scaled with Dynamic Type, relative to the body), so that
  /// both follow the text size together. Their tap areas are at least 44 pt.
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
  /// The attach panel, and what to do when it has closed.
  @State private var showAttach = false
  @State private var afterAttach: AttachAction?
  private var sending: Bool { draft.sending || draft.importing > 0 || store.editingMessage }
  @State private var sent = 0
  @State private var stopped = 0
  @State private var focused = false
  @State private var showQueue = false
  @State private var showModels = false
  /// The controls' size (36 pt, as the Claude app's): "+", the model
  /// pill's height, Send, Stop, Follow-up, Steer. Each taps in 44 pt.
  @ScaledMetric(relativeTo: .body) private var control = ComposerView.controlHeight
  @Environment(\.dynamicTypeSize) private var typeSize
  /// The New Agent composer's text ("What should the agent do?").
  private let placeholderText: String?
  /// Show the keyboard when it appears (New Agent).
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
    // Here and not in QueueView: the drawer stays open while the server
    // holds and writes the queue again, when it can be empty for a moment.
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
        .composerSheet()
    }
    // The 5h and weekly usage change with each request: get them for the
    // model's provider, and again when a turn ends.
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
        // `-openAttach YES`: open the attach panel (checks on a device).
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

  // MARK: - Container

  private func placeholder(_ state: ConversationState) -> String {
    if let placeholderText { return placeholderText }
    if state.waitsForAnswer { return "Type your answer…" }
    if state.streaming { return "Queue a message…" }
    return "Reply to Smith…"
  }

  /// One Liquid Glass container: the images, the text, and the toolbar row.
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
    // Interactive (the press effect). It took the touches in its area also
    // under a menu that opened over it, so "+" opens a sheet, not a menu.
    .glassEffect(.regular.interactive(), in: .rect(cornerRadius: 26))
    .contentShape(.rect(cornerRadius: 26))
    .onTapGesture { focused = true }
    #if DEBUG
      // Checks of the keyboard motion: `-keyboardCycle YES` shows, hides,
      // and shows the keyboard, 3 s apart; `-keyboardCycle fast` changes it
      // 10 times quickly, then 4 times slowly.
      .task {
        let mode = UserDefaults.standard.string(forKey: "keyboardCycle")
        if mode == "fast" {
          // 10 quick changes, then 4 slow ones.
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
      // Check of the buttons with text: `-prefill <text>` puts it in.
      .task {
        if let value = UserDefaults.standard.string(forKey: "prefill") { text = value }
      }
      // Check of the queue drawer: `-openQueue YES` opens it once rows
      // are queued.
      .task {
        guard UserDefaults.standard.bool(forKey: "openQueue") else { return }
        for _ in 0..<40 where !showQueue {
          if !store.queue.isEmpty { showQueue = true }
          try? await Task.sleep(for: .seconds(0.5))
        }
      }
      // Check of Edit: `-editLast YES` edits your last message, as its
      // context menu does.
      .task {
        guard UserDefaults.standard.bool(forKey: "editLast") else { return }
        try? await Task.sleep(for: .seconds(3))
        let last = store.state.items.reversed().lazy.compactMap { item -> UserItem? in
          if case .user(let user) = item, user.forkEntryId != nil { return user }
          return nil
        }.first
        if let last { store.edit(last) }
      }
      // Check of the model sheet: `-openModels YES` opens it.
      .task {
        try? await Task.sleep(for: .seconds(2))
        if UserDefaults.standard.bool(forKey: "openModels") { showModels = true }
      }
      // The steps of `-openCycle` (see `MainView`).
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
      // Checks of the place of a sent message: `-autoSend <text>` focuses
      // the composer, then sends the text, 3 s apart.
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

  // MARK: - Toolbar

  private func toolbar(_ state: ConversationState) -> some View {
    HStack(spacing: 8) {
      attachMenu(size: control)
      modelButton(state)
      Spacer(minLength: 0)
      actionButton(streaming: state.streaming, answers: state.waitsForAnswer, size: control)
    }
    .frame(minHeight: control)
  }

  /// The model and its effort, right of "+", in the same gray capsule
  /// face: "Opus 5.5 Medium", the effort faded. It opens the model sheet.
  /// The model name truncates first; at the accessibility text sizes the
  /// effort goes (it stays in the VoiceOver label and the sheet).
  @ViewBuilder
  private func modelButton(_ state: ConversationState) -> some View {
    let hasModels = !state.availableModels.isEmpty
    let model = hasModels ? state.model.map { ModelOption.shortLabel($0, in: state.availableModels) } ?? "Model" : nil
    let effort = state.availableThinkingLevels.isEmpty ? nil : state.thinkingLevel.map(Self.effortLabel)
    if model != nil || effort != nil {
      Button {
        showModels = true
      } label: {
        // The model and the effort when both fit; else the model alone
        // (truncated at worst), as the model says more than the effort.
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
        // 44 pt to tap (HIG); the 8 pt gaps leave room for it.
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

  /// The "+" button: it opens the attach panel. Its own view, compared by
  /// its size, so a streaming change does not build it again.
  private func attachMenu(size: CGFloat) -> some View {
    AttachButton(size: size) { showAttach = true }
      .equatable()
  }

  static func same(_ left: ModelOption, _ right: ModelOption) -> Bool {
    left.id == right.id && (left.provider == nil || right.provider == nil || left.provider == right.provider)
  }

  /// The models by provider, in the order of the list.
  static func providerGroups(_ models: [ModelOption]) -> [(provider: String, models: [ModelOption])] {
    var groups: [(provider: String, models: [ModelOption])] = []
    for model in models {
      let provider = model.group
      if let index = groups.firstIndex(where: { $0.provider == provider }) {
        groups[index].models.append(model)
      } else {
        groups.append((provider, [model]))
      }
    }
    return groups
  }

  static func effortLabel(_ level: String) -> String {
    level == "xhigh" ? "Extra High" : level.capitalized
  }

  @ViewBuilder
  private func actionButton(streaming: Bool, answers: Bool, size: CGFloat) -> some View {
    if answers && hasContent {
      // A question waits: Send answers it (a steer, which the server takes
      // as the answer), and nothing is queued.
      Button {
        send(.steer)
      } label: {
        CircleIcon(symbol: .send, fill: Color.accentColor, foreground: .white, size: size)
      }
      .buttonStyle(.plain)
      .disabled(sending)
      .accessibilityLabel("Send Answer")
    } else if streaming {
      // As on the web: Follow-up (after the turn), Steer (into this turn),
      // and Stop.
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

  // MARK: - Attachments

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
                    // 44 pt to tap, inside the photo's corner.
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

  /// Add images (pasted, picked, or taken), processed off the main actor.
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

  // MARK: - Suggestions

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

  /// Consume built-ins locally. Never forward a management command as a model prompt.
  private func runCommand() -> Bool {
    guard draft.skill == nil, let parsed = ComposerCommand.parse(text) else { return false }
    let args = parsed.args.trimmingCharacters(in: .whitespacesAndNewlines)
    var command = commands.first { $0.name == parsed.name }
    // An explicit visibility command is local even if its opposite is suggested.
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

  // MARK: - Send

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
    // The keyboard goes away, so that the message you sent can sit at the
    // top of the view with the reply under it.
    focused = false
    sent += 1
    // The message shows now, in this frame (it does not wait for the
    // server), and moves to the top with the keyboard's going.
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

/// A filled circle with a symbol: Send, Stop.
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

/// The face of the composer's round buttons (+, Send, Follow-up, Steer,
/// Stop): one diameter, one hit area, and glyphs of one size and weight.
private struct RoundFace<Glyph: View>: View {
  enum Style {
    case filled(Color)
    /// The gray circle of +, Follow-up, and Steer.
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
      // A hit area of at least 44 pt (HIG), without a larger layout.
      .contentShape(.rect.inset(by: -max(0, (44 - size) / 2)))
  }
}

extension Image {
  /// The glyph of a round button: 45% of the button (a Lucide icon has one
  /// stroke width at every weight).
  fileprivate func roundGlyph(size: CGFloat) -> some View {
    font(.system(size: size * 0.45))
  }
}

/// The camera, for one picture.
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
    /// A step of `-openCycle`: "agentTab", "keyboard", "send", "scrollUp".
    static let debugCycleStep = Notification.Name("debugCycleStep")
  }
#endif

/// The composer's "+" (see `ComposerView.attachMenu`).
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
