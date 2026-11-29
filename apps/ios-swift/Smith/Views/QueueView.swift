import SwiftUI

/// The queue above the composer: a compact stack that you can collapse.
/// Each row shows its lane (Steer or Follow-up), the text, and its images.
/// Tap a row to edit it; swipe for Steer Now (or Move to Follow-up) and
/// Remove; Reorder (or Move Up and Down in the row menu) to change the order. After a Stop the queue
/// is paused: Resume or Clear.
struct QueueView: View {
  @Environment(ConversationStore.self) private var store
  @AppStorage("queueCollapsed") private var collapsed = false
  @State private var editing: QueueRow?
  @State private var editText = ""
  @State private var feedback = 0
  @State private var steered = 0
  @State private var editMode = EditMode.inactive
  @ScaledMetric(relativeTo: .subheadline) private var rowHeight: CGFloat = 58

  var body: some View {
    let rows = store.queue
    let paused = Queue.isPaused(rows)
    VStack(spacing: 0) {
      header(rows: rows, paused: paused)
      if !collapsed {
        List {
          ForEach(rows) { row in
            QueueRowView(row: row)
              .contentShape(.rect)
              .onTapGesture { if !editMode.isEditing { edit(row) } }
              .listRowInsets(EdgeInsets(top: 6, leading: 4, bottom: 6, trailing: 4))
              .listRowBackground(Color.clear)
              .listRowSeparator(.hidden)
              .moveDisabled(row.notice != nil)
              .swipeActions(edge: .trailing, allowsFullSwipe: true) {
                Button("Remove", systemImage: "trash", role: .destructive) { remove(row) }
              }
              .swipeActions(edge: .leading, allowsFullSwipe: true) {
                laneButton(row)
              }
              .contextMenu { menu(row) }
          }
          .onMove { source, destination in
            feedback += 1
            Task { await store.movePending(from: source, to: destination) }
          }
        }
        .listStyle(.plain)
        .environment(\.editMode, $editMode)
        .scrollContentBackground(.hidden)
        .scrollDisabled(rows.count <= 3)
        .frame(height: CGFloat(min(rows.count, 3)) * rowHeight + (rows.count > 3 ? rowHeight / 2 : 0))
        .transition(.opacity.combined(with: .move(edge: .bottom)))
      }
    }
    .padding(.horizontal, 10)
    .padding(.vertical, 8)
    .glassEffect(.regular, in: .rect(cornerRadius: 20))
    .animation(.snappy(duration: 0.25), value: rows)
    .animation(.snappy(duration: 0.25), value: collapsed)
    .sensoryFeedback(.impact(weight: .light), trigger: feedback)
    .sensoryFeedback(.impact(weight: .medium), trigger: steered)
    .sheet(item: $editing) { row in
      EditQueuedMessage(row: row, text: $editText) { text in
        feedback += 1
        Task { await store.editPending(id: row.id, text: text) }
      }
    }
  }

  private func header(rows: [QueueRow], paused: Bool) -> some View {
    HStack(spacing: 8) {
      Button {
        collapsed.toggle()
      } label: {
        HStack(spacing: 6) {
          Image(systemName: paused ? "pause.circle.fill" : "tray.full")
            .foregroundStyle(paused ? AnyShapeStyle(.orange) : AnyShapeStyle(.secondary))
          Text(paused ? "Paused" : "Queued")
            .fontWeight(.semibold)
          Text("\(rows.count)")
            .monospacedDigit()
            .foregroundStyle(.secondary)
          if collapsed, let first = rows.first {
            Text(first.notice?.title ?? first.text)
              .foregroundStyle(.secondary)
              .lineLimit(1)
          }
          Image(systemName: "chevron.down")
            .font(.caption2.weight(.semibold))
            .foregroundStyle(.tertiary)
            .rotationEffect(.degrees(collapsed ? -90 : 0))
        }
        .contentShape(.rect)
      }
      .buttonStyle(.plain)
      .accessibilityLabel(paused ? "Paused queue, \(rows.count) messages" : "Queue, \(rows.count) messages")
      .accessibilityHint(collapsed ? "Shows the queue" : "Hides the queue")
      Spacer(minLength: 4)
      if rows.count > 1 && !collapsed {
        Button {
          withAnimation(.snappy) { editMode = editMode.isEditing ? .inactive : .active }
        } label: {
          Image(systemName: editMode.isEditing ? "checkmark" : "arrow.up.arrow.down")
            .frame(width: 28, height: 28)
        }
        .buttonStyle(.bordered)
        .buttonBorderShape(.circle)
        .accessibilityLabel(editMode.isEditing ? "Done Reordering" : "Reorder Queue")
      }
      if paused {
        Button("Clear") {
          feedback += 1
          Task { await store.clearQueue() }
        }
        .buttonStyle(.bordered)
        .accessibilityLabel("Clear Queue")
        Button("Resume", systemImage: "play.fill") {
          steered += 1
          Task { await store.resumeQueue() }
        }
        .buttonStyle(.borderedProminent)
        .accessibilityLabel("Resume Queue")
      }
    }
    .font(.subheadline)
    .controlSize(.small)
    .padding(.horizontal, 4)
    .frame(minHeight: 30)
  }

  @ViewBuilder
  private func laneButton(_ row: QueueRow) -> some View {
    if row.lane == .followUp {
      Button("Steer Now", systemImage: QueueLane.steer.symbol) {
        steered += 1
        Task { await store.setLane(id: row.id, lane: .steer) }
      }
      .tint(.orange)
    } else {
      Button("Move to Follow-up", systemImage: QueueLane.followUp.symbol) {
        feedback += 1
        Task { await store.setLane(id: row.id, lane: .followUp) }
      }
      .tint(.blue)
    }
  }

  @ViewBuilder
  private func menu(_ row: QueueRow) -> some View {
    if row.notice == nil {
      Button("Edit", systemImage: "pencil") { edit(row) }
    }
    laneButton(row)
    let rows = store.queue
    if let index = rows.firstIndex(of: row) {
      if index > 0 {
        Button("Move Up", systemImage: "arrow.up") {
          feedback += 1
          Task { await store.movePending(from: [index], to: index - 1) }
        }
      }
      if index < rows.count - 1 {
        Button("Move Down", systemImage: "arrow.down") {
          feedback += 1
          Task { await store.movePending(from: [index], to: index + 2) }
        }
      }
    }
    Divider()
    Button("Remove", systemImage: "trash", role: .destructive) { remove(row) }
  }

  private func edit(_ row: QueueRow) {
    guard row.notice == nil else { return }
    editText = row.text
    editing = row
  }

  private func remove(_ row: QueueRow) {
    feedback += 1
    Task { await store.removePending(id: row.id) }
  }
}

private struct QueueRowView: View {
  let row: QueueRow

  var body: some View {
    HStack(alignment: .firstTextBaseline, spacing: 8) {
      LaneTag(row: row)
      VStack(alignment: .leading, spacing: 4) {
        Text(row.notice?.title ?? row.text)
          .font(.subheadline)
          .foregroundStyle(row.notice == nil ? .primary : .secondary)
          .lineLimit(2)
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
    .accessibilityLabel("\(row.notice.map { $0.kind.rawValue.capitalized } ?? row.lane.title): \(row.notice?.title ?? row.text)")
    .accessibilityIdentifier("queue-row")
  }
}

private struct LaneTag: View {
  let row: QueueRow

  var body: some View {
    let color: Color = row.notice != nil ? .secondary : row.lane == .steer ? .orange : .blue
    HStack(spacing: 3) {
      Image(systemName: row.notice?.symbol ?? row.lane.symbol)
      Text(row.notice.map { $0.kind.rawValue.capitalized } ?? row.lane.title)
    }
    .font(.caption2.weight(.semibold))
    .foregroundStyle(color)
    .padding(.horizontal, 6)
    .padding(.vertical, 2)
    .background(color.opacity(0.14), in: .capsule)
    .fixedSize()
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
    .frame(width: 24, height: 24)
    .clipShape(.rect(cornerRadius: 5))
    .accessibilityHidden(true)
  }
}

private struct EditQueuedMessage: View {
  let row: QueueRow
  @Binding var text: String
  let onSave: (String) -> Void
  @Environment(\.dismiss) private var dismiss
  @FocusState private var focused: Bool

  var body: some View {
    NavigationStack {
      TextEditor(text: $text)
        .focused($focused)
        .padding(.horizontal)
        .accessibilityLabel("Queued Message")
        .navigationTitle(row.lane == .steer ? "Edit Steer" : "Edit Follow-up")
        .navigationBarTitleDisplayMode(.inline)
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
    .presentationDetents([.medium, .large])
  }
}
