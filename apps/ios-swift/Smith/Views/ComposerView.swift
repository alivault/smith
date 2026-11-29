import PhotosUI
import SwiftUI

struct ComposerView: View {
  @Environment(ConversationStore.self) private var store
  @State private var text = ""
  @State private var images: [PromptImage] = []
  @State private var picks: [PhotosPickerItem] = []
  @State private var sending = false
  @State private var sent = 0
  @State private var stopped = 0
  @FocusState private var focused: Bool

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
        PendingQueueView(pending: state.pending)
      }
      if !images.isEmpty {
        attachments
      }
      HStack(alignment: .bottom, spacing: 8) {
        PhotosPicker(selection: $picks, maxSelectionCount: 4, matching: .images) {
          Image(systemName: "plus")
            .font(.title3.weight(.medium))
            .frame(width: 36, height: 36)
        }
        .buttonStyle(.glass)
        .clipShape(.circle)
        .accessibilityLabel("Add Photos")

        VStack(alignment: .leading, spacing: 6) {
          TextField(state.streaming ? "Queue a message" : "Message", text: $text, axis: .vertical)
            .lineLimit(1...8)
            .focused($focused)
            .padding(.horizontal, 14)
            .padding(.vertical, 9)
        }
        .glassEffect(.regular.interactive(), in: .rect(cornerRadius: 20))

        actionButton(streaming: state.streaming)
      }
      if !state.availableModels.isEmpty || !state.availableThinkingLevels.isEmpty {
        chips(state)
      }
    }
    .padding(.horizontal)
    .padding(.top, 8)
    .padding(.bottom, 6)
    .frame(maxWidth: 760)
    .frame(maxWidth: .infinity)
    .onChange(of: picks) { _, items in load(items) }
    .sensoryFeedback(.impact(weight: .light), trigger: sent)
    .sensoryFeedback(.impact(weight: .medium), trigger: stopped)
  }

  @ViewBuilder
  private func actionButton(streaming: Bool) -> some View {
    if streaming && !hasContent {
      Button {
        stopped += 1
        Task { await store.abort() }
      } label: {
        Image(systemName: "stop.fill")
          .font(.body.weight(.semibold))
          .frame(width: 36, height: 36)
      }
      .buttonStyle(.glassProminent)
      .tint(.red)
      .clipShape(.circle)
      .accessibilityLabel("Stop")
    } else if streaming {
      Menu {
        Button("Steer: Send at the Next Step", systemImage: "arrow.turn.down.right") { send(.steer) }
        Button("Follow Up: Send After the Turn", systemImage: "text.append") { send(.followUp) }
      } label: {
        sendIcon
      } primaryAction: {
        send(.followUp)
      }
      .buttonStyle(.glassProminent)
      .clipShape(.circle)
      .disabled(sending)
      .accessibilityLabel("Queue Message")
      .accessibilityHint("Touch and hold to steer instead")
    } else {
      Button {
        send(nil)
      } label: {
        sendIcon
      }
      .buttonStyle(.glassProminent)
      .clipShape(.circle)
      .disabled(!hasContent || sending)
      .accessibilityLabel("Send")
    }
  }

  private var sendIcon: some View {
    Image(systemName: "arrow.up")
      .font(.body.weight(.semibold))
      .frame(width: 36, height: 36)
  }

  private var attachments: some View {
    ScrollView(.horizontal, showsIndicators: false) {
      HStack {
        ForEach(images) { image in
          if let picture = UIImage(data: image.data) {
            Image(uiImage: picture)
              .resizable()
              .scaledToFill()
              .frame(width: 64, height: 64)
              .clipShape(.rect(cornerRadius: 10))
              .overlay(alignment: .topTrailing) {
                Button {
                  images.removeAll { $0.id == image.id }
                } label: {
                  Image(systemName: "xmark.circle.fill")
                    .symbolRenderingMode(.palette)
                    .foregroundStyle(.white, .black.opacity(0.6))
                }
                .padding(3)
                .accessibilityLabel("Remove Photo")
              }
          }
        }
      }
    }
  }

  private func chips(_ state: ConversationState) -> some View {
    HStack(spacing: 8) {
      if !state.availableModels.isEmpty {
        Menu {
          ForEach(state.availableModels, id: \.self) { model in
            Button {
              Task { await store.setModel(model) }
            } label: {
              if model.id == state.model?.id && model.provider == state.model?.provider {
                Label(model.label, systemImage: "checkmark")
              } else {
                Text(model.label)
              }
            }
          }
        } label: {
          Label(state.model?.label ?? "Model", systemImage: "cpu")
        }
      }
      if !state.availableThinkingLevels.isEmpty {
        Menu {
          Picker(
            "Thinking",
            selection: Binding(
              get: { state.thinkingLevel ?? "" },
              set: { level in Task { await store.setThinking(level) } })
          ) {
            ForEach(state.availableThinkingLevels, id: \.self) { level in
              Text(level.capitalized).tag(level)
            }
          }
        } label: {
          Label((state.thinkingLevel ?? "Thinking").capitalized, systemImage: "brain")
        }
      }
      Spacer()
      if let percent = state.contextUsage?.percent {
        Text("\(Int(percent))% context")
          .monospacedDigit()
          .foregroundStyle(.secondary)
      }
    }
    .font(.footnote)
    .lineLimit(1)
    .buttonStyle(.borderless)
  }

  private func send(_ behavior: AgentAPI.StreamingBehavior?) {
    guard hasContent, !sending else { return }
    let message = text.trimmingCharacters(in: .whitespacesAndNewlines)
    let sentImages = images
    text = ""
    images = []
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

  private func load(_ items: [PhotosPickerItem]) {
    guard !items.isEmpty else { return }
    picks = []
    Task {
      for item in items {
        guard let data = try? await item.loadTransferable(type: Data.self),
          let jpeg = await Self.downscale(data)
        else { continue }
        images.append(PromptImage(mimeType: "image/jpeg", data: jpeg))
      }
    }
  }

  /// A JPEG of at most 1600 points on the long side, so prompts stay small.
  nonisolated static func downscale(_ data: Data) async -> Data? {
    guard let image = UIImage(data: data) else { return nil }
    let longest = max(image.size.width, image.size.height)
    let scale = min(1, 1600 / max(longest, 1))
    let size = CGSize(width: image.size.width * scale, height: image.size.height * scale)
    let format = UIGraphicsImageRendererFormat()
    format.scale = 1
    let resized = UIGraphicsImageRenderer(size: size, format: format).image { _ in
      image.draw(in: CGRect(origin: .zero, size: size))
    }
    return resized.jpegData(compressionQuality: 0.8)
  }
}

/// The queued messages of the agent. A follow-up waits for the turn to
/// end; a steer goes in at the next step. After a Stop, the queue holds
/// until you resume it.
struct PendingQueueView: View {
  @Environment(ConversationStore.self) private var store
  let pending: [PendingUserMessage]

  var body: some View {
    let held = pending.contains { $0.pendingId?.hasPrefix("held:") ?? false }
    VStack(alignment: .leading, spacing: 6) {
      HStack {
        Label(held ? "Queue on hold" : "Queued", systemImage: held ? "pause.circle" : "tray.full")
          .font(.caption.weight(.semibold))
          .foregroundStyle(.secondary)
        Spacer()
        if held {
          Button("Resume") { Task { await store.resumeQueue() } }
            .font(.caption.weight(.semibold))
        }
      }
      ForEach(Array(pending.enumerated()), id: \.offset) { _, message in
        HStack(alignment: .firstTextBaseline, spacing: 8) {
          Image(systemName: message.streamingBehavior == "steer" ? "arrow.turn.down.right" : "text.append")
            .foregroundStyle(.secondary)
            .accessibilityLabel(message.streamingBehavior == "steer" ? "Steer" : "Follow-up")
          Text(message.text ?? "")
            .font(.subheadline)
            .lineLimit(2)
          Spacer(minLength: 4)
          if message.pendingId != nil {
            Button {
              Task { await store.removePending(message) }
            } label: {
              Image(systemName: "xmark.circle.fill").foregroundStyle(.secondary)
            }
            .buttonStyle(.borderless)
            .accessibilityLabel("Remove from Queue")
          }
        }
      }
    }
    .padding(10)
    .glassEffect(.regular, in: .rect(cornerRadius: 14))
  }
}
