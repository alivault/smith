import Foundation

nonisolated enum MarkdownBlock: Sendable, Hashable {
  case heading(level: Int, text: String)
  case paragraph(String)
  case code(language: String, code: String)
  case diagram(code: String)
  case listItem(ordered: Bool, marker: String, depth: Int, text: String)
  case quote(String)
  case table(header: [String], alignments: [TableAlignment], rows: [[String]])
  case rule
  case image(alt: String, url: String)

  enum TableAlignment: Sendable, Hashable {
    case leading, center, trailing
  }

  static func blocks(_ markdown: String) -> [MarkdownBlock] {
    let key = markdown as NSString
    if let hit = blockCache.object(forKey: key) { return hit.value }
    memoLock.lock()
    let last = memo
    memoLock.unlock()
    if let last, markdown.hasPrefix(last.prefix) {
      let rest = markdown[last.prefix.endIndex...]
      var known = last.blocks
      var tail = rest
      if let split = lastBlockBoundary(rest), split > rest.startIndex {
        known += parse(String(rest[..<split]))
        tail = rest[split...]
        remember(prefix: String(markdown[..<split]), blocks: known)
      }
      return known + parse(String(tail))
    }
    if let split = lastBlockBoundary(markdown[...]), split > markdown.startIndex {
      let known = parse(String(markdown[..<split]))
      remember(prefix: String(markdown[..<split]), blocks: known)
      let value = known + parse(String(markdown[split...]))
      blockCache.setObject(Box(value), forKey: key, cost: markdown.utf16.count)
      return value
    }
    let value = parse(markdown)
    blockCache.setObject(Box(value), forKey: key, cost: markdown.utf16.count)
    return value
  }

  private struct Memo {
    var prefix: String
    var blocks: [MarkdownBlock]
  }
  nonisolated(unsafe) private static var memo: Memo?
  private static let memoLock = NSLock()

  private static func remember(prefix: String, blocks: [MarkdownBlock]) {
    memoLock.lock()
    memo = Memo(prefix: prefix, blocks: blocks)
    memoLock.unlock()
  }

  static func lastBlockBoundary(_ text: Substring) -> String.Index? {
    var boundary: String.Index?
    var fence: Substring?
    var previousBlank = false
    var lineStart = text.startIndex
    while lineStart < text.endIndex {
      let lineEnd = text[lineStart...].firstIndex(of: "\n") ?? text.endIndex
      let next = lineEnd < text.endIndex ? text.index(after: lineEnd) : lineEnd
      let line = text[lineStart..<lineEnd].drop { $0 == " " || $0 == "\t" }
      var blank = false
      if let open = fence {
        if line.hasPrefix(open) { fence = nil }
      } else if line.hasPrefix("```") || line.hasPrefix("~~~") {
        fence = line.prefix(3)
      } else if line.allSatisfy({ $0 == " " || $0 == "\t" || $0 == "\r" }) {
        blank = true
        if !previousBlank, next < text.endIndex { boundary = lineStart }
      }
      previousBlank = blank
      lineStart = next
    }
    return boundary
  }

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
        let closed = index < lines.count
        index += 1
        if closed && language.lowercased() == "mermaid" {
          blocks.append(.diagram(code: code.joined(separator: "\n")))
        } else {
          blocks.append(.code(language: language, code: code.joined(separator: "\n")))
        }
        continue
      }

      if trimmed.isEmpty {
        flush()
        index += 1
        continue
      }

      let first = trimmed.first
      if first == "#", let heading = trimmed.firstMatch(of: /^(#{1,6})\s+(.*)$/) {
        flush()
        blocks.append(.heading(level: heading.1.count, text: String(heading.2)))
        index += 1
        continue
      }

      if first == "!", let image = trimmed.wholeMatch(of: /!\[([^\]]*)\]\(<?([^)\s>]+)>?(?:\s+"[^"]*")?\)/) {
        flush()
        blocks.append(.image(alt: String(image.1), url: String(image.2)))
        index += 1
        continue
      }

      if first == "*" || first == "-" || first == "_", trimmed.wholeMatch(of: /^(\*\s*\*\s*\*[\s*]*|-\s*-\s*-[\s-]*|_\s*_\s*_[\s_]*)$/) != nil {
        flush()
        blocks.append(.rule)
        index += 1
        continue
      }

      if trimmed.contains("|"), index + 1 < lines.count,
        lines[index + 1].trimmingCharacters(in: .whitespaces).wholeMatch(of: /^\|?\s*:?-+:?\s*(\|\s*:?-+:?\s*)*\|?$/)
          != nil
      {
        flush()
        let header = cells(trimmed)
        let alignments = cells(lines[index + 1].trimmingCharacters(in: .whitespaces)).map { cell -> TableAlignment in
          switch (cell.hasPrefix(":"), cell.hasSuffix(":")) {
          case (true, true): .center
          case (false, true): .trailing
          default: .leading
          }
        }
        var rows: [[String]] = []
        index += 2
        while index < lines.count {
          let row = lines[index].trimmingCharacters(in: .whitespaces)
          guard row.contains("|") else { break }
          var cells = cells(row)
          if cells.count > header.count { cells.removeLast(cells.count - header.count) }
          cells += Array(repeating: "", count: header.count - cells.count)
          rows.append(cells)
          index += 1
        }
        blocks.append(.table(header: header, alignments: alignments, rows: rows))
        continue
      }

      if let first, first == "-" || first == "*" || first == "+" || first.isASCII && first.isNumber,
        let item = line.firstMatch(of: /^(\s*)([-*+]|\d{1,9}[.)])\s+(.*)$/)
      {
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

  static func cells(_ row: String) -> [String] {
    var value = Substring(row)
    if value.hasPrefix("|") { value.removeFirst() }
    if value.hasSuffix("|") && !value.hasSuffix("\\|") { value.removeLast() }
    return (split(value, spans: true) ?? split(value, spans: false) ?? []).map {
      $0.replacing(/<br\s*\/?>/.ignoresCase(), with: "\n").trimmingCharacters(in: .whitespaces)
    }
  }

  private static func split(_ value: Substring, spans: Bool) -> [String]? {
    var cells: [String] = []
    var cell = ""
    var code = 0
    var index = value.startIndex
    while index < value.endIndex {
      let character = value[index]
      if character == "\\", value.index(after: index) < value.endIndex, value[value.index(after: index)] == "|" {
        cell.append("|")
        index = value.index(index, offsetBy: 2)
        continue
      }
      if character == "`" && spans {
        var run = 0
        while index < value.endIndex, value[index] == "`" {
          run += 1
          index = value.index(after: index)
        }
        cell += String(repeating: "`", count: run)
        code = code == 0 ? run : (code == run ? 0 : code)
        continue
      }
      if character == "|" && code == 0 {
        cells.append(cell)
        cell = ""
      } else {
        cell.append(character)
      }
      index = value.index(after: index)
    }
    cells.append(cell)
    return code == 0 ? cells : nil
  }

  static func inline(_ text: String) -> AttributedString {
    let key = text as NSString
    if let hit = inlineCache.object(forKey: key) { return hit.value }
    #if DEBUG
      if Thread.isMainThread { MainActor.assumeIsolated { Perf.count("inline") } }
    #endif
    let options = AttributedString.MarkdownParsingOptions(
      allowsExtendedAttributes: false, interpretedSyntax: .inlineOnlyPreservingWhitespace,
      failurePolicy: .returnPartiallyParsedIfPossible)
    let value = (try? AttributedString(markdown: text, options: options)) ?? AttributedString(text)
    inlineCache.setObject(Box(value), forKey: key, cost: text.utf16.count)
    return value
  }

  private final class Box<Value>: @unchecked Sendable {
    let value: Value
    init(_ value: Value) { self.value = value }
  }

  nonisolated(unsafe) private static let blockCache: NSCache<NSString, Box<[MarkdownBlock]>> = {
    let cache = NSCache<NSString, Box<[MarkdownBlock]>>()
    cache.totalCostLimit = 2_000_000
    return cache
  }()
  nonisolated(unsafe) private static let inlineCache: NSCache<NSString, Box<AttributedString>> = {
    let cache = NSCache<NSString, Box<AttributedString>>()
    cache.totalCostLimit = 2_000_000
    return cache
  }()
}
