import PhotosUI
import SwiftUI
import UniformTypeIdentifiers

/// The composer, like the Claude app: one rounded container with the
/// attachments, the text, and a toolbar row (attach, model, thinking,
/// context use, Send or Stop). The queue sits above it.
struct ComposerView: View {
  @Environment(ConversationStore.self) private var store
  @State private var text = ""
  @State private var images: [PromptImage] = []
  @State private var picks: [PhotosPickerItem] = []
  @State private var showPhotos = false
  @State private var showCamera = false
  @State private var showFiles = false
  /// The attach panel, and what to do when it has closed.
  @State private var showAttach = false
  @State private var afterAttach: AttachAction?
  @State private var sending = false
  @State private var sent = 0
  @State private var stopped = 0
  @State private var focused = false
  @State private var showQueue = false
  @State private var showUsage = false
  @State private var showModels = false
  @ScaledMetric(relativeTo: .body) private var control: CGFloat = 32

  private var hasContent: Bool {
    !text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty || !images.isEmpty
  }

  var body: some View {
    let state = store.state
    VStack(spacing: 8) {
      if let error = store.error {
        HStack {
          Label(error, systemImage: "exclamationmark.triangle.fill")
            .font(.footnote)
            .foregroundStyle(.red)
          Spacer()
          Button("Dismiss", systemImage: "xmark") { store.error = nil }
            .labelStyle(.iconOnly)
            .font(.footnote)
        }
      }
      if !state.pending.isEmpty {
        QueueView(open: $showQueue)
      }
      composer(state)
      statusRow(state)
        .padding(.horizontal, 12)
    }
    .padding(.horizontal, 12)
    .padding(.top, 8)
    .padding(.bottom, 6)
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
    .sheet(isPresented: $showUsage) {
      UsageSheet()
        .environment(store)
        .composerSheet()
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
    .fileImporter(isPresented: $showFiles, allowedContentTypes: [.image], allowsMultipleSelection: true) {
      result in
      if case .success(let urls) = result { loadFiles(urls) }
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
      guard let fill else { return }
      if let value = fill.text { text = value }
      if !fill.images.isEmpty { images = fill.images }
      focused = true
    }
    .sensoryFeedback(.impact(weight: .light), trigger: sent)
    .sensoryFeedback(.impact(weight: .medium), trigger: stopped)
  }

  // MARK: - Container

  private func placeholder(_ state: ConversationState) -> String {
    if state.waitsForAnswer { return "Type your answer…" }
    if state.streaming { return "Queue a message…" }
    return "Reply to Smith…"
  }

  /// One Liquid Glass container: the images, the text, and the toolbar row.
  private func composer(_ state: ConversationState) -> some View {
    VStack(alignment: .leading, spacing: 10) {
      if !images.isEmpty {
        attachments
      }
      ComposerTextView(text: $text, placeholder: placeholder(state), focused: $focused, onPasteImages: add)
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
          if !store.state.pending.isEmpty { showQueue = true }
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
        if let last { await store.edit(last) }
      }
      // Checks of the composer sheets: `-openUsage YES` and `-openModels
      // YES` open them.
      .task {
        try? await Task.sleep(for: .seconds(2))
        if UserDefaults.standard.bool(forKey: "openUsage") { showUsage = true }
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
      Spacer(minLength: 0)
      actionButton(streaming: state.streaming, answers: state.waitsForAnswer, size: control)
    }
    .frame(minHeight: control)
  }

  // MARK: - Status row

  /// The row under the composer: one Liquid Glass capsule for the model
  /// and the effort (it opens the model sheet), and one for the usage (it
  /// opens the usage sheet). On a narrow row the usage drops its labels,
  /// then its percents; it never wraps.
  @ViewBuilder
  private func statusRow(_ state: ConversationState) -> some View {
    let hasModels = !state.availableModels.isEmpty
    let model = hasModels ? state.model.map { ModelOption.shortLabel($0, in: state.availableModels) } ?? "Model" : nil
    let effort = state.availableThinkingLevels.isEmpty ? nil : state.thinkingLevel.map(Self.effortLabel)
    let usage = UsageView(state.contextUsage, windows: store.providerUsage)
    if model != nil || effort != nil || usage != nil {
      GlassEffectContainer(spacing: 8) {
        // Narrower and narrower: the gauge labels go first; then the
        // percents (they stay in the accessibility values and the usage
        // sheet); at last the effort, and the model name truncates.
        ViewThatFits(in: .horizontal) {
          statusRow(model: model, effort: effort, usage: usage, style: .full)
          statusRow(model: model, effort: effort, usage: usage, style: .bars)
          statusRow(model: model, effort: effort, usage: usage, style: .barsOnly)
          statusRow(model: model, effort: nil, usage: usage, style: .barsOnly)
        }
      }
      .font(.footnote)
    }
  }

  private func statusRow(model: String?, effort: String?, usage: UsageView?, style: UsageGauges.Style)
    -> some View
  {
    HStack(spacing: 8) {
      if model != nil || effort != nil {
        let text = [model, effort].compactMap { $0 }.joined(separator: " · ")
        Button {
          showModels = true
        } label: {
          HStack(spacing: 4) {
            Text(text)
              .lineLimit(1)
              .truncationMode(.tail)
            Image(systemName: "chevron.down")
              .font(.caption2.weight(.semibold))
              .foregroundStyle(.secondary)
          }
          .frame(minHeight: Self.statusHeight)
        }
        .buttonStyle(.glass)
        .accessibilityLabel(effort == nil ? "Model" : "Model and effort")
        .accessibilityValue(text)
        .accessibilityHint("Shows the models and the effort")
        // The model name truncates last, in the narrowest row.
        .layoutPriority(-1)
      }
      Spacer(minLength: 0)
      if let usage {
        Button {
          showUsage = true
        } label: {
          UsageGauges(view: usage, style: style)
            .frame(minHeight: Self.statusHeight)
        }
        .buttonStyle(.glass)
        .fixedSize()
        .accessibilityHint("Shows the context and the usage limits")
      }
    }
  }

  /// The height of the content of the status capsules (the glass style
  /// adds its padding: about 32 pt in all).
  private static let statusHeight: CGFloat = 18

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
        CircleIcon(symbol: "arrow.up", fill: Color.accentColor, foreground: .white, size: size)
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
          RoundFace(style: .gray, size: size) { ListGlyph(kind: .listEnd, size: size) }
        }
        .buttonStyle(.plain)
        .disabled(!hasContent || sending)
        .opacity(hasContent && !sending ? 1 : 0.5)
        .accessibilityLabel("Follow-up")
        .accessibilityHint("Sends the message after this turn")
        Button {
          send(.steer)
        } label: {
          RoundFace(style: .gray, size: size) { ListGlyph(kind: .listStart, size: size) }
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
            Image(systemName: "stop.fill").roundGlyph(size: size).foregroundStyle(.white)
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
          symbol: "arrow.up", fill: enabled ? Color.accentColor : Color(.tertiarySystemFill),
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
                  Image(systemName: "xmark")
                    .font(.caption2.weight(.bold))
                    .foregroundStyle(.white)
                    .frame(width: 20, height: 20)
                    .background(.black.opacity(0.6), in: .circle)
                }
                .padding(4)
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
  private func add(_ datas: [Data]) {
    Task {
      let processed = await Task.detached(priority: .userInitiated) {
        datas.compactMap { ImageProcessing.promptImage(from: $0) }
      }.value
      withAnimation(.snappy) {
        images = Array((images + processed).prefix(ImageProcessing.maxImages))
      }
    }
  }

  private func pasteFromMenu() {
    let providers = UIPasteboard.general.itemProviders
    Task {
      var datas: [Data] = []
      for provider in providers {
        if let data = await PastingTextView.imageData(from: provider) { datas.append(data) }
      }
      add(datas)
    }
  }

  private func load(_ items: [PhotosPickerItem]) {
    guard !items.isEmpty else { return }
    picks = []
    Task {
      var datas: [Data] = []
      for item in items {
        if let data = try? await item.loadTransferable(type: Data.self) { datas.append(data) }
      }
      add(datas)
    }
  }

  private func loadFiles(_ urls: [URL]) {
    let datas = urls.compactMap { url -> Data? in
      let scoped = url.startAccessingSecurityScopedResource()
      defer { if scoped { url.stopAccessingSecurityScopedResource() } }
      return try? Data(contentsOf: url)
    }
    add(datas)
  }

  // MARK: - Send

  private func send(_ behavior: AgentAPI.StreamingBehavior?) {
    guard hasContent, !sending else { return }
    let message = text.trimmingCharacters(in: .whitespacesAndNewlines)
    let sentImages = images
    text = ""
    images = []
    // The keyboard goes away, so that the message you sent can sit at the
    // top of the view with the reply under it. The content does not follow
    // the keyboard down meanwhile: the message moves up to the top next.
    store.keyboardFollowPausedUntil = .now.addingTimeInterval(1)
    focused = false
    sending = true
    sent += 1
    Task {
      do {
        try await store.send(message, images: sentImages, behavior: behavior)
      } catch {
        text = message
        images = sentImages
        store.error = error.localizedDescription
      }
      sending = false
    }
  }
}

/// A filled circle with a symbol: Send, Stop.
private struct CircleIcon: View {
  let symbol: String
  let fill: Color
  let foreground: Color
  let size: CGFloat

  var body: some View {
    RoundFace(style: .filled(fill), size: size) {
      Image(systemName: symbol).roundGlyph(size: size).foregroundStyle(foreground)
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
      .contentShape(.circle)
  }
}

extension Image {
  /// The glyph of a round button: 45% of the button, bold.
  fileprivate func roundGlyph(size: CGFloat) -> some View {
    font(.system(size: size * 0.45, weight: .bold))
  }
}

/// A Lucide list icon at the size and weight of the SF glyphs beside it.
private struct ListGlyph: View {
  let kind: ListIcon.Kind
  let size: CGFloat

  var body: some View {
    let box = size * 0.5
    ListIcon(kind: kind)
      .stroke(.primary, style: StrokeStyle(lineWidth: box * 0.11, lineCap: .round, lineJoin: .round))
      .frame(width: box, height: box)
  }
}

/// Lucide's `list-end` and `list-start` (24 × 24, drawn with a stroke).
private struct ListIcon: Shape {
  enum Kind { case listEnd, listStart }
  let kind: Kind

  func path(in rect: CGRect) -> Path {
    let scale = min(rect.width, rect.height) / 24
    func p(_ x: CGFloat, _ y: CGFloat) -> CGPoint { CGPoint(x: rect.minX + x * scale, y: rect.minY + y * scale) }
    var path = Path()
    func line(_ x1: CGFloat, _ y1: CGFloat, _ x2: CGFloat, _ y2: CGFloat) {
      path.move(to: p(x1, y1))
      path.addLine(to: p(x2, y2))
    }
    switch kind {
    case .listEnd:
      // M16 12H3 M16 6H3 M10 18H3 M21 6v10a2 2 0 0 1-2 2h-5 m4-3-3 3 3 3
      line(16, 12, 3, 12)
      line(16, 6, 3, 6)
      line(10, 18, 3, 18)
      path.move(to: p(21, 6))
      path.addLine(to: p(21, 16))
      path.addQuadCurve(to: p(19, 18), control: p(21, 18))
      path.addLine(to: p(14, 18))
      path.move(to: p(18, 15))
      path.addLine(to: p(15, 18))
      path.addLine(to: p(18, 21))
    case .listStart:
      // M16 12H3 M16 18H3 M10 6H3 M21 18V8a2 2 0 0 0-2-2h-5 m4 3-3-3 3-3
      line(16, 12, 3, 12)
      line(16, 18, 3, 18)
      line(10, 6, 3, 6)
      path.move(to: p(21, 18))
      path.addLine(to: p(21, 8))
      path.addQuadCurve(to: p(19, 6), control: p(21, 6))
      path.addLine(to: p(14, 6))
      path.move(to: p(18, 9))
      path.addLine(to: p(15, 6))
      path.addLine(to: p(18, 3))
    }
    return path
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
        Image(systemName: "plus").roundGlyph(size: size)
      }
    }
    .buttonStyle(.plain)
    .foregroundStyle(.primary)
    .accessibilityLabel("Attach")
    .accessibilityIdentifier("attach-button")
  }
}
