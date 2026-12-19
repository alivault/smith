import Foundation

nonisolated struct ComposerSkill: Decodable, Equatable, Sendable {
  let name: String
  let description: String?
}

nonisolated struct SlashAction: Identifiable, Equatable {
  let id = UUID()
  let name: String
  let args: String
}

nonisolated struct ComposerCommand: Equatable {
  let name: String
  let detail: String
  var skill: String? { name.hasPrefix("skill:") ? String(name.dropFirst(6)) : nil }

  static func commands(skills: [ComposerSkill], hideThinking: Bool, hideTools: Bool) -> [Self] {
    [
      Self(name: "login", detail: "Configure provider authentication"),
      Self(name: "logout", detail: "Remove provider authentication"),
      Self(name: "compact", detail: "Summarize the conversation"),
      Self(name: "clone", detail: "Copy this branch into a new agent"),
      Self(name: "archive", detail: "Archive this agent"),
      Self(name: "fork", detail: "Start a new agent from an earlier message"),
      Self(name: "tree", detail: "Go to an earlier point in the conversation tree"),
      Self(name: "rename", detail: "Rename this agent"),
      Self(name: hideThinking ? "show-thinking" : "hide-thinking",
           detail: hideThinking ? "Show assistant thinking blocks" : "Hide assistant thinking blocks"),
      Self(name: hideTools ? "show-tools" : "hide-tools",
           detail: hideTools ? "Show assistant tool calls" : "Hide assistant tool calls"),
    ] + skills.map { Self(name: "skill:\($0.name)", detail: $0.description ?? "Use this skill") }
  }

  static func parse(_ text: String) -> (name: String, args: String)? {
    let trimmed = text.drop(while: \.isWhitespace)
    guard trimmed.first == "/" else { return nil }
    let name = trimmed.dropFirst().prefix { !$0.isWhitespace }
    return (String(name), String(trimmed[name.endIndex...].drop(while: \.isWhitespace)))
  }

  /// Rank exact, prefix, substring and subsequence matches, ignoring punctuation as on the web.
  static func matching(_ commands: [Self], query: String) -> [Self] {
    func normalize(_ text: String) -> String { text.filter { $0.isASCII && ($0.isLetter || $0.isNumber) } }
    let raw = query.lowercased()
    let key = normalize(raw)
    func rank(_ candidate: String) -> Int? {
      let value = candidate.lowercased()
      if raw == value || raw.isEmpty { return 0 }
      if value.hasPrefix(raw) { return 1 }
      let normalized = normalize(value)
      if !key.isEmpty && normalized.hasPrefix(key) { return 2 }
      if value.contains(raw) { return 3 }
      guard !key.isEmpty else { return nil }
      if normalized.contains(key) { return 4 }
      var rest = key[...]
      for char in normalized where rest.first == char { rest.removeFirst() }
      return rest.isEmpty ? 5 : nil
    }
    return commands.compactMap { command -> (Int, Self)? in
      var candidates = [command.name, command.detail]
      if let skill = command.skill { candidates += [skill, "skills \(skill)"] }
      guard let best = candidates.compactMap(rank).min() else { return nil }
      return (best * 2 + (command.skill == nil ? 0 : 1), command)
    }.sorted { ($0.0, $0.1.name) < ($1.0, $1.1.name) }.map(\.1)
  }
}

nonisolated struct ComposerMatch: Decodable, Sendable, Equatable {
  let value: String
  let label: String
  var description: String?
  let isDirectory: Bool
}

/// UIKit selection and replacement offsets are UTF-16, including in a draft with emoji.
nonisolated struct ComposerQuery: Equatable, Sendable {
  enum Kind: Sendable { case reference, path, slash }
  let kind: Kind
  let prefix: String
  let quoted: Bool
  let range: NSRange

  static func current(_ text: String, selection: NSRange, hasSkill: Bool) -> Self? {
    guard selection.length == 0, let caret = Range(selection, in: text)?.lowerBound else { return nil }
    let before = text[..<caret]
    let after = text[caret...]
    func delimiter(_ c: Character) -> Bool { c.isWhitespace || "\"'=".contains(c) }
    let start = before.lastIndex(where: delimiter).map { text.index(after: $0) } ?? text.startIndex
    let token = before[start...]
    let end = after.firstIndex(where: delimiter) ?? text.endIndex
    let quotes = before.indices.filter { before[$0] == "\"" }
    if !quotes.count.isMultiple(of: 2), let quote = quotes.last {
      let reference = before[..<quote].last == "@"
      let opening = reference ? text.index(before: quote) : quote
      if before[..<opening].last.map(delimiter) ?? true {
        let prefix = String(before[quote...].dropFirst())
        let closing = after.firstIndex(of: "\"").map { text.index(after: $0) } ?? caret
        if reference || (!prefix.isEmpty && token.first != "@") {
          return Self(kind: reference ? .reference : .path, prefix: prefix, quoted: true,
                      range: NSRange(opening..<closing, in: text))
        }
      }
    }
    if token.first == "@" {
      return Self(kind: .reference, prefix: String(token.dropFirst()), quoted: false, range: NSRange(start..<end, in: text))
    }
    if !hasSkill, let command = ComposerCommand.parse(text), text.drop(while: \.isWhitespace).count == command.name.count + 1 {
      return Self(kind: .slash, prefix: command.name, quoted: false, range: NSRange(start..<end, in: text))
    }
    let line = before.suffix(from: before.lastIndex(of: "\n") ?? before.startIndex).drop(while: \.isWhitespace)
    guard !(line.first == "/" && !line.contains(" ")),
      token.contains("/") || token.first == "." || token.first == "~" else { return nil }
    return Self(kind: .path, prefix: String(token), quoted: false, range: NSRange(start..<end, in: text))
  }

  func replacement(_ match: ComposerMatch?, in text: String) -> (String, NSRange)? {
    guard let span = Range(range, in: text) else { return nil }
    var value = match?.value ?? ""
    if kind == .path {
      value = value.replacingOccurrences(of: "\\", with: "/")
      if (quoted || value.contains(" ")) && !value.hasPrefix("\"") { value = "\"\(value)\"" }
    } else if match?.isDirectory == false { value += " " }
    let insideQuote = match?.isDirectory == true && value.last == "\""
    let offset = range.location + value.utf16.count - (insideQuote ? 1 : 0)
    return (text.replacingCharacters(in: span, with: value), NSRange(location: offset, length: 0))
  }
}
