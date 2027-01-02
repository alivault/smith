import SwiftUI

struct QueueView: View {
  @Environment(ConversationStore.self) private var store
  @Environment(MachinesStore.self) private var machines
  @Binding var open: Bool
  @State private var resumed = 0

  var body: some View {
    let rows = store.queue
    let paused = Queue.isPaused(rows)
    let answer = machines.canAnswerFromQueue(store) ? store.answerable(rows).first : nil
    HStack(spacing: 10) {
      Button {
        open = true
      } label: {
        HStack(spacing: 10) {
          if paused {
            Image(icon: .paused)
              .font(.body)
              .foregroundStyle(.orange)
          }
          VStack(alignment: .leading, spacing: 1) {
            Text(paused ? "Paused · \(rows.count) queued" : "\(rows.count) queued")
              .font(.caption.weight(.semibold))
              .foregroundStyle(.secondary)
              .monospacedDigit()
            if let first = answer ?? rows.first {
              first.summaryText
                .font(.subheadline)
                .lineLimit(1)
            }
          }
          Spacer(minLength: 0)
          Image(icon: .chevronUp)
            .font(.caption.weight(.semibold))
            .foregroundStyle(.tertiary)
        }
        .contentShape(.rect)
      }
      .buttonStyle(.plain)
      .accessibilityElement(children: .ignore)
      .accessibilityLabel(
        "\(paused ? "Paused queue" : "Queue"), \(rows.count) \(rows.count == 1 ? "message" : "messages")")
      .accessibilityValue((answer ?? rows.first).map { "Next: \($0.summary)" } ?? "")
      .accessibilityHint("Opens the queue")
      .accessibilityIdentifier("queue-bar")
      if let answer {
        AnswerButton { Task { await store.answerWithPending(id: answer.id) } }
      }
      if paused && answer == nil {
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

private struct AnswerButton: View {
  let action: () -> Void

  var body: some View {
    Button(action: action) {
      HStack(spacing: 5) {
        Image(icon: .answer)
        Text("Answer")
      }
    }
    .buttonStyle(.borderedProminent)
    .buttonBorderShape(.capsule)
    .controlSize(.small)
    .accessibilityLabel("Send as the answer to the question")
    .accessibilityIdentifier("queue-answer")
  }
}

extension MachinesStore {
  func canAnswerFromQueue(_ store: ConversationStore) -> Bool {
    machine(store.client.machine)?.features?.contains("queue-answer") == true
  }
}

extension QueueLane {
  var color: Color { self == .steer ? .orange : .blue }
  var hint: String {
    self == .steer ? "Goes in at the next tool step" : "Waits for the turn to end"
  }
}

extension QueueRow {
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

  var summaryText: Text {
    guard let notice else { return Text(summary) }
    let heading = notice.heading
    let sender = Text(heading.sender).fontWeight(.semibold)
    return heading.summary.isEmpty ? sender : Text("\(sender) \(heading.summary)")
  }
}

struct QueueDrawer: View {
  @Environment(ConversationStore.self) private var store
  @Environment(MachinesStore.self) private var machines
  @Environment(\.dismiss) private var dismiss
  @State private var feedback = 0
  @State private var steered = 0
  @State private var path: [String] = []

  var body: some View {
    let rows = store.queue
    let paused = Queue.isPaused(rows)
    let answerable = machines.canAnswerFromQueue(store) ? store.answerable(rows) : []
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
            EmptyLane(lane: lane)
              .listRowSeparator(.hidden)
              .listRowInsets(EdgeInsets(top: 4, leading: 16, bottom: 4, trailing: 16))
          case .row(let row):
            QueueRowView(row: row, answer: row == answerable.first ? { answer(row) } : nil)
              .contentShape(.rect)
              .onTapGesture { edit(row) }
              .swipeActions(edge: .trailing, allowsFullSwipe: true) {
                Button("Remove", icon: .delete, role: .destructive) { remove(row) }
              }
              .swipeActions(edge: .leading, allowsFullSwipe: true) {
                laneButton(row)
                if answerable.contains(row) {
                  Button("Answer", icon: .answer) { answer(row) }.tint(.green)
                }
              }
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
        ContentUnavailableView("No Queued Messages", icon: .queueEmpty)
      }
    }
    .task(id: rows.isEmpty) {
      guard rows.isEmpty else { return }
      try? await Task.sleep(for: .seconds(1))
      if !Task.isCancelled && store.queue.isEmpty { dismiss() }
    }
  }

  private var pausedBar: some View {
    HStack(spacing: 10) {
      Image(icon: .paused)
        .foregroundStyle(.orange)
      VStack(alignment: .leading, spacing: 1) {
        Text("Paused").font(.subheadline.weight(.semibold))
        Text("Stop held the queue.").font(.caption).foregroundStyle(.secondary)
      }
      Spacer(minLength: 0)
      Button("Resume", icon: .resume) {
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
      Button("Steer Now", icon: QueueLane.steer.symbol) {
        steered += 1
        Task { await store.setLane(id: row.id, lane: .steer) }
      }
      .tint(QueueLane.steer.color)
    } else {
      Button("Move to Follow-up", icon: QueueLane.followUp.symbol) {
        feedback += 1
        Task { await store.setLane(id: row.id, lane: .followUp) }
      }
      .tint(QueueLane.followUp.color)
    }
  }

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

  private func answer(_ row: QueueRow) {
    steered += 1
    dismiss()
    Task { await store.answerWithPending(id: row.id) }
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
        Image(icon: lane.symbol)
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
  var answer: (() -> Void)?

  var body: some View {
    HStack(alignment: .firstTextBaseline, spacing: 10) {
      message
      if let answer { AnswerButton(action: answer) }
    }
    .padding(.vertical, 2)
  }

  private var message: some View {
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
        Image(icon: .image).foregroundStyle(.secondary)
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
