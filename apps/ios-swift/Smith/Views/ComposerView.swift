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
  @ScaledMetric(relativeTo: .body) private var control: CGFloat = 32
  /// The round buttons of the collapsed composer.
  @ScaledMetric(relativeTo: .body) private var capsuleControl: CGFloat = 40

  /// Expanded (text, then a toolbar row) while you type or with
  /// attachments; else one capsule row: +, the text, Send or Stop.
  private var expanded: Bool { focused || !images.isEmpty }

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
        .animation(.spring(duration: 0.3), value: expanded)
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
    if state.waitsForAnswer { return expanded ? "Type your answer…" : "Answer…" }
    if state.streaming { return "Queue a message…" }
    return "Reply to Smith…"
  }

  /// One container for both looks. The text view keeps its place (and its
  /// identity) in both, so the keyboard and the draft stay.
  private func composer(_ state: ConversationState) -> some View {
    VStack(alignment: .leading, spacing: 10) {
      if expanded && !images.isEmpty {
        attachments
      }
      HStack(alignment: .center, spacing: 10) {
        if !expanded {
          attachMenu(size: capsuleControl)
        }
        ComposerTextView(
          text: $text, placeholder: placeholder(state), focused: $focused,
          maxLines: expanded ? 8 : 1, onPasteImages: add
        )
        .padding(.horizontal, expanded ? 4 : 0)
        if !expanded {
          actionButton(streaming: state.streaming, answers: state.waitsForAnswer, size: capsuleControl)
        }
      }
      if expanded {
        toolbar(state)
          .transition(.opacity.combined(with: .move(edge: .bottom)))
      }
    }
    .padding(.top, expanded ? 14 : 8)
    .padding(.horizontal, expanded ? 12 : 8)
    .padding(.bottom, expanded ? 10 : 8)
    .glassEffect(.regular.interactive(), in: .rect(cornerRadius: expanded ? 26 : (capsuleControl + 16) / 2))
    .contentShape(.rect(cornerRadius: 26))
    .onTapGesture { focused = true }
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
      if let percent = state.contextUsage?.percent {
        ContextRing(percent: percent)
      }
      // Only while the keyboard is up (also: drag the conversation down,
      // or tap it).
      if focused {
        Button {
          focused = false
        } label: {
          Image(systemName: "keyboard.chevron.compact.down")
            .font(.body)
            .foregroundStyle(.secondary)
            .frame(width: control, height: control)
            .contentShape(.rect)
        }
        .buttonStyle(.plain)
        .accessibilityLabel("Hide Keyboard")
        .transition(.opacity)
      }
      actionButton(streaming: state.streaming, answers: state.waitsForAnswer, size: control)
    }
    .frame(minHeight: control)
    .animation(.default, value: focused)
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
    } else if streaming && !hasContent {
      Button {
        stopped += 1
        Task { await store.abort() }
      } label: {
        CircleIcon(symbol: "stop.fill", fill: Color(.label), foreground: Color(.systemBackground), size: size)
      }
      .buttonStyle(.plain)
      .accessibilityLabel("Stop")
    } else if streaming {
      // A button with a context menu, not a Menu with a primary action: in
      // the scroll view's bar (`safeAreaBar`), a tap on such a Menu did
      // nothing.
      Button {
        send(.followUp)
      } label: {
        CircleIcon(symbol: "arrow.up", fill: Color.accentColor, foreground: .white, size: size)
      }
      .buttonStyle(.plain)
      .contextMenu {
        Button("Steer: Send at the Next Step", systemImage: "arrow.turn.down.right") { send(.steer) }
        Button("Follow Up: Send After the Turn", systemImage: "text.append") { send(.followUp) }
      }
      .disabled(sending)
      .accessibilityLabel("Queue Message")
      .accessibilityHint("Touch and hold to steer instead")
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

/// The context use as a small ring.
private struct ContextRing: View {
  let percent: Double

  var body: some View {
    let fraction = min(max(percent / 100, 0), 1)
    HStack(spacing: 4) {
      ZStack {
        Circle().stroke(Color(.tertiarySystemFill), lineWidth: 2.5)
        Circle()
          .trim(from: 0, to: max(fraction, 0.02))
          .stroke(fraction > 0.8 ? Color.orange : Color.secondary, style: .init(lineWidth: 2.5, lineCap: .round))
          .rotationEffect(.degrees(-90))
      }
      .frame(width: 14, height: 14)
      Text("\(Int(percent.rounded()))%")
        .font(.caption2.monospacedDigit())
        .foregroundStyle(.secondary)
    }
    .accessibilityElement(children: .ignore)
    .accessibilityLabel("Context used: \(Int(percent.rounded())) percent")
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
