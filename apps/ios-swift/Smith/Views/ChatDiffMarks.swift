import SwiftUI

/// Pair consecutive removed and added lines in a hunk. Keep long generated
/// lines and unpaired additions/deletions in the normal whole-line color.
struct ChatDiffMarks {
  let lines: [Substring]
  private var marks: [Int: AttributedString] = [:]

  init(_ patch: String) {
    lines = patch.split(separator: "\n", omittingEmptySubsequences: false)
    var index = 0
    while index < lines.count {
      let start = index
      while index < lines.count, lines[index].hasPrefix("-"), !lines[index].hasPrefix("---") {
        index += 1
      }
      let added = index
      while index < lines.count, lines[index].hasPrefix("+"), !lines[index].hasPrefix("+++") {
        index += 1
      }
      if start == index {
        index += 1
        continue
      }
      for offset in 0..<min(added - start, index - added) {
        let oldIndex = start + offset
        let newIndex = added + offset
        guard lines[oldIndex].utf8.count < 2048, lines[newIndex].utf8.count < 2048 else { continue }
        let old = Self.tokens(lines[oldIndex])
        let new = Self.tokens(lines[newIndex])
        guard old.count + new.count < 512 else { continue }
        let diff = new.difference(from: old)
        var removed = Set<Int>()
        var inserted = Set<Int>()
        for change in diff {
          switch change {
          case .remove(let i, _, _): removed.insert(i)
          case .insert(let i, _, _): inserted.insert(i)
          }
        }
        guard removed.count < old.count, inserted.count < new.count else { continue }
        marks[oldIndex] = Self.highlight("-", old, removed, .red)
        marks[newIndex] = Self.highlight("+", new, inserted, .green)
      }
    }
  }

  private static func tokens(_ line: Substring) -> [Substring] {
    line.dropFirst().matches(of: #/\w+|\s+|./#).map(\.output)
  }

  private static func highlight(
    _ prefix: String, _ words: [Substring], _ marks: Set<Int>, _ color: Color
  ) -> AttributedString {
    var result = AttributedString(prefix)
    for (i, word) in words.enumerated() {
      var token = AttributedString(String(word))
      if marks.contains(i) { token.backgroundColor = color.opacity(0.32) }
      result += token
    }
    return result
  }

  subscript(index: Int) -> AttributedString {
    marks[index] ?? AttributedString(lines[index].isEmpty ? " " : String(lines[index]))
  }
}
