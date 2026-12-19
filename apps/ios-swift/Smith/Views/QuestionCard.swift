import SwiftUI
import PhotosUI
import UniformTypeIdentifiers

private nonisolated struct AnswerImage: Transferable {
  let data: Data

  static var transferRepresentation: some TransferRepresentation {
    DataRepresentation(importedContentType: .image) { AnswerImage(data: $0) }
  }
}

/// The card of an `ask_user` tool call.
struct QuestionCard: View {
  @Environment(ConversationStore.self) private var store
  let block: ToolBlock
  var child: Subagent?
  @State private var photos: [PhotosPickerItem] = []
  @State private var images: [PromptImage] = []
  @State private var importing = false
  @State private var sending = false
  @State private var error: String?
  @State private var sent = 0

  var body: some View {
    let question = Question(block)
    let waiting = question.status == .waiting
    VStack(alignment: .leading, spacing: 12) {
      HStack(spacing: 6) {
        Image(icon: .question)
        Text(waiting ? "\(child?.title ?? "The agent") waits for your answer" : "Question")
        Spacer()
      }
      // An overlay, so the header keeps its height while it sends.
      .overlay(alignment: .trailing) {
        if sending { SmithSpinner(size: .sm, label: "Sending") }
      }
      .font(.subheadline.weight(.semibold))
      .foregroundStyle(waiting ? AnyShapeStyle(.tint) : AnyShapeStyle(.secondary))

      if !question.prompt.isEmpty {
        MarkdownView(text: question.prompt)
      }

      switch question.status {
      case .waiting where !question.id.isEmpty:
        QuestionForm(question: question, disabled: sending || importing, hasImages: !images.isEmpty) {
          answer($0, question: question)
        }
        attachments.disabled(sending || importing)
      case .answered(_, _)
      where (question.kind == .choice || question.kind == .multi) && !question.options.isEmpty
        && question.answerValues != nil:
        AnsweredChoices(question: question, values: question.answerValues ?? [])
      case .answered(let text, let viaChat):
        VStack(alignment: .leading, spacing: 2) {
          Text(viaChat ? "You answered in chat" : "Your answer")
            .font(.caption)
            .foregroundStyle(.secondary)
          Text(text).textSelection(.enabled)
        }
      case .closed:
        Text("The question was closed without an answer.")
          .font(.subheadline)
          .foregroundStyle(.secondary)
      default:
        EmptyView()
      }

      if let results = block.images, !results.isEmpty { ToolResultImages(images: results) }
      if let error {
        Label(error, icon: .warning)
          .font(.footnote)
          .foregroundStyle(.red)
      }
    }
    .padding(14)
    .background(Color(.secondarySystemBackground), in: .rect(cornerRadius: 16))
    .overlay {
      if waiting {
        RoundedRectangle(cornerRadius: 16).stroke(.tint, lineWidth: 1.5)
      }
    }
    .sensoryFeedback(.success, trigger: sent)
    .accessibilityElement(children: .contain)
    .accessibilityIdentifier("question-card")
  }

  private var attachments: some View {
    VStack(alignment: .leading) {
      if !images.isEmpty {
        ScrollView(.horizontal) {
          HStack {
            ForEach(images) { attachment in
              if let image = UIImage(data: attachment.data) {
                Button { images.removeAll { $0.id == attachment.id } } label: {
                  Image(uiImage: image).resizable().scaledToFill().frame(width: 64, height: 64)
                    .clipShape(.rect(cornerRadius: 10))
                    .overlay(alignment: .topTrailing) { Image(systemName: "xmark.circle.fill").symbolRenderingMode(.multicolor) }
                }
                .accessibilityLabel("Remove image")
              }
            }
          }
        }
      }
      if images.count < ImageProcessing.maxImages {
        HStack {
          PhotosPicker(selection: $photos, maxSelectionCount: ImageProcessing.maxImages - images.count, matching: .images) {
            Label("Add Images", systemImage: "photo")
          }
          PasteButton(payloadType: AnswerImage.self) { pasted in
            Task {
              importing = true
              for image in pasted.prefix(ImageProcessing.maxImages - images.count) { await attach(image.data) }
              importing = false
            }
          }.labelStyle(.iconOnly)
          if importing { ProgressView() }
        }
        .font(.subheadline)
      }
    }
    .onChange(of: photos) { _, selection in
      guard !selection.isEmpty else { return }
      importing = true
      Task {
        for photo in selection { await attach(try? await photo.loadTransferable(type: Data.self)) }
        importing = false
        photos = []
      }
    }
  }

  private func attach(_ data: Data?) async {
    guard let data, let image = await Task.detached(operation: { ImageProcessing.promptImage(from: data) }).value else {
      error = "Could not load this image."
      return
    }
    images.append(image)
  }

  private func answer(_ value: JSONValue, question: Question) {
    sending = true
    error = nil
    Task {
      do {
        let target = child.map(store.childAPI) ?? store.api
        try await target.answer(questionId: question.id, value: value, images: images)
        if let child {
          store.childQuestions[child.id] = nil
          store.refreshPanel()
        }
        images = []
        sent += 1
      } catch {
        self.error = error.localizedDescription
      }
      sending = false
    }
  }
}

/// The choices of an answered question, as they looked while it waited, but
/// done: the chosen ones checked, the others dimmed. A typed answer that no
/// option has shows as one more checked row (the web's `AnsweredChoices`).
private struct AnsweredChoices: View {
  let question: Question
  let values: [String]

  var body: some View {
    let labels = Set(question.options.map(\.label))
    let chosen = Set(values.filter { labels.contains($0) })
    let other = values.filter { !$0.isEmpty && !labels.contains($0) }
    VStack(alignment: .leading, spacing: 8) {
      ForEach(question.options, id: \.self) { option in
        row(option.label, description: option.description, checked: chosen.contains(option.label))
      }
      ForEach(other, id: \.self) { text in
        row(text, description: nil, checked: true)
      }
    }
    .accessibilityElement(children: .contain)
    .accessibilityLabel("Choices")
  }

  private func row(_ label: String, description: String?, checked: Bool) -> some View {
    ChoiceRow(
      label: label, description: description, multi: question.kind == .multi, checked: checked, dimmed: !checked
    )
    .accessibilityElement(children: .ignore)
    .accessibilityLabel(description.map { "\(label), \($0)" } ?? label)
    .accessibilityValue(checked ? "selected" : "not selected")
  }
}

/// One option of a choice question: the same row while it waits (a button,
/// empty until you tap it) and after the answer (the chosen ones filled,
/// the others dimmed), so the card keeps its size. A radio for one choice,
/// a checkbox for several, as the web's Questionnaire and `AnsweredChoices`.
private struct ChoiceRow: View {
  let label: String
  let description: String?
  let multi: Bool
  let checked: Bool
  let dimmed: Bool

  var body: some View {
    let symbol: Icon =
      multi
      ? (checked ? .checkboxOn : .checkbox)
      : (checked ? .radioOn : .radio)
    HStack(alignment: .firstTextBaseline, spacing: 10) {
      Image(icon: symbol)
        .foregroundStyle(checked ? AnyShapeStyle(.tint) : AnyShapeStyle(.tertiary))
        .contentTransition(.symbolEffect(.replace))
      VStack(alignment: .leading, spacing: 2) {
        Text(label).foregroundStyle(dimmed ? .secondary : .primary)
        if let description {
          Text(description).font(.footnote).foregroundStyle(dimmed ? .tertiary : .secondary)
        }
      }
      Spacer(minLength: 0)
    }
    .padding(12)
    .frame(maxWidth: .infinity, alignment: .leading)
    .background(Color(.tertiarySystemBackground).opacity(dimmed ? 0.5 : 1), in: .rect(cornerRadius: 12))
    // A stroke on top: it does not change the size.
    .overlay {
      RoundedRectangle(cornerRadius: 12).stroke(.tint.opacity(checked ? 0.4 : 0), lineWidth: 1)
    }
    .contentShape(.rect)
  }
}

private struct QuestionForm: View {
  let question: Question
  let disabled: Bool
  let hasImages: Bool
  let onAnswer: (JSONValue) -> Void

  @State private var selected: [String] = []
  @State private var other = ""
  @State private var text = ""
  @State private var form: [String: String] = [:]

  var body: some View {
    Group {
      switch question.kind {
      case .confirm:
        HStack {
          Button("No") { onAnswer(.string("no")) }
            .buttonStyle(.bordered)
          Button("Yes") { onAnswer(.string("yes")) }
            .buttonStyle(.borderedProminent)
        }
        .controlSize(.large)
      case .choice, .multi:
        options
      case .text:
        HStack(alignment: .bottom) {
          TextField(question.placeholder ?? "Your answer", text: $text, axis: .vertical)
            .textFieldStyle(.roundedBorder)
            .lineLimit(1...6)
          sendButton(enabled: hasImages || !trimmed(text).isEmpty) { onAnswer(.string(trimmed(text))) }
        }
      case .form:
        fieldsView
      }
    }
    .disabled(disabled)
  }

  private var options: some View {
    let multi = question.kind == .multi
    return VStack(alignment: .leading, spacing: 8) {
      ForEach(question.options, id: \.self) { option in
        let on = selected.contains(option.label)
        Button {
          if multi {
            if on { selected.removeAll { $0 == option.label } } else { selected.append(option.label) }
          } else {
            // One choice answers at once; its radio fills first.
            selected = [option.label]
            onAnswer(.string(option.label))
          }
        } label: {
          ChoiceRow(label: option.label, description: option.description, multi: multi, checked: on, dimmed: false)
        }
        .buttonStyle(.plain)
        .accessibilityLabel(option.description.map { "\(option.label), \($0)" } ?? option.label)
        .accessibilityValue(on ? "selected" : "not selected")
        .sensoryFeedback(.selection, trigger: on)
      }
      if question.allowOther {
        TextField("Other answer", text: $other)
          .textFieldStyle(.roundedBorder)
          .submitLabel(.send)
          .onSubmit { sendChoice(multi: multi) }
      }
      if multi || hasImages || !trimmed(other).isEmpty {
        HStack {
          Spacer()
          Button("Send") { sendChoice(multi: multi) }
            .buttonStyle(.borderedProminent)
            .disabled(!hasImages && selected.isEmpty && trimmed(other).isEmpty)
        }
      }
    }
  }

  private func sendChoice(multi: Bool) {
    let extra = trimmed(other)
    if multi {
      let values = selected + (extra.isEmpty ? [] : [extra])
      guard hasImages || !values.isEmpty else { return }
      onAnswer(.array(values.map { .string($0) }))
    } else if hasImages || !extra.isEmpty {
      onAnswer(.string(extra))
    }
  }

  private var fieldsView: some View {
    let missing = question.fields.contains { $0.required && $0.type != "boolean" && trimmed(form[$0.name] ?? "").isEmpty }
    return VStack(alignment: .leading, spacing: 12) {
      ForEach(question.fields, id: \.self) { field in
        let binding = Binding(
          get: { form[field.name] ?? (field.type == "boolean" ? "false" : "") },
          set: { form[field.name] = $0 })
        switch field.type {
        case "boolean":
          Toggle(field.label, isOn: Binding(get: { binding.wrappedValue == "true" }, set: { binding.wrappedValue = $0 ? "true" : "false" }))
        case "select":
          HStack {
            Text(field.label + (field.required ? " *" : ""))
            Spacer()
            Picker(field.label, selection: binding) {
              Text("Choose").tag("")
              ForEach(field.options, id: \.self) { Text($0).tag($0) }
            }
            .pickerStyle(.menu)
            .labelsHidden()
          }
        default:
          VStack(alignment: .leading, spacing: 4) {
            Text(field.label + (field.required ? " *" : ""))
              .font(.footnote)
              .foregroundStyle(.secondary)
            TextField(field.placeholder ?? "", text: binding, axis: field.type == "textarea" ? .vertical : .horizontal)
              .textFieldStyle(.roundedBorder)
              .keyboardType(field.type == "number" ? .decimalPad : .default)
              .lineLimit(field.type == "textarea" ? 3...8 : 1...1)
          }
        }
      }
      HStack {
        Spacer()
        Button("Send") {
          var values: [String: JSONValue] = [:]
          for field in question.fields {
            values[field.name] = .string(form[field.name] ?? (field.type == "boolean" ? "false" : ""))
          }
          onAnswer(.object(values))
        }
        .buttonStyle(.borderedProminent)
        .disabled(missing)
      }
    }
  }

  private func sendButton(enabled: Bool, action: @escaping () -> Void) -> some View {
    Button(action: action) {
      Image(icon: .sendAnswer).font(.title2)
    }
    .disabled(!enabled)
    .accessibilityLabel("Send Answer")
  }

  private func trimmed(_ value: String) -> String {
    value.trimmingCharacters(in: .whitespacesAndNewlines)
  }
}
