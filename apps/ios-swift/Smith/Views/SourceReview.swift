import SwiftUI

/// The shell can route these into composer attachments. Without a handler,
/// append the web prompt to the current agent's editable draft, never send it.
extension EnvironmentValues {
  @Entry var addSourceComment: AddSourceCommentAction? = nil
}

struct AddSourceCommentAction {
  let run: (SourceComment) -> Void
  func callAsFunction(_ comment: SourceComment) { run(comment) }
}

nonisolated enum SourceLocation {
  static func parse(_ input: String) -> (path: String, line: Int?, endLine: Int?) {
    let query = input.trimmingCharacters(in: .whitespacesAndNewlines)
    guard let location = query.firstMatch(of: /[:#]L?([0-9]+)(?:-L?([0-9]+))?$/),
      location.range.lowerBound > query.startIndex, let start = Int(location.1), start > 0
    else { return (query, nil, nil) }
    let end = location.2.flatMap { Int($0) }.map { max(start, $0) }
    return (String(query[..<location.range.lowerBound]), start, end)
  }
}

nonisolated struct SourceComment: Identifiable, Sendable {
  let id = UUID()
  let path: String
  let start: Int
  var end: Int
  var snippet = ""
  var revision: String?
  var removed = false
  var text = ""

  var reference: String {
    let location = "\(path):L\(start)"
    if revision != nil { return location + (removed ? " (old)" : " (new)") }
    return end > start ? "\(location)-L\(end)" : location
  }

  var prompt: String {
    if let revision { return "Diff comments:\n- \(reference) in \(revision): \(text)" }
    let header = "File comments:\n- \(reference): \(text)"
    guard !snippet.isEmpty else { return header }
    var fence = "```"
    if let longest = snippet.matches(of: /`+/).map({ $0.output.count }).max(), longest >= 3 {
      fence = String(repeating: "`", count: longest + 1)
    }
    let ext = (path as NSString).pathExtension.lowercased()
    let language = ext.allSatisfy { $0.isASCII && ($0.isLetter || $0.isNumber) } ? ext : ""
    let code = "\(fence)\(language)\n\(snippet)\n\(fence)".components(separatedBy: "\n")
    return header + "\n" + code.map { $0.isEmpty ? "" : "  " + $0 }.joined(separator: "\n")
  }

  static func excerpt(_ lines: ArraySlice<String>) -> String {
    var kept: [String] = []
    var length = 0
    for line in lines.prefix(20) {
      length += line.utf16.count
      guard length <= 2000 else { break }
      kept.append(line)
      length += 1
    }
    let omitted = lines.count - kept.count
    if omitted > 0 { kept.append("… (\(omitted) more line\(omitted == 1 ? "" : "s"))") }
    return kept.joined(separator: "\n")
  }
}

struct SourceCommentSheet: View {
  @State var comment: SourceComment
  var lines: [String] = []
  @Environment(\.addSourceComment) private var add
  @Environment(ConversationStore.self) private var store: ConversationStore?
  @Environment(\.dismiss) private var dismiss
  @FocusState private var focused: Bool

  private var excerpt: String {
    guard comment.start > 0, comment.end >= comment.start, comment.end <= lines.count else { return comment.snippet }
    return SourceComment.excerpt(lines[(comment.start - 1)..<comment.end])
  }

  var body: some View {
    NavigationStack {
      Form {
        Section {
          if comment.start <= lines.count {
            Stepper("Through line \(comment.end)", value: $comment.end, in: comment.start...lines.count)
          }
          Text(verbatim: excerpt).font(.footnote.monospaced()).lineLimit(6)
        } header: { Text(verbatim: comment.reference).textCase(nil) }
        Section {
          TextField("Comment", text: $comment.text, axis: .vertical)
            .lineLimit(3...10).focused($focused)
        } footer: { Text("Adds this comment to your next message without sending it.") }
      }
      .navigationTitle("Line Comment")
      .navigationBarTitleDisplayMode(.inline)
      .toolbar {
        ToolbarItem(placement: .cancellationAction) { Button("Cancel") { dismiss() } }
        ToolbarItem(placement: .confirmationAction) {
          Button("Add") {
            comment.snippet = excerpt
            comment.text = comment.text.trimmingCharacters(in: .whitespacesAndNewlines)
            if let add { add(comment) } else { store?.composerDraft.append(path: comment.prompt) }
            dismiss()
          }
          .disabled(comment.text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty || (add == nil && store == nil))
        }
      }
      .onAppear { focused = true }
    }
    .interactiveDismissDisabled(!comment.text.isEmpty)
  }
}

/// A match per line. The caller supplies stable IDs for scrolling, including
/// lines inside folds. `:42` goes directly to line 42.
struct SourceFind<ID: Hashable>: View {
  @Binding var selection: ID?
  let matches: (String) -> [ID]
  let close: () -> Void
  @State private var query = ""
  @State private var results: [ID] = []
  @State private var index = 0
  @FocusState private var focused: Bool

  var body: some View {
    HStack(spacing: 2) {
      TextField("Find or :line", text: $query)
        .textFieldStyle(.roundedBorder).focused($focused)
        .autocorrectionDisabled().textInputAutocapitalization(.never)
        .submitLabel(.search).onSubmit { move(1) }
      if !query.isEmpty {
        Text(results.isEmpty ? "0" : "\(index + 1)/\(results.count)")
          .font(.caption.monospacedDigit()).foregroundStyle(.secondary)
      }
      Group {
        Button("Previous", icon: .chevronUp) { move(-1) }
        Button("Next", icon: .chevronDown) { move(1) }
      }
      .labelStyle(.iconOnly).buttonStyle(.bordered).disabled(results.isEmpty)
      Button("Done", action: close).padding(.leading, 6)
    }
    .padding(8).background(.bar)
    .onAppear { focused = true }
    .task(id: query) {
      try? await Task.sleep(for: .milliseconds(140))
      guard !Task.isCancelled else { return }
      results = query.isEmpty ? [] : matches(query)
      index = 0
      selection = results.first
    }
  }

  private func move(_ distance: Int) {
    guard !results.isEmpty else { return }
    index = (index + results.count + distance) % results.count
    selection = results[index]
  }
}

/// Keep UIKit's selection, undo stack and IME composition intact. Only apply
/// foreground attributes after typing pauses, not a replacement document.
struct SourceEditor: UIViewRepresentable {
  @Binding var text: String
  let language: String
  let find: Int
  let line: Int?
  let saving: Bool
  @ScaledMetric(relativeTo: .footnote) private var size: CGFloat = 13

  func makeCoordinator() -> Coordinator { Coordinator(text: $text, language: language) }

  func makeUIView(context: Context) -> UITextView {
    let view = UITextView()
    view.delegate = context.coordinator
    view.autocapitalizationType = .none
    view.autocorrectionType = .no
    view.smartQuotesType = .no
    view.smartDashesType = .no
    view.smartInsertDeleteType = .no
    view.spellCheckingType = .no
    view.isFindInteractionEnabled = true
    view.keyboardDismissMode = .interactive
    view.accessibilityIdentifier = "file-editor"
    view.text = text
    view.font = .monospacedSystemFont(ofSize: size, weight: .regular)
    context.coordinator.highlight(view)
    if let line, line > 1 {
      let prefix = text.split(omittingEmptySubsequences: false, whereSeparator: \.isNewline).prefix(line - 1)
      if let last = prefix.last {
        let position = last.endIndex == text.endIndex ? text.endIndex : text.index(after: last.endIndex)
        view.selectedRange = NSRange(location: position.utf16Offset(in: text), length: 0)
      }
    }
    Task { @MainActor [weak view] in
      guard let view else { return }
      view.becomeFirstResponder()
      view.scrollRangeToVisible(view.selectedRange)
    }
    return view
  }

  func updateUIView(_ view: UITextView, context: Context) {
    let coordinator = context.coordinator
    if view.isEditable == saving { view.isEditable = !saving }
    if view.text != text || view.font?.pointSize != size {
      if view.text != text { view.text = text }
      view.font = .monospacedSystemFont(ofSize: size, weight: .regular)
      coordinator.highlight(view)
    }
    if coordinator.find != find {
      coordinator.find = find
      view.findInteraction?.presentFindNavigator(showingReplace: true)
    }
  }

  final class Coordinator: NSObject, UITextViewDelegate {
    let text: Binding<String>
    let language: String
    var find = 0
    var pending: Task<Void, Never>?

    init(text: Binding<String>, language: String) {
      self.text = text
      self.language = language
    }

    func textViewDidChange(_ textView: UITextView) {
      text.wrappedValue = textView.text
      highlight(textView)
    }

    func highlight(_ view: UITextView) {
      pending?.cancel()
      guard SyntaxHighlighter.language(language) != nil else { return }
      let source = view.text ?? ""
      pending = Task { [weak view, language] in
        try? await Task.sleep(for: .milliseconds(160))
        guard !Task.isCancelled else { return }
        let tokens = await Task.detached { SyntaxHighlighter.tokens(source, language: language) }.value
        guard !Task.isCancelled, let view, view.markedTextRange == nil, source == view.text else { return }
        let storage = view.textStorage
        storage.beginEditing()
        storage.addAttribute(.foregroundColor, value: UIColor.label, range: NSRange(location: 0, length: storage.length))
        var offset = 0
        var colors: [SyntaxHighlighter.Kind: UIColor] = [:]
        for token in tokens {
          let length = token.text.utf16.count
          guard offset + length <= storage.length else { break }
          if token.kind != .plain {
            let color = colors[token.kind] ?? UIColor(CodeTheme.color(token.kind))
            colors[token.kind] = color
            storage.addAttribute(.foregroundColor, value: color, range: NSRange(location: offset, length: length))
          }
          offset += length
        }
        storage.endEditing()
      }
    }
  }
}
