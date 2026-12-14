import SwiftUI
import UIKit

/// A fenced code block: the language, a copy button, and the code with
/// syntax colors (Xcode's default light and dark themes). The colors come
/// from a child task off the main actor and a cache; a block that streams
/// gets them when it rests.
struct CodeBlockView: View {
  let language: String
  let code: String
  /// Some lines of a giant block (the list shows it in several rows): the
  /// first has the header, and the corners are round only at the two ends.
  var part: Part?

  struct Part: Equatable {
    var first: Bool
    var last: Bool
    /// The whole block, for Copy.
    var whole: String
    /// The longest line of the whole block: every part is as wide, so the
    /// parts scroll sideways the same distance.
    var columns: Int
  }

  @Environment(\.dynamicTypeSize) private var typeSize
  /// The colored code, with the code it is of (a block that streams shows
  /// its plain new code until it rests).
  @State private var highlighted: (key: CodeKey, text: AttributedString)?
  @State private var copied = 0
  @State private var width: CGFloat = 0

  private var isDiff: Bool { SyntaxHighlighter.language(language) == .diff }

  var body: some View {
    VStack(alignment: .leading, spacing: 0) {
      if part?.first ?? true { header }
      ScrollView(.horizontal, showsIndicators: false) {
        Group {
          if isDiff {
            DiffLines(code: code, minWidth: width)
          } else {
            Text(
              highlighted.flatMap { $0.key == CodeKey(language: language, code: code) ? $0.text : nil }
                ?? AttributedString(code))
              .fixedSize(horizontal: true, vertical: true)
              .frame(minWidth: partWidth, alignment: .leading)
              .padding(.horizontal, 12)
              .padding(.top, part.map { $0.first ? 12 : 0 } ?? 12)
              .padding(.bottom, part.map { $0.last ? 12 : 0 } ?? 12)
          }
        }
        .font(.system(.footnote, design: .monospaced))
        .textSelection(.enabled)
      }
      .onGeometryChange(for: CGFloat.self) { $0.size.width } action: { width = $0 }
    }
    .background(Color(.secondarySystemBackground), in: shape)
    .sensoryFeedback(.success, trigger: copied)
    .accessibilityElement(children: .contain)
    .accessibilityIdentifier("code-block")
    .task(id: copied) {
      guard copied > 0 else { return }
      try? await Task.sleep(for: .seconds(1.5))
      copied = 0
    }
    .task(id: CodeKey(language: language, code: code)) {
      guard !isDiff else { return }
      let key = CodeKey(language: language, code: code)
      if let cached = HighlightCache.shared.get(key) {
        highlighted = (key, cached)
        return
      }
      // A block that streams changes at each token, and each change
      // cancels this task: color it when it rests for 0.3 s (one highlight,
      // not one per token). A child task, off the main actor.
      try? await Task.sleep(for: .milliseconds(300))
      guard !Task.isCancelled else { return }
      async let result = HighlightCache.shared.highlight(key)
      let value = await result
      if !Task.isCancelled { highlighted = (key, value) }
    }
  }

  private var shape: UnevenRoundedRectangle {
    let top: CGFloat = part.map { $0.first ? 12 : 0 } ?? 12
    let bottom: CGFloat = part.map { $0.last ? 12 : 0 } ?? 12
    return UnevenRoundedRectangle(
      topLeadingRadius: top, bottomLeadingRadius: bottom, bottomTrailingRadius: bottom, topTrailingRadius: top)
  }

  /// The width of the whole block's longest line (a part's own lines can
  /// be shorter).
  private var partWidth: CGFloat? {
    guard let part else { return nil }
    let traits = UITraitCollection(preferredContentSizeCategory: UIContentSizeCategory(typeSize))
    let size = UIFont.preferredFont(forTextStyle: .footnote, compatibleWith: traits).pointSize
    let font = UIFont.monospacedSystemFont(ofSize: size, weight: .regular)
    return ceil(("0" as NSString).size(withAttributes: [.font: font]).width * CGFloat(part.columns))
  }

  private var header: some View {
    HStack {
      Text(label)
        .font(.caption.weight(.medium))
        .foregroundStyle(.secondary)
      Spacer()
      Button {
        UIPasteboard.general.string = part?.whole ?? code
        copied += 1
      } label: {
        Image(icon: copied > 0 ? .check : .copy)
          .font(.caption)
          .contentTransition(.symbolEffect(.replace))
      }
      .buttonStyle(.borderless)
      .accessibilityLabel("Copy Code")
    }
    .padding(.horizontal, 12)
    .padding(.top, 8)
  }

  private var label: String {
    let name = language.trimmingCharacters(in: .whitespaces)
    return name.isEmpty ? "code" : name
  }
}

/// A diff: each line with a green or red background across the block.
private struct DiffLines: View {
  let code: String
  /// The block's width, so that a short line's color goes across the block.
  let minWidth: CGFloat

  var body: some View {
    VStack(alignment: .leading, spacing: 0) {
      ForEach(Array(code.split(separator: "\n", omittingEmptySubsequences: false).enumerated()), id: \.offset) {
        _, line in
        let kind = Self.kind(line)
        Text(line.isEmpty ? " " : String(line))
          .foregroundStyle(Self.foreground(kind))
          .fixedSize()
          .frame(maxWidth: .infinity, alignment: .leading)
          .padding(.horizontal, 12)
          .padding(.vertical, 1)
          .background(Self.background(kind))
      }
    }
    .frame(minWidth: minWidth, alignment: .leading)
    .fixedSize(horizontal: true, vertical: false)
    .padding(.vertical, 10)
  }

  static func kind(_ line: Substring) -> SyntaxHighlighter.Kind {
    SyntaxHighlighter.tokens(String(line), language: "diff").first?.kind ?? .plain
  }

  static func foreground(_ kind: SyntaxHighlighter.Kind) -> Color {
    switch kind {
    case .inserted: CodeTheme.color(.inserted)
    case .deleted: CodeTheme.color(.deleted)
    case .hunk: CodeTheme.color(.hunk)
    case .heading: .secondary
    default: .primary
    }
  }

  static func background(_ kind: SyntaxHighlighter.Kind) -> Color {
    switch kind {
    case .inserted: Color.green.opacity(0.16)
    case .deleted: Color.red.opacity(0.16)
    case .hunk: Color.blue.opacity(0.08)
    default: .clear
    }
  }
}

nonisolated struct CodeKey: Hashable, Sendable {
  var language: String
  var code: String
}

/// Highlighted code blocks, kept so that a view that comes back (a scroll, a
/// new state of the conversation) does not tokenize again.
nonisolated final class HighlightCache: @unchecked Sendable {
  static let shared = HighlightCache()
  private let cache = NSCache<Box, Value>()

  private final class Box: NSObject {
    let key: CodeKey
    init(_ key: CodeKey) { self.key = key }
    override var hash: Int { key.hashValue }
    override func isEqual(_ object: Any?) -> Bool { (object as? Box)?.key == key }
  }

  private final class Value {
    let text: AttributedString
    init(_ text: AttributedString) { self.text = text }
  }

  init() { cache.countLimit = 300 }

  func get(_ key: CodeKey) -> AttributedString? { cache.object(forKey: Box(key))?.text }

  func highlight(_ key: CodeKey) -> AttributedString {
    if let cached = get(key) { return cached }
    let text = CodeTheme.attributed(SyntaxHighlighter.tokens(key.code, language: key.language))
    cache.setObject(Value(text), forKey: Box(key), cost: key.code.utf8.count)
    return text
  }
}

/// The colors of Xcode's default light and dark themes. The colors adapt to
/// the appearance by themselves, so one highlight serves both.
nonisolated enum CodeTheme {
  static func attributed(_ tokens: [SyntaxHighlighter.Token]) -> AttributedString {
    var result = AttributedString()
    for token in tokens {
      var part = AttributedString(token.text)
      if token.kind != .plain {
        part.foregroundColor = color(token.kind)
        if token.kind == .keyword || token.kind == .heading || token.kind == .emphasis {
          part.inlinePresentationIntent = .stronglyEmphasized
        }
      }
      result += part
    }
    return result
  }

  static func color(_ kind: SyntaxHighlighter.Kind) -> Color {
    let pair: (light: UInt32, dark: UInt32) =
      switch kind {
      case .keyword, .tag: (0x9B2393, 0xFC5FA3)
      case .string: (0xC41A16, 0xFC6A5D)
      case .comment: (0x5D6C79, 0x7F8C98)
      case .number: (0x1C00CF, 0xD0BF69)
      case .type: (0x3900A0, 0xD0A8FF)
      case .function: (0x326D74, 0x67B7A4)
      case .attribute: (0x815F03, 0xBF8555)
      case .variable: (0x0F68A0, 0x41A1C0)
      case .inserted: (0x1A7F37, 0x6BD68A)
      case .deleted: (0xC41A16, 0xFF7B72)
      case .hunk: (0x0F68A0, 0x6BB5FF)
      case .heading, .emphasis: (0x9B2393, 0xFC5FA3)
      case .plain: (0x000000, 0xFFFFFF)
      }
    return Color(
      UIColor { traits in
        UIColor(rgb: traits.userInterfaceStyle == .dark ? pair.dark : pair.light)
      })
  }
}

extension UIColor {
  nonisolated convenience init(rgb: UInt32) {
    self.init(
      red: CGFloat((rgb >> 16) & 0xFF) / 255, green: CGFloat((rgb >> 8) & 0xFF) / 255,
      blue: CGFloat(rgb & 0xFF) / 255, alpha: 1)
  }
}
