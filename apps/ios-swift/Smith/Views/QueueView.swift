import SwiftUI

/// The queue above the composer: one line with the count and the next
/// message. A tap opens the queue drawer. After a Stop the queue is paused,
/// and the line has Resume.
struct QueueView: View {
  @Environment(ConversationStore.self) private var store
  @Binding var open: Bool
  @State private var resumed = 0

  var body: some View {
    let rows = store.queue
    let paused = Queue.isPaused(rows)
    HStack(spacing: 10) {
      Button {
        open = true
      } label: {
        HStack(spacing: 10) {
          // No inbox icon: the text says what it is. A held queue keeps
          // its orange pause sign.
          if paused {
            Image(systemName: "pause.circle.fill")
              .font(.body)
              .foregroundStyle(.orange)
          }
          VStack(alignment: .leading, spacing: 1) {
            Text(paused ? "Paused · \(rows.count) queued" : "\(rows.count) queued")
              .font(.caption.weight(.semibold))
              .foregroundStyle(.secondary)
              .monospacedDigit()
            if let first = rows.first {
              first.summaryText
                .font(.subheadline)
                .lineLimit(1)
            }
          }
          Spacer(minLength: 0)
          Image(systemName: "chevron.up")
            .font(.caption.weight(.semibold))
            .foregroundStyle(.tertiary)
        }
        .contentShape(.rect)
      }
      .buttonStyle(.plain)
      .accessibilityElement(children: .ignore)
      .accessibilityLabel(
        "\(paused ? "Paused queue" : "Queue"), \(rows.count) \(rows.count == 1 ? "message" : "messages")")
      .accessibilityValue(rows.first.map { "Next: \($0.summary)" } ?? "")
      .accessibilityHint("Opens the queue")
      .accessibilityIdentifier("queue-bar")
      if paused {
        Button("Resume") {
          resumed += 1
          Task { await store.resumeQueue() }
        }
        .buttonStyle(.borderedProminent)
        .buttonBorderShape(.capsule)
        .controlSize(.small)
        .accessibilityLabel("Resume Queue")
      }
    }
    .padding(.horizontal, 14)
    .padding(.vertical, 8)
    .glassEffect(.regular.interactive(), in: .rect(cornerRadius: 20))
    .animation(.snappy(duration: 0.25), value: rows)
    .sensoryFeedback(.impact(weight: .medium), trigger: resumed)
  }
}

extension QueueLane {
  var color: Color { self == .steer ? .orange : .blue }
  var hint: String {
    self == .steer ? "Goes in at the next tool step" : "Waits for the turn to end"
  }
}

extension QueueRow {
  /// One line of the row: the notice title, the text, or "Image".
  var summary: String {
    if let notice {
      let heading = notice.heading
      return heading.summary.isEmpty ? heading.sender : "\(heading.sender) \(heading.summary)"
    }
    let text = text.replacingOccurrences(of: #"\s+"#, with: " ", options: .regularExpression)
      .trimmingCharacters(in: .whitespaces)
    if !text.isEmpty { return text }
    return images.count == 1 ? "Image" : "\(images.count) images"
  }

  /// The summary with a notice's sender in bold ("**Agent s12** Fix it").
  var summaryText: Text {
    guard let notice else { return Text(summary) }
    let heading = notice.heading
    let sender = Text(heading.sender).fontWeight(.semibold)
    return heading.summary.isEmpty ? sender : Text("\(sender) \(heading.summary)")
  }
}

/// The queue drawer: a Steer and a Follow-up section, like the web's queue
/// editor. Drag (touch and hold) to reorder, also into the other section;
/// there is no context menu, because touch and hold starts the drag;
/// swipe right to steer now or move to follow-up, left to remove; tap to
/// edit.
struct QueueDrawer: View {
  @Environment(ConversationStore.self) private var store
  @Environment(\.dismiss) private var dismiss
  @State private var feedback = 0
  @State private var steered = 0
  @State private var path: [String] = []

  var body: some View {
    let rows = store.queue
    let paused = Queue.isPaused(rows)
    NavigationStack(path: $path) {
      List {
        ForEach(Queue.items(rows)) { item in
          switch item {
          case .header(let lane, let count):
            LaneHeader(lane: lane, count: count)
              .moveDisabled(true)
              .listRowSeparator(.hidden)
              .listRowBackground(Color.clear)
              .listRowInsets(EdgeInsets(top: 14, leading: 20, bottom: 2, trailing: 20))
          case .empty(let lane):
            // Not `moveDisabled`: a List does not drop next to such a row.
            EmptyLane(lane: lane)
              .listRowSeparator(.hidden)
              .listRowInsets(EdgeInsets(top: 4, leading: 16, bottom: 4, trailing: 16))
          case .row(let row):
            QueueRowView(row: row)
              .contentShape(.rect)
              .onTapGesture { edit(row) }
              // Notices move too, as on the web: they are inbox items as
              // prompts are, and the server reorders them the same way.
              .swipeActions(edge: .trailing, allowsFullSwipe: true) {
                Button("Remove", systemImage: "trash", role: .destructive) { remove(row) }
              }
              .swipeActions(edge: .leading, allowsFullSwipe: true) { laneButton(row) }
              .accessibilityActions { moveActions(row) }
          }
        }
        .onMove { source, destination in
          feedback += 1
          Task { await store.moveQueueItems(from: source, to: destination) }
        }
      }
      .listStyle(.plain)
      .scrollEdgeEffectStyle(.soft, for: .all)
      .opacity(rows.isEmpty ? 0 : 1)
      .navigationTitle("Queue")
      .navigationBarTitleDisplayMode(.inline)
      .toolbar {
        ToolbarItem(placement: .cancellationAction) {
          Button("Clear", role: .destructive) {
            feedback += 1
            Task { await store.clearQueue() }
          }
          .accessibilityLabel("Clear Queue")
        }
        ToolbarItem(placement: .confirmationAction) {
          Button("Done") { dismiss() }
        }
        // The second way to reorder: handles on each row.
        ToolbarItem(placement: .topBarTrailing) {
          EditButton()
        }
      }
      .safeAreaBar(edge: .bottom) {
        if paused { pausedBar }
      }
      .navigationDestination(for: String.self) { id in
        if let row = store.queue.first(where: { $0.id == id }) {
          EditQueuedMessage(row: row) { text in
            feedback += 1
            Task { await store.editPending(id: row.id, text: text) }
          }
        }
      }
    }
    .presentationDetents([.medium, .large])
    .presentationDragIndicator(.visible)
    .animation(.snappy(duration: 0.25), value: rows)
    .sensoryFeedback(.impact(weight: .light), trigger: feedback)
    .sensoryFeedback(.impact(weight: .medium), trigger: steered)
    .overlay {
      if rows.isEmpty {
        ContentUnavailableView("No Queued Messages", systemImage: "tray")
      }
    }
    // Close when the queue stays empty (it is empty for a moment while the
    // server writes it again).
    .task(id: rows.isEmpty) {
      guard rows.isEmpty else { return }
      try? await Task.sleep(for: .seconds(1))
      if !Task.isCancelled && store.queue.isEmpty { dismiss() }
    }
  }

  private var pausedBar: some View {
    HStack(spacing: 10) {
      Image(systemName: "pause.circle.fill")
        .foregroundStyle(.orange)
      VStack(alignment: .leading, spacing: 1) {
        Text("Paused").font(.subheadline.weight(.semibold))
        Text("Stop held the queue.").font(.caption).foregroundStyle(.secondary)
      }
      Spacer(minLength: 0)
      Button("Resume", systemImage: "play.fill") {
        steered += 1
        Task { await store.resumeQueue() }
      }
      .buttonStyle(.borderedProminent)
      .buttonBorderShape(.capsule)
      .accessibilityLabel("Resume Queue")
    }
    .padding(.horizontal, 16)
    .padding(.vertical, 10)
    .glassEffect(.regular, in: .rect(cornerRadius: 22))
    .padding(.horizontal, 16)
    .padding(.bottom, 8)
  }

  @ViewBuilder
  private func laneButton(_ row: QueueRow) -> some View {
    if row.lane == .followUp {
      Button("Steer Now", systemImage: QueueLane.steer.symbol) {
        steered += 1
        Task { await store.setLane(id: row.id, lane: .steer) }
      }
      .tint(QueueLane.steer.color)
    } else {
      Button("Move to Follow-up", systemImage: QueueLane.followUp.symbol) {
        feedback += 1
        Task { await store.setLane(id: row.id, lane: .followUp) }
      }
      .tint(QueueLane.followUp.color)
    }
  }

  /// VoiceOver cannot drag: Move Up and Move Down instead.
  @ViewBuilder
  private func moveActions(_ row: QueueRow) -> some View {
    let items = Queue.items(store.queue)
    if let index = items.firstIndex(of: .row(row)) {
      if index > 1 {
        Button("Move Up") {
          Task { await store.moveQueueItems(from: [index], to: index - 1) }
        }
      }
      if index < items.count - 1 {
        Button("Move Down") {
          Task { await store.moveQueueItems(from: [index], to: index + 2) }
        }
      }
    }
  }

  private func edit(_ row: QueueRow) {
    guard row.notice == nil else { return }
    path = [row.id]
  }

  private func remove(_ row: QueueRow) {
    feedback += 1
    Task { await store.removePending(id: row.id) }
  }
}

private struct LaneHeader: View {
  let lane: QueueLane
  let count: Int

  var body: some View {
    VStack(alignment: .leading, spacing: 2) {
      HStack(spacing: 6) {
        Image(systemName: lane.symbol)
        Text(lane.title)
        if count > 0 {
          Text("\(count)").foregroundStyle(.secondary).monospacedDigit()
        }
      }
      .font(.subheadline.weight(.semibold))
      .foregroundStyle(lane.color)
      Text(lane.hint)
        .font(.caption)
        .foregroundStyle(.secondary)
    }
    .accessibilityElement(children: .combine)
    .accessibilityAddTraits(.isHeader)
    .accessibilityIdentifier("queue-lane-\(lane.rawValue)")
  }
}

/// The drop target of an empty lane.
private struct EmptyLane: View {
  let lane: QueueLane

  var body: some View {
    Text(lane == .steer ? "Drag a message here to steer" : "Drag a message here to send it after the turn")
      .font(.footnote)
      .foregroundStyle(.secondary)
      .frame(maxWidth: .infinity, minHeight: 40)
      .background {
        RoundedRectangle(cornerRadius: 12)
          .strokeBorder(lane.color.opacity(0.5), style: StrokeStyle(lineWidth: 1, dash: [5, 4]))
      }
      .accessibilityIdentifier("queue-empty-\(lane.rawValue)")
  }
}

private struct QueueRowView: View {
  let row: QueueRow

  var body: some View {
    HStack(alignment: .firstTextBaseline, spacing: 10) {
      VStack(alignment: .leading, spacing: 6) {
        row.summaryText
          .font(.body)
          .foregroundStyle(row.notice == nil ? .primary : .secondary)
          .lineLimit(3)
          .frame(maxWidth: .infinity, alignment: .leading)
        if !row.images.isEmpty {
          HStack(spacing: 4) {
            ForEach(Array(row.images.prefix(6).enumerated()), id: \.offset) { _, image in
              Thumbnail(image: image)
            }
          }
        }
      }
    }
    .padding(.vertical, 2)
    .accessibilityElement(children: .combine)
    .accessibilityLabel(
      row.notice == nil ? "\(row.lane.title): \(row.text)" : row.summary
    )
    .accessibilityHint(row.notice == nil ? "Opens the message. Touch and hold to drag." : "Touch and hold to drag.")
    .accessibilityIdentifier("queue-row")
  }
}

private struct Thumbnail: View {
  let image: PendingImage

  var body: some View {
    Group {
      if let data = image.data.flatMap({ Data(base64Encoded: $0) }), let picture = UIImage(data: data) {
        Image(uiImage: picture).resizable().scaledToFill()
      } else {
        Image(systemName: "photo").foregroundStyle(.secondary)
      }
    }
    .frame(width: 36, height: 36)
    .clipShape(.rect(cornerRadius: 6))
    .accessibilityHidden(true)
  }
}

private struct EditQueuedMessage: View {
  let row: QueueRow
  let onSave: (String) -> Void
  @State private var text: String
  @Environment(\.dismiss) private var dismiss
  @FocusState private var focused: Bool

  init(row: QueueRow, onSave: @escaping (String) -> Void) {
    self.row = row
    self.onSave = onSave
    _text = State(initialValue: row.text)
  }

  var body: some View {
    TextEditor(text: $text)
      .focused($focused)
      .padding(.horizontal)
      .accessibilityLabel("Queued Message")
      .scrollEdgeEffectStyle(.soft, for: .all)
      .navigationTitle(row.lane == .steer ? "Edit Steer" : "Edit Follow-up")
      .navigationBarTitleDisplayMode(.inline)
      .navigationBarBackButtonHidden(true)
      .toolbar {
        ToolbarItem(placement: .cancellationAction) {
          Button("Cancel", role: .cancel) { dismiss() }
        }
        ToolbarItem(placement: .confirmationAction) {
          Button("Save") {
            let value = text.trimmingCharacters(in: .whitespacesAndNewlines)
            if !value.isEmpty && value != row.text { onSave(value) }
            dismiss()
          }
          .disabled(text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty)
        }
      }
      .onAppear { focused = true }
  }
}
