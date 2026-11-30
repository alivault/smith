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
  @State private var sending = false
  @State private var sent = 0
  @State private var stopped = 0
  @State private var focused = false
  @State private var showQueue = false
  @State private var showUsage = false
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
        .presentationDetents([.medium, .large])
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
    .fullScreenCover(isPresented: $showCamera) {
      CameraPicker { data in add([data]) }
        .ignoresSafeArea()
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
    .glassEffect(.regular.interactive(), in: .rect(cornerRadius: 26))
    .contentShape(.rect(cornerRadius: 26))
    .onTapGesture { focused = true }
    #if DEBUG
      // Checks of the keyboard motion: `-keyboardCycle YES` shows, hides,
      // and shows the keyboard, 3 s apart.
      .task {
        guard UserDefaults.standard.bool(forKey: "keyboardCycle") else { return }
        for value in [true, false, true] {
          try? await Task.sleep(for: .seconds(3))
          focused = value
        }
      }
      // Checks of the usage sheet: `-openUsage YES` opens it.
      .task {
        guard UserDefaults.standard.bool(forKey: "openUsage") else { return }
        try? await Task.sleep(for: .seconds(2))
        showUsage = true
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
      if !state.availableModels.isEmpty || !state.availableThinkingLevels.isEmpty {
        ModelMenu(
          models: state.availableModels, current: state.model, levels: state.availableThinkingLevels,
          level: state.thinkingLevel, height: control,
          setModel: { option in Task { await store.setModel(option) } },
          setLevel: { level in Task { await store.setThinking(level) } }
        )
        .equatable()
        // The model name truncates first, never the other controls.
        .layoutPriority(-1)
      }
      Spacer(minLength: 0)
      if let usage = UsageView(state.contextUsage, windows: store.providerUsage) {
        UsageButton(view: usage, height: control) { showUsage = true }
      }
      actionButton(streaming: state.streaming, answers: state.waitsForAnswer, size: control)
    }
    .frame(minHeight: control)
  }

  private func attachMenu(size: CGFloat) -> some View {
    Menu {
      Button("Photo Library", systemImage: "photo.on.rectangle") { showPhotos = true }
      if UIImagePickerController.isSourceTypeAvailable(.camera) {
        Button("Camera", systemImage: "camera") { showCamera = true }
      }
      Button("Files", systemImage: "folder") { showFiles = true }
      if PastingTextView.pasteboardHasImages {
        Button("Paste Image", systemImage: "doc.on.clipboard") { pasteFromMenu() }
      }
    } label: {
      Image(systemName: "plus")
        .font(.body.weight(.semibold))
        .frame(width: size, height: size)
        .background(Color(.tertiarySystemFill), in: .circle)
        .contentShape(.circle)
    }
    .foregroundStyle(.primary)
    .accessibilityLabel("Attach")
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
          OutlineIcon(icon: .listEnd, size: size)
        }
        .buttonStyle(.plain)
        .disabled(!hasContent || sending)
        .opacity(hasContent && !sending ? 1 : 0.5)
        .accessibilityLabel("Follow-up")
        .accessibilityHint("Sends the message after this turn")
        Button {
          send(.steer)
        } label: {
          OutlineIcon(icon: .listStart, size: size)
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
          RoundedRectangle(cornerRadius: size * 0.06)
            .fill(.white)
            .frame(width: size * 0.32, height: size * 0.32)
            .frame(width: size, height: size)
            .background(Color(.systemRed), in: .circle)
            .contentShape(.circle)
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
    // top of the view with the reply under it.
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
    Image(systemName: symbol)
      .font(.system(size: size * 0.45, weight: .bold))
      .foregroundStyle(foreground)
      .frame(width: size, height: size)
      .background(fill, in: .circle)
      .contentShape(.circle)
  }
}

/// A round outline button with a Lucide list icon (`ListEnd`, `ListStart`),
/// as on the web; SF Symbols has no close match.
private struct OutlineIcon: View {
  let icon: ListIcon.Kind
  let size: CGFloat

  var body: some View {
    ListIcon(kind: icon)
      .stroke(.primary, style: StrokeStyle(lineWidth: 2 * size * 0.45 / 24, lineCap: .round, lineJoin: .round))
      .frame(width: size * 0.45, height: size * 0.45)
      .frame(width: size, height: size)
      .background(Color(.systemBackground).opacity(0.5), in: .circle)
      .overlay(Circle().strokeBorder(Color(.separator), lineWidth: 1))
      .contentShape(.circle)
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

/// The model and effort button: the model name, then the effort in muted
/// text. The model name truncates on a narrow screen, never the effort.
private struct ModelChip: View {
  let model: String
  let effort: String?
  let height: CGFloat

  var body: some View {
    HStack(spacing: 5) {
      Text(model)
        .foregroundStyle(.primary)
        .lineLimit(1)
        .truncationMode(.tail)
      if let effort {
        Text(effort)
          .foregroundStyle(.secondary)
          .lineLimit(1)
          .fixedSize()
      }
    }
    .font(.footnote.weight(.medium))
    .padding(.horizontal, 12)
    .frame(height: height)
    .background(Color(.tertiarySystemFill), in: .capsule)
    .contentShape(.capsule)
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

/// One button for the model and the effort ("Fake Model Medium"). Its menu
/// has two submenus, Model and Effort, each a menu picker with the current
/// value under its name and a checkmark on it. Effort hides when the model
/// has no levels.
///
/// It gets plain values and is `Equatable`: the composer draws again with
/// each streamed word, and an open menu that is built again loses the tap
/// that opens a submenu.
struct ModelMenu: View, Equatable {
  let models: [ModelOption]
  let current: ModelOption?
  let levels: [String]
  let level: String?
  let height: CGFloat
  let setModel: (ModelOption) -> Void
  let setLevel: (String) -> Void

  nonisolated static func == (lhs: ModelMenu, rhs: ModelMenu) -> Bool {
    lhs.models == rhs.models && lhs.current == rhs.current && lhs.levels == rhs.levels && lhs.level == rhs.level
      && lhs.height == rhs.height
  }

  private var modelText: String { current.map { ModelOption.shortLabel($0, in: models) } ?? "Model" }
  private var effortText: String? { levels.isEmpty ? nil : level.map(ComposerView.effortLabel) }

  var body: some View {
    let modelSelection = Binding<ModelOption?>(
      get: { current.flatMap { current in models.first { ComposerView.same($0, current) } } ?? current },
      set: { option in if let option { setModel(option) } })
    let effortSelection = Binding<String>(get: { level ?? "" }, set: { setLevel($0) })
    let groups = ComposerView.providerGroups(models)
    let prefixes = ModelOption.familyPrefixes(models)
    Menu {
      if !models.isEmpty {
        // As on the web: a section for each provider, with the short names.
        Picker(selection: modelSelection) {
          ForEach(groups, id: \.provider) { group in
            Section(group.provider) {
              ForEach(group.models, id: \.self) { option in
                Text(ModelOption.withoutPrefix(option.label, prefixes[group.provider] ?? "")).tag(Optional(option))
              }
            }
          }
        } label: {
          Text("Model")
          Text(modelText)
        }
        .pickerStyle(.menu)
      }
      if !levels.isEmpty {
        Picker(selection: effortSelection) {
          ForEach(levels, id: \.self) { level in
            Text(ComposerView.effortLabel(level)).tag(level)
          }
        } label: {
          Text("Effort")
          Text(effortText ?? "")
        }
        .pickerStyle(.menu)
      }
    } label: {
      ModelChip(model: modelText, effort: effortText, height: height)
    }
    .tint(.primary)
    .accessibilityLabel("Model and effort: \(modelText)\(effortText.map { ", \($0)" } ?? "")")
  }
}
