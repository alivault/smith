import UIKit
import UniformTypeIdentifiers

/// Plain Markdown for editors and rendered HTML for Mail, Notes, etc.
enum MarkdownClipboard {
  static func copy(_ markdown: String) {
    let plain = unwrap(markdown)
    put(plain, html: html(MarkdownBlock.parse(plain)))
  }

  static func copyTable(header: [String], rows: [[String]]) {
    let plain = ([header] + rows).map { row in
      row.map { String(MarkdownBlock.inline($0).characters) }.joined(separator: "\t")
    }.joined(separator: "\n")
    put(plain, html: table(header, rows))
  }

  private static func put(_ text: String, html: String) {
    UIPasteboard.general.items = [
      [
        UTType.utf8PlainText.identifier: text,
        UTType.html.identifier: Data(("<meta charset=\"UTF-8\">" + html).utf8),
      ]
    ]
  }

  static func unwrap(_ markdown: String) -> String {
    var lines: [String] = []
    var fence: String?
    var open = false
    for line in markdown.replacingOccurrences(of: "\r\n", with: "\n").components(separatedBy: "\n")
    {
      let text = line.trimmingCharacters(in: .whitespaces)
      if let end = fence {
        if text.hasPrefix(end) { fence = nil }
        lines.append(line)
        continue
      }
      if text.hasPrefix("```") || text.hasPrefix("~~~") { fence = String(text.prefix(3)) }
      let block =
        fence != nil || text.isEmpty
        || text.firstMatch(of: #/^(#{1,6}(\s|$)|[>|<]|[-=*_ ]+$)/#) != nil
      let list = text.firstMatch(of: #/^([-*+]|\d{1,9}[.)])\s/#) != nil
      if open && !block && !list, let previous = lines.last, !previous.hasSuffix("  "),
        !previous.hasSuffix("\\")
      {
        lines[lines.count - 1] += " " + text
      } else {
        lines.append(line)
      }
      open = !block
    }
    return lines.joined(separator: "\n")
  }

  private static func escape(_ value: String) -> String {
    value.replacingOccurrences(of: "&", with: "&amp;").replacingOccurrences(of: "<", with: "&lt;")
      .replacingOccurrences(of: ">", with: "&gt;").replacingOccurrences(of: "\"", with: "&quot;")
  }

  private static func inline(_ source: String) -> String {
    let text = MarkdownBlock.inline(source)
    return text.runs.map { run in
      var value = escape(String(text[run.range].characters))
      if let intent = run.inlinePresentationIntent {
        if intent.contains(.stronglyEmphasized) { value = "<strong>\(value)</strong>" }
        if intent.contains(.emphasized) { value = "<em>\(value)</em>" }
        if intent.contains(.code) { value = "<code>\(value)</code>" }
        if intent.contains(.strikethrough) { value = "<del>\(value)</del>" }
      }
      if let link = run.link, ["http", "https", "mailto"].contains(link.scheme?.lowercased()) {
        value = "<a href=\"\(escape(link.absoluteString))\">\(value)</a>"
      }
      return value
    }.joined()
  }

  private static func table(_ header: [String], _ rows: [[String]]) -> String {
    func row(_ cells: [String], _ tag: String) -> String {
      "<tr>" + cells.map { "<\(tag)>\(inline($0))</\(tag)>" }.joined() + "</tr>"
    }
    return "<table><thead>" + row(header, "th") + "</thead><tbody>"
      + rows.map { row($0, "td") }.joined() + "</tbody></table>"
  }

  static func html(_ blocks: [MarkdownBlock]) -> String {
    var output = ""
    var list: String?
    func closeList() {
      if let tag = list { output += "</\(tag)>" }
      list = nil
    }
    for block in blocks {
      if case .listItem(let ordered, _, _, let text) = block {
        let tag = ordered ? "ol" : "ul"
        if list != tag {
          closeList()
          output += "<\(tag)>"
          list = tag
        }
        output += "<li>\(inline(text))</li>"
        continue
      }
      closeList()
      switch block {
      case .heading(let level, let text): output += "<h\(level)>\(inline(text))</h\(level)>"
      case .paragraph(let text): output += "<p>\(inline(text))</p>"
      case .quote(let text): output += "<blockquote>\(inline(text))</blockquote>"
      case .code(_, let code), .diagram(let code):
        output += "<pre><code>\(escape(code))</code></pre>"
      case .table(let header, _, let rows): output += table(header, rows)
      case .rule: output += "<hr>"
      case .image(let alt, _): output += escape(alt)
      case .listItem: break
      }
    }
    closeList()
    return output
  }
}
