import SwiftUI
import UIKit
import UniformTypeIdentifiers

/// The composer's text input: a `UITextView`, so a paste with images (the
/// Paste menu, or ⌘V on a hardware keyboard) adds them as attachments
/// instead of text. A paste of text works as usual.
struct ComposerTextView: UIViewRepresentable {
  @Binding var text: String
  var placeholder: String
  @Binding var focused: Bool
  @Binding var selection: NSRange
  var menuOpen: Bool
  var onKey: (ComposerKey) -> Void
  var maxLines = 8
  var onPasteImages: ([Data]) -> Void

  func makeUIView(context: Context) -> PastingTextView {
    let view = PastingTextView()
    view.delegate = context.coordinator
    view.font = UIFont.preferredFont(forTextStyle: .body)
    view.adjustsFontForContentSizeCategory = true
    view.backgroundColor = .clear
    view.smartQuotesType = .no
    view.smartDashesType = .no
    view.textContainerInset = .zero
    view.textContainer.lineFragmentPadding = 0
    view.isScrollEnabled = false
    view.setContentCompressionResistancePriority(.defaultLow, for: .horizontal)
    view.setContentHuggingPriority(.defaultHigh, for: .vertical)
    view.accessibilityIdentifier = "composer"
    view.onPasteImages = { onPasteImages($0) }
    return view
  }

  func updateUIView(_ view: PastingTextView, context: Context) {
    context.coordinator.parent = self
    context.coordinator.updating = true
    defer { context.coordinator.updating = false }
    view.onKey = onKey
    if view.menuOpen != menuOpen {
      view.menuOpen = menuOpen
      UIMenuSystem.main.setNeedsRebuild()
    }
    view.onPasteImages = { onPasteImages($0) }
    if view.text != text {
      // End an autocorrection or marked text first, so the keyboard does
      // not put it back after the field is cleared.
      view.unmarkText()
      view.text = text
    }
    if view.markedTextRange == nil, view.selectedRange != selection, NSMaxRange(selection) <= text.utf16.count {
      view.selectedRange = selection
      view.scrollRangeToVisible(selection)
    }
    view.accessibilityLabel = placeholder
    view.placeholder = placeholder
    // Check again when the change runs: a tap on the field focuses it
    // before the binding says so, and must not be undone.
    let coordinator = context.coordinator
    if focused && !view.isFirstResponder && view.window != nil {
      DispatchQueue.main.async { if coordinator.parent.focused { view.becomeFirstResponder() } }
    } else if !focused && view.isFirstResponder {
      DispatchQueue.main.async { if !coordinator.parent.focused { view.resignFirstResponder() } }
    }
  }

  func sizeThatFits(_ proposal: ProposedViewSize, uiView: PastingTextView, context: Context) -> CGSize? {
    let width = proposal.width ?? 300
    let font = uiView.font ?? UIFont.preferredFont(forTextStyle: .body)
    let fitting = uiView.sizeThatFits(CGSize(width: width, height: .greatestFiniteMagnitude)).height
    let lineHeight = font.lineHeight
    let maxHeight = ceil(lineHeight * CGFloat(maxLines))
    let height = min(max(fitting, ceil(lineHeight)), maxHeight)
    let scroll = fitting > maxHeight
    if uiView.isScrollEnabled != scroll {
      DispatchQueue.main.async { uiView.isScrollEnabled = scroll }
    }
    return CGSize(width: width, height: height)
  }

  func makeCoordinator() -> Coordinator { Coordinator(parent: self) }

  final class Coordinator: NSObject, UITextViewDelegate {
    var parent: ComposerTextView
    var updating = false

    init(parent: ComposerTextView) { self.parent = parent }

    func textViewDidChange(_ textView: UITextView) {
      guard !updating else { return }
      parent.text = textView.text
      parent.selection = textView.selectedRange
      (textView as? PastingTextView)?.updatePlaceholder()
      textView.invalidateIntrinsicContentSize()
    }

    func textViewDidChangeSelection(_ textView: UITextView) {
      guard !updating, parent.selection != textView.selectedRange else { return }
      parent.selection = textView.selectedRange
    }

    func textViewDidBeginEditing(_ textView: UITextView) {
      if !parent.focused { parent.focused = true }
    }

    func textViewDidEndEditing(_ textView: UITextView) {
      if parent.focused { parent.focused = false }
    }
  }
}

enum ComposerKey { case next, previous, accept, dismiss, send, followUp, backspace }

/// A text view that takes images from the pasteboard.
final class PastingTextView: UITextView {
  var onPasteImages: (([Data]) -> Void)?

  var onKey: ((ComposerKey) -> Void)?
  var menuOpen = false

  // Hardware Return submits; the software keyboard still adds a newline. Leave
  // Shift-Return and selection/navigation outside a menu to the text system.
  override var keyCommands: [UIKeyCommand]? {
    guard markedTextRange == nil else { return super.keyCommands }
    var commands = super.keyCommands ?? []
    func bind(_ input: String, _ flags: UIKeyModifierFlags = []) {
      let key = UIKeyCommand(input: input, modifierFlags: flags, action: #selector(handleKey(_:)))
      key.wantsPriorityOverSystemBehavior = true
      commands.append(key)
    }
    bind("\r")
    bind("\r", .alternate)
    if menuOpen {
      bind(UIKeyCommand.inputUpArrow)
      bind(UIKeyCommand.inputDownArrow)
      bind("j", .command)
      bind("k", .command)
      bind("\t")
      bind(UIKeyCommand.inputEscape)
    }
    return commands
  }

  @objc private func handleKey(_ key: UIKeyCommand) {
    guard markedTextRange == nil else { return }
    switch key.input {
    case UIKeyCommand.inputUpArrow, "k": onKey?(.previous)
    case UIKeyCommand.inputDownArrow, "j": onKey?(.next)
    case UIKeyCommand.inputEscape: onKey?(.dismiss)
    case "\t": onKey?(.accept)
    default: onKey?(key.modifierFlags.contains(.alternate) ? .followUp : .send)
    }
  }

  override func deleteBackward() {
    if !hasText && markedTextRange == nil { onKey?(.backspace) }
    else { super.deleteBackward() }
  }

  private let placeholderLabel = UILabel()

  var placeholder: String = "" {
    didSet {
      placeholderLabel.text = placeholder
      updatePlaceholder()
    }
  }

  override var text: String! {
    didSet { updatePlaceholder() }
  }

  override init(frame: CGRect, textContainer: NSTextContainer?) {
    super.init(frame: frame, textContainer: textContainer)
    placeholderLabel.font = UIFont.preferredFont(forTextStyle: .body)
    placeholderLabel.adjustsFontForContentSizeCategory = true
    placeholderLabel.textColor = .placeholderText
    placeholderLabel.isAccessibilityElement = false
    placeholderLabel.translatesAutoresizingMaskIntoConstraints = false
    addSubview(placeholderLabel)
    NSLayoutConstraint.activate([
      placeholderLabel.leadingAnchor.constraint(equalTo: leadingAnchor),
      placeholderLabel.topAnchor.constraint(equalTo: topAnchor),
      placeholderLabel.widthAnchor.constraint(lessThanOrEqualTo: widthAnchor),
    ])
  }

  @available(*, unavailable)
  required init?(coder: NSCoder) { fatalError("init(coder:) is not used") }

  func updatePlaceholder() {
    placeholderLabel.isHidden = !(text ?? "").isEmpty
  }

  /// The pasteboard has an image (the check does not read the data, so it
  /// does not show the paste prompt).
  static var pasteboardHasImages: Bool {
    UIPasteboard.general.hasImages
      || UIPasteboard.general.contains(pasteboardTypes: [UTType.image.identifier])
  }

  override func canPerformAction(_ action: Selector, withSender sender: Any?) -> Bool {
    if action == #selector(paste(_:)) && Self.pasteboardHasImages { return true }
    return super.canPerformAction(action, withSender: sender)
  }

  override func paste(_ sender: Any?) {
    guard Self.pasteboardHasImages else {
      super.paste(sender)
      return
    }
    let providers = UIPasteboard.general.itemProviders
    // Text items without an image (a mixed paste) still go in as text.
    let texts = UIPasteboard.general.items.compactMap { item -> String? in
      guard !item.keys.contains(where: { UTType($0)?.conforms(to: .image) ?? false }) else { return nil }
      return item[UTType.utf8PlainText.identifier] as? String ?? item[UTType.plainText.identifier] as? String
    }
    if !texts.isEmpty { insertText(texts.joined(separator: "\n")) }
    Task { @MainActor in
      var images: [Data] = []
      for provider in providers {
        if let data = await Self.imageData(from: provider) { images.append(data) }
      }
      if images.isEmpty, let image = UIPasteboard.general.image, let data = image.pngData() {
        images.append(data)
      }
      if !images.isEmpty { onPasteImages?(images) }
    }
  }

  /// The original bytes of the provider's image (PNG, JPEG, HEIC, GIF, …).
  static func imageData(from provider: NSItemProvider) async -> Data? {
    let preferred = [UTType.png, .jpeg, .heic, .gif, .webP, .tiff, .image]
    let registered = provider.registeredTypeIdentifiers.compactMap(UTType.init)
    guard
      let type = preferred.first(where: { want in registered.contains { $0.conforms(to: want) } })
        .flatMap({ want in registered.first { $0.conforms(to: want) } })
    else { return nil }
    return await withCheckedContinuation { continuation in
      _ = provider.loadDataRepresentation(forTypeIdentifier: type.identifier) { data, _ in
        continuation.resume(returning: data)
      }
    }
  }
}
