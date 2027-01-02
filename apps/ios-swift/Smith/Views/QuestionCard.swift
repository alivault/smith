import SwiftUI
import PhotosUI
import UniformTypeIdentifiers

private nonisolated struct AnswerImage: Transferable {
  let data: Data

  static var transferRepresentation: some TransferRepresentation {
    DataRepresentation(importedContentType: .image) { AnswerImage(data: $0) }
  }
}

struct QuestionCard: View {
  @Environment(ConversationStore.self) private var store
  let block: ToolBlock
  var child: Subagent?
  @State private var photos: [PhotosPickerItem] = []
  @State private var importing = false
  @State private var sending = false
  @State private var error: String?
  @State private var sent = 0

  private var questionID: String { Question(block).id }
  private var draft: Binding<QuestionDraft> {
    let id = questionID
    return Binding(
      get: { store.questionDrafts[id] ?? QuestionDraft() }, set: { store.questionDrafts[id] = $0 })
  }
  private var images: [PromptImage] { draft.wrappedValue.images }

  private func shownQuestion() -> Question {
    var question = Question(block)
    if question.status == .waiting, let text = store.chatAnswers[question.id] {
      question.status = .answered(text: text, via: .chat)
    }
    return question
  }

  var body: some View {
    let question = shownQuestion()
    let waiting = question.status == .waiting
    VStack(alignment: .leading, spacing: 12) {
      HStack(spacing: 6) {
        Image(icon: .question)
        Text(waiting ? "\(child?.title ?? "The agent") waits for your answer" : "Question")
        Spacer()
      }
      .overlay(alignment: .trailing) {
        if sending || (!waiting && block.running) { SmithSpinner(size: .sm, label: "Sending") }
      }
      .font(.subheadline.weight(.semibold))
      .foregroundStyle(waiting ? AnyShapeStyle(.tint) : AnyShapeStyle(.secondary))

      if !question.prompt.isEmpty {
        MarkdownView(text: question.prompt)
      }
      QuestionPictures(question: question)

      switch question.status {
      case .waiting where !question.id.isEmpty:
        QuestionForm(question: question, disabled: sending || importing, draft: draft) {
          attachments.disabled(sending || importing)
        } onAnswer: {
          answer($0, question: question)
        }
        pastedImages.disabled(sending || importing)
      case .answered where question.answered != nil:
        if let answered = question.answered {
          AnsweredChoices(question: question, options: answered.options, values: answered.values)
        }
      case .answered(let text, let via):
        VStack(alignment: .leading, spacing: 2) {
          Text(Self.title(via))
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

  private static func title(_ via: Question.Via) -> String {
    switch via {
    case .chat: "You answered in chat"
    case .agent: "Another agent answered"
    case .card: "Your answer"
    }
  }

  @ViewBuilder private var pastedImages: some View {
    if !images.isEmpty {
      ScrollView(.horizontal) {
        HStack {
          ForEach(images) { attachment in
            if let image = UIImage(data: attachment.data) {
              Button { draft.wrappedValue.images.removeAll { $0.id == attachment.id } } label: {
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
  }

  private var attachments: some View {
    HStack {
      if images.count < ImageProcessing.maxImages {
        PhotosPicker(selection: $photos, maxSelectionCount: ImageProcessing.maxImages - images.count, matching: .images) {
          Label("Add Images", systemImage: "photo").labelStyle(.iconOnly).frame(width: 36, height: 36)
        }
        PasteButton(payloadType: AnswerImage.self) { pasted in
          Task {
            importing = true
            for image in pasted.prefix(ImageProcessing.maxImages - images.count) { await attach(image.data) }
            importing = false
          }
        }.labelStyle(.iconOnly).controlSize(.small)
        if importing { ProgressView() }
      }
    }
    .font(.body)
    .frame(height: 36)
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
    draft.wrappedValue.images.append(image)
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
        store.questionDrafts[question.id] = nil
        sent += 1
      } catch {
        self.error = error.localizedDescription
      }
      sending = false
    }
  }
}

private struct AnsweredChoices: View {
  @Environment(\.dynamicTypeSize) private var typeSize
  let question: Question
  let options: [Question.Option]
  let values: [String]

  var body: some View {
    let labels = Set(options.map(\.label))
    let other = values.filter { !$0.isEmpty && !labels.contains($0) }
    VStack(alignment: .leading, spacing: 8) {
      OptionGrid(ratio: question.hasOptionPictures ? question.optionRatio : nil, oneColumn: typeSize.isAccessibilitySize) {
        ForEach(options, id: \.self) { option in
          row(option, checked: values.contains(option.label))
        }
      }
      ForEach(other, id: \.self) { text in
        row(Question.Option(label: text), checked: true)
      }
    }
    .accessibilityElement(children: .contain)
    .accessibilityLabel("Choices")
  }

  private func row(_ option: Question.Option, checked: Bool) -> some View {
    ChoiceTile(
      option: option, question: question, picture: question.picture(option), checked: checked, dimmed: !checked)
  }
}

private struct ChoiceTile: View {
  @Environment(\.dynamicTypeSize) private var typeSize
  let option: Question.Option
  let question: Question
  let picture: Question.Picture?
  let checked: Bool
  var dimmed = false
  var choose: (() -> Void)?

  var body: some View {
    VStack(spacing: 0) {
      if let picture {
        QuestionPictureView(picture: picture, question: question)
          .aspectRatio(max(question.optionRatio, typeSize.isAccessibilitySize ? 0.9 : 0), contentMode: .fit)
          .opacity(dimmed ? 0.6 : 1)
      }
      if let choose {
        Button(action: choose) { label }.buttonStyle(.plain).accessibilityLabel(spoken)
          .accessibilityValue(checked ? "selected" : "not selected")
      } else {
        label
          .accessibilityElement(children: .ignore)
          .accessibilityLabel(spoken)
          .accessibilityValue(checked ? "selected" : "not selected")
      }
    }
    .frame(maxWidth: .infinity, maxHeight: picture == nil ? nil : .infinity, alignment: .top)
    .background(Color(.tertiarySystemBackground).opacity(dimmed ? 0.5 : 1))
    .clipShape(.rect(cornerRadius: 12))
    .overlay {
      RoundedRectangle(cornerRadius: 12).strokeBorder(.tint.opacity(checked ? 0.8 : 0), lineWidth: 1.5)
    }
    .layoutValue(key: HasPicture.self, value: picture != nil)
    .sensoryFeedback(.selection, trigger: checked)
  }

  private var spoken: String { option.description.map { "\(option.label), \($0)" } ?? option.label }

  private var symbol: Icon {
    question.kind == .multi ? (checked ? .checkboxOn : .checkbox) : (checked ? .radioOn : .radio)
  }

  private var label: some View {
    HStack(alignment: .firstTextBaseline, spacing: 10) {
      Image(icon: symbol)
        .foregroundStyle(checked ? AnyShapeStyle(.tint) : AnyShapeStyle(.tertiary))
        .contentTransition(.symbolEffect(.replace))
      VStack(alignment: .leading, spacing: 2) {
        Text(option.label).foregroundStyle(dimmed ? .secondary : .primary)
        if let description = option.description {
          Text(description).font(.footnote).foregroundStyle(dimmed ? .tertiary : .secondary)
        }
      }
      Spacer(minLength: 0)
    }
    .padding(12)
    .frame(maxWidth: .infinity, minHeight: 44, alignment: .leading)
    .contentShape(.rect)
  }
}

private nonisolated struct HasPicture: LayoutValueKey {
  static let defaultValue = false
}

private struct OptionGrid: Layout {
  let ratio: Double?
  let oneColumn: Bool
  private let gap: CGFloat = 8

  private struct Line {
    var items: [Int]
    var width: CGFloat
    var height: CGFloat
  }

  private func columns(_ width: CGFloat, pictures: Int) -> Int {
    guard let ratio, pictures > 1, !oneColumn else { return 1 }
    let smallest: CGFloat = ratio > 1.4 ? 220 : 150
    let fit = max(1, Int((width + gap) / (smallest + gap)))
    return min(fit, pictures == 2 || pictures == 4 ? 2 : 3)
  }

  private func lines(_ width: CGFloat, _ subviews: Subviews) -> [Line] {
    let count = columns(width, pictures: subviews.count { $0[HasPicture.self] })
    let column = (width - gap * CGFloat(count - 1)) / CGFloat(count)
    var groups: [[Int]] = []
    var open = false
    for index in subviews.indices {
      let picture = subviews[index][HasPicture.self]
      if picture, open, let last = groups.last, last.count < count {
        groups[groups.count - 1].append(index)
      } else {
        groups.append([index])
      }
      open = picture
    }
    return groups.map { items in
      let width = subviews[items[0]][HasPicture.self] ? column : width
      let height = items.map { subviews[$0].sizeThatFits(ProposedViewSize(width: width, height: nil)).height }.max() ?? 0
      return Line(items: items, width: width, height: height)
    }
  }

  func sizeThatFits(proposal: ProposedViewSize, subviews: Subviews, cache: inout Void) -> CGSize {
    let width = proposal.replacingUnspecifiedDimensions(by: CGSize(width: 320, height: 0)).width
    let lines = lines(width, subviews)
    return CGSize(
      width: width, height: lines.map(\.height).reduce(0, +) + gap * CGFloat(max(0, lines.count - 1)))
  }

  func placeSubviews(in bounds: CGRect, proposal: ProposedViewSize, subviews: Subviews, cache: inout Void) {
    var y = bounds.minY
    for line in lines(bounds.width, subviews) {
      for (column, index) in line.items.enumerated() {
        subviews[index].place(
          at: CGPoint(x: bounds.minX + CGFloat(column) * (line.width + gap), y: y),
          proposal: ProposedViewSize(width: line.width, height: line.height))
      }
      y += line.height + gap
    }
  }
}

private struct QuestionPictureView: View {
  @Environment(ConversationStore.self) private var store
  @Environment(Lightbox.self) private var lightbox: Lightbox?
  let picture: Question.Picture
  let question: Question

  private func url(_ picture: Question.Picture) -> URL? {
    store.client.resource(picture.path).flatMap { URL(string: "\($0.absoluteString)#\(question.id)-\(picture.id)") }
  }

  var body: some View {
    let url = url(picture)
    Button(action: open) {
      Color(.quaternarySystemFill)
        .overlay {
          RemoteImage(url: url, fill: false) { failed in
            if failed { Image(icon: .imageError).foregroundStyle(.secondary) } else { SmithSpinner(size: .sm) }
          }
        }
        .clipped()
        .contentShape(.rect)
    }
    .buttonStyle(.plain)
    .modifier(ZoomSource(url: url, namespace: lightbox?.namespace))
    .accessibilityLabel("View \(picture.label)")
    .accessibilityAddTraits(.isImage)
    .accessibilityIdentifier("question-picture")
  }

  private func open() {
    guard let lightbox, let start = url(picture) else { return }
    let shown = question.pictures.compactMap { picture in url(picture).map { (url: $0, picture: picture) } }
    let options = Dictionary(
      shown.compactMap { item in item.picture.option.map { (item.url, $0) } }, uniquingKeysWith: { first, _ in first })
    let multi = question.kind == .multi
    let id = question.id
    let canChoose = question.status == .waiting
    lightbox.open(
      start, in: shown.map(\.url),
      gallery: Lightbox.Gallery(
        labels: Dictionary(shown.map { ($0.url, $0.picture.label) }, uniquingKeysWith: { first, _ in first }),
        options: Set(options.keys),
        isChosen: { [store] in
          guard let option = options[$0] else { return false }
          return store.questionDrafts[id]?.selected.contains(option) == true
        },
        choose: canChoose
          ? { [store] in
            guard let option = options[$0] else { return false }
            store.questionDrafts[id, default: QuestionDraft()].choose(option, multi: multi)
            return !multi
          } : nil))
  }
}

private struct ZoomSource: ViewModifier {
  let url: URL?
  let namespace: Namespace.ID?

  func body(content: Content) -> some View {
    if let url, let namespace { content.matchedTransitionSource(id: url, in: namespace) } else { content }
  }
}

private struct QuestionPictures: View {
  @Environment(\.dynamicTypeSize) private var typeSize
  let question: Question

  var body: some View {
    let pictures = question.questionPictures
    if !pictures.isEmpty {
      OptionGrid(ratio: pictures[0].ratio, oneColumn: typeSize.isAccessibilitySize) {
        ForEach(pictures) { picture in
          QuestionPictureView(picture: picture, question: question)
            .aspectRatio(min(2.4, max(0.75, pictures[0].ratio)), contentMode: .fit)
            .clipShape(.rect(cornerRadius: 12))
            .layoutValue(key: HasPicture.self, value: true)
        }
      }
    }
  }
}

private struct QuestionForm<Attachments: View>: View {
  @Environment(\.dynamicTypeSize) private var typeSize
  let question: Question
  let disabled: Bool
  @Binding var draft: QuestionDraft
  @ViewBuilder let attachments: () -> Attachments
  let onAnswer: (JSONValue) -> Void

  private var hasImages: Bool { !draft.images.isEmpty }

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
          TextField(question.placeholder ?? "Your answer", text: $draft.text, axis: .vertical)
            .textFieldStyle(.roundedBorder)
            .lineLimit(1...6)
          sendButton(enabled: hasImages || !trimmed(draft.text).isEmpty) { onAnswer(.string(trimmed(draft.text))) }
        }
        attachments()
      case .form:
        fieldsView
      }
    }
    .disabled(disabled)
  }

  private var options: some View {
    let multi = question.kind == .multi
    let value = question.value(draft)
    return VStack(alignment: .leading, spacing: 8) {
      OptionGrid(ratio: question.hasOptionPictures ? question.optionRatio : nil, oneColumn: typeSize.isAccessibilitySize) {
        ForEach(question.options, id: \.self) { option in
          ChoiceTile(
            option: option, question: question, picture: question.picture(option),
            checked: draft.selected.contains(option.label)
          ) {
            draft.choose(option.label, multi: multi)
          }
        }
      }
      if question.allowOther {
        TextField("Other answer", text: Binding(get: { draft.other }, set: { draft.type($0, multi: multi) }))
          .textFieldStyle(.roundedBorder)
          .submitLabel(.send)
          .onSubmit { if let value = question.value(draft) { onAnswer(value) } }
      }
      HStack {
        attachments()
        Spacer()
        Button("Send") { if let value { onAnswer(value) } }
          .buttonStyle(.borderedProminent)
          .disabled(value == nil)
          .accessibilityIdentifier("send-choice")
      }
    }
  }

  private var fieldsView: some View {
    let missing = question.fields.contains { $0.required && $0.type != "boolean" && trimmed(draft.form[$0.name] ?? "").isEmpty }
    return VStack(alignment: .leading, spacing: 12) {
      ForEach(question.fields, id: \.self) { field in
        let binding = Binding(
          get: { draft.form[field.name] ?? (field.type == "boolean" ? "false" : "") },
          set: { draft.form[field.name] = $0 })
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
        attachments()
        Spacer()
        Button("Send") {
          var values: [String: JSONValue] = [:]
          for field in question.fields {
            values[field.name] = .string(draft.form[field.name] ?? (field.type == "boolean" ? "false" : ""))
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
