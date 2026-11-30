import Foundation

/// A small Markdown block parser. Foundation's `AttributedString(markdown:)`
/// does inline syntax well but drops block structure, so the app splits the
/// text into blocks here and renders each block's inline text with
/// `AttributedString`.
nonisolated enum MarkdownBlock: Sendable, Hashable {
  case heading(level: Int, text: String)
  case paragraph(String)
  case code(language: String, code: String)
  case listItem(ordered: Bool, marker: String, depth: Int, text: String)
  case quote(String)
  case table(header: [String], rows: [[String]])
  case rule
  /// A line that is only an image: `![alt](url)`.
  case image(alt: String, url: String)

  static func parse(_ markdown: String) -> [MarkdownBlock] {
    let lines = markdown.replacingOccurrences(of: "\r\n", with: "\n").components(separatedBy: "\n")
    var blocks: [MarkdownBlock] = []
    var paragraph: [String] = []
    var index = 0

    func flush() {
      if !paragraph.isEmpty {
        blocks.append(.paragraph(paragraph.joined(separator: "\n")))
        paragraph = []
      }
    }

    while index < lines.count {
      let line = lines[index]
      let trimmed = line.trimmingCharacters(in: .whitespaces)

      // Fenced code: runs to the closing fence, or to the end while it streams.
      if trimmed.hasPrefix("```") || trimmed.hasPrefix("~~~") {
        flush()
        let fence = String(trimmed.prefix(3))
        let language = trimmed.dropFirst(3).trimmingCharacters(in: .whitespaces)
        var code: [String] = []
        index += 1
        while index < lines.count, !lines[index].trimmingCharacters(in: .whitespaces).hasPrefix(fence) {
          code.append(lines[index])
          index += 1
        }
        index += 1
        blocks.append(.code(language: language, code: code.joined(separator: "\n")))
        continue
      }

      if trimmed.isEmpty {
        flush()
        index += 1
        continue
      }

      if let heading = trimmed.firstMatch(of: /^(#{1,6})\s+(.*)$/) {
        flush()
        blocks.append(.heading(level: heading.1.count, text: String(heading.2)))
        index += 1
        continue
      }

      if let image = trimmed.wholeMatch(of: /!\[([^\]]*)\]\(<?([^)\s>]+)>?(?:\s+"[^"]*")?\)/) {
        flush()
        blocks.append(.image(alt: String(image.1), url: String(image.2)))
        index += 1
        continue
      }

      if trimmed.wholeMatch(of: /^(\*\s*\*\s*\*[\s*]*|-\s*-\s*-[\s-]*|_\s*_\s*_[\s_]*)$/) != nil {
        flush()
        blocks.append(.rule)
        index += 1
        continue
      }

      // A table: a row of cells, then a separator row.
      if trimmed.contains("|"), index + 1 < lines.count,
        lines[index + 1].trimmingCharacters(in: .whitespaces).wholeMatch(of: /^\|?\s*:?-+:?\s*(\|\s*:?-+:?\s*)*\|?$/)
          != nil
      {
        flush()
        let header = cells(trimmed)
        var rows: [[String]] = []
        index += 2
        while index < lines.count {
          let row = lines[index].trimmingCharacters(in: .whitespaces)
          guard row.contains("|") else { break }
          rows.append(cells(row))
          index += 1
        }
        blocks.append(.table(header: header, rows: rows))
        continue
      }

      if let item = line.firstMatch(of: /^(\s*)([-*+]|\d{1,9}[.)])\s+(.*)$/) {
        flush()
        let marker = String(item.2)
        let ordered = marker.first?.isNumber ?? false
        let indent = item.1.reduce(0) { $0 + ($1 == "\t" ? 4 : 1) }
        blocks.append(
          .listItem(
            ordered: ordered, marker: ordered ? marker : "•", depth: min(indent / 2, 4), text: String(item.3)))
        index += 1
        continue
      }

      if trimmed.hasPrefix(">") {
        flush()
        var quote: [String] = []
        while index < lines.count {
          let current = lines[index].trimmingCharacters(in: .whitespaces)
          guard current.hasPrefix(">") else { break }
          quote.append(current.dropFirst().trimmingCharacters(in: .whitespaces))
          index += 1
        }
        blocks.append(.quote(quote.joined(separator: "\n")))
        continue
      }

      paragraph.append(trimmed)
      index += 1
    }
    flush()
    return blocks
  }

  private static func cells(_ row: String) -> [String] {
    var value = row
    if value.hasPrefix("|") { value.removeFirst() }
    if value.hasSuffix("|") { value.removeLast() }
    return value.split(separator: "|", omittingEmptySubsequences: false).map {
      $0.trimmingCharacters(in: .whitespaces)
    }
  }

  /// Inline Markdown (bold, italics, code, links) as an attributed string.
  static func inline(_ text: String) -> AttributedString {
    let options = AttributedString.MarkdownParsingOptions(
      allowsExtendedAttributes: false, interpretedSyntax: .inlineOnlyPreservingWhitespace,
      failurePolicy: .returnPartiallyParsedIfPossible)
    return (try? AttributedString(markdown: text, options: options)) ?? AttributedString(text)
  }
}
