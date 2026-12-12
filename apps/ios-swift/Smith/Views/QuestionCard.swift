import SwiftUI

/// The card of an `ask_user` tool call.
struct QuestionCard: View {
  @Environment(ConversationStore.self) private var store
  let block: ToolBlock
  @State private var sending = false
  @State private var error: String?
  @State private var sent = 0

  var body: some View {
    let question = Question(block)
    let waiting = question.status == .waiting
    VStack(alignment: .leading, spacing: 12) {
      HStack(spacing: 6) {
        Image(systemName: "questionmark.bubble.fill")
        Text(waiting ? "The agent waits for your answer" : "Question")
        Spacer()
      }
      // An overlay, so the header keeps its height while it sends.
      .overlay(alignment: .trailing) {
        if sending { ProgressView().controlSize(.small) }
      }
      .font(.subheadline.weight(.semibold))
      .foregroundStyle(waiting ? AnyShapeStyle(.tint) : AnyShapeStyle(.secondary))

      if !question.prompt.isEmpty {
        MarkdownView(text: question.prompt)
      }

      switch question.status {
      case .waiting where !question.id.isEmpty:
        QuestionForm(question: question, disabled: sending) { answer($0, question: question) }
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

      if let error {
        Label(error, systemImage: "exclamationmark.triangle.fill")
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

  private func answer(_ value: JSONValue, question: Question) {
    sending = true
    error = nil
    Task {
      do {
        try await store.answer(questionId: question.id, value: value)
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
    let symbol =
      multi
      ? (checked ? "checkmark.square.fill" : "square")
      : (checked ? "largecircle.fill.circle" : "circle")
    HStack(alignment: .firstTextBaseline, spacing: 10) {
      Image(systemName: symbol)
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
          sendButton(enabled: !trimmed(text).isEmpty) { onAnswer(.string(trimmed(text))) }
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
      if multi || !trimmed(other).isEmpty {
        HStack {
          Spacer()
          Button("Send") { sendChoice(multi: multi) }
            .buttonStyle(.borderedProminent)
            .disabled(selected.isEmpty && trimmed(other).isEmpty)
        }
      }
    }
  }

  private func sendChoice(multi: Bool) {
    let extra = trimmed(other)
    if multi {
      let values = selected + (extra.isEmpty ? [] : [extra])
      guard !values.isEmpty else { return }
      onAnswer(.array(values.map { .string($0) }))
    } else if !extra.isEmpty {
      onAnswer(.string(extra))
    }
  }

  private var fieldsView: some View {
    let missing = question.fields.contains { $0.required && trimmed(form[$0.name] ?? "").isEmpty }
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
      Image(systemName: "arrow.up.circle.fill").font(.title2)
    }
    .disabled(!enabled)
    .accessibilityLabel("Send Answer")
  }

  private func trimmed(_ value: String) -> String {
    value.trimmingCharacters(in: .whitespacesAndNewlines)
  }
}
