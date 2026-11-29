import Foundation

/// A small tokenizer for code blocks: keywords, strings, comments, numbers,
/// types, function calls, and the special parts of JSON, YAML, HTML, CSS,
/// diffs, and Markdown. It does not parse; it reads left to right with a few
/// rules for each language, which is enough to color a code block the way
/// Xcode does.
nonisolated enum SyntaxHighlighter {
  enum Kind: String, Sendable, Equatable {
    case plain, keyword, string, comment, number, type, function, attribute, tag, variable
    /// Diff lines.
    case inserted, deleted, hunk
    /// Markdown.
    case heading, emphasis
  }

  struct Token: Sendable, Equatable {
    var text: String
    var kind: Kind
  }

  enum Language: String, Sendable {
    case javascript, swift, python, shell, json, yaml, html, css, go, rust, diff, markdown
  }

  static func language(_ name: String) -> Language? {
    switch name.lowercased().trimmingCharacters(in: .whitespaces) {
    case "ts", "typescript", "tsx", "js", "javascript", "jsx", "mjs", "cjs", "mts", "cts": .javascript
    case "swift": .swift
    case "py", "python", "python3": .python
    case "sh", "bash", "zsh", "shell", "console", "shellscript", "fish": .shell
    case "json", "jsonc", "json5": .json
    case "yaml", "yml": .yaml
    case "html", "xml", "svg", "xhtml", "plist", "vue": .html
    case "css", "scss", "less": .css
    case "go", "golang": .go
    case "rs", "rust": .rust
    case "diff", "patch": .diff
    case "md", "markdown": .markdown
    default: nil
    }
  }

  /// The tokens of `code`; one plain token for an unknown language.
  static func tokens(_ code: String, language name: String) -> [Token] {
    guard let language = language(name) else { return code.isEmpty ? [] : [Token(text: code, kind: .plain)] }
    var scanner = Scanner(Array(code))
    switch language {
    case .diff: scanner.diff()
    case .markdown: scanner.markdown()
    case .json: scanner.code(Spec.json)
    case .yaml: scanner.yaml()
    case .html: scanner.html()
    case .css: scanner.css()
    default: scanner.code(Spec.of(language))
    }
    return scanner.tokens
  }

  // MARK: - Languages

  struct Spec {
    var keywords: Set<String> = []
    var literals: Set<String> = []
    var lineComments: [String] = []
    var blockComment: (String, String)?
    var quotes: Set<Character> = ["\"", "'"]
    /// Quotes whose strings can span lines (template strings, raw strings).
    var multilineQuotes: Set<Character> = []
    var tripleQuotes = false
    /// Characters that can start an identifier besides letters and "_".
    var identifierStarts: Set<Character> = []
    /// Capitalized names are types.
    var capitalTypes = true
    var types: Set<String> = []
    /// `$name` and `${...}` are variables (shell).
    var dollarVariables = false
    /// JSON: a string before ":" is a key.
    var keyStrings = false

    static let json = Spec(
      literals: ["true", "false", "null"], lineComments: ["//"], blockComment: ("/*", "*/"), quotes: ["\""],
      capitalTypes: false, keyStrings: true)

    static func of(_ language: Language) -> Spec {
      switch language {
      case .javascript:
        Spec(
          keywords: [
            "abstract", "as", "async", "await", "break", "case", "catch", "class", "const", "continue", "debugger",
            "declare", "default", "delete", "do", "else", "enum", "export", "extends", "finally", "for", "from",
            "function", "get", "if", "implements", "import", "in", "instanceof", "interface", "keyof", "let", "new",
            "of", "private", "protected", "public", "readonly", "return", "satisfies", "set", "static", "super",
            "switch", "this", "throw", "try", "type", "typeof", "var", "void", "while", "with", "yield",
          ],
          literals: ["true", "false", "null", "undefined", "NaN", "Infinity"],
          lineComments: ["//"], blockComment: ("/*", "*/"), quotes: ["\"", "'", "`"], multilineQuotes: ["`"],
          identifierStarts: ["$", "@"],
          types: ["string", "number", "boolean", "any", "unknown", "never", "object", "bigint", "symbol"])
      case .swift:
        Spec(
          keywords: [
            "actor", "associatedtype", "async", "await", "break", "case", "catch", "class", "continue", "convenience",
            "default", "defer", "deinit", "didSet", "do", "dynamic", "else", "enum", "extension", "fallthrough",
            "fileprivate", "final", "for", "func", "get", "guard", "if", "import", "in", "indirect", "init", "inout",
            "internal", "is", "isolated", "lazy", "let", "mutating", "nonisolated", "nonmutating", "open", "operator",
            "override", "private", "protocol", "public", "repeat", "required", "rethrows", "return", "self", "Self",
            "set", "some", "any", "static", "struct", "subscript", "super", "switch", "throw", "throws", "try",
            "typealias", "var", "weak", "where", "while", "willSet", "unowned", "consume", "borrowing", "consuming",
            "sending", "as",
          ],
          literals: ["true", "false", "nil"], lineComments: ["//"], blockComment: ("/*", "*/"), quotes: ["\""],
          tripleQuotes: true, identifierStarts: ["@", "#"])
      case .python:
        Spec(
          keywords: [
            "and", "as", "assert", "async", "await", "break", "class", "continue", "def", "del", "elif", "else",
            "except", "finally", "for", "from", "global", "if", "import", "in", "is", "lambda", "match", "case",
            "nonlocal", "not", "or", "pass", "raise", "return", "try", "while", "with", "yield", "self",
          ],
          literals: ["True", "False", "None"], lineComments: ["#"], tripleQuotes: true, identifierStarts: ["@"],
          types: ["int", "str", "float", "bool", "list", "dict", "set", "tuple", "bytes", "object"])
      case .shell:
        Spec(
          keywords: [
            "if", "then", "else", "elif", "fi", "for", "while", "until", "do", "done", "case", "esac", "in",
            "function", "return", "export", "local", "readonly", "declare", "set", "unset", "source", "alias",
            "exit", "shift", "trap", "eval", "exec", "echo", "cd", "test",
          ],
          literals: ["true", "false"], lineComments: ["#"], capitalTypes: false, dollarVariables: true)
      case .go:
        Spec(
          keywords: [
            "break", "case", "chan", "const", "continue", "default", "defer", "else", "fallthrough", "for", "func",
            "go", "goto", "if", "import", "interface", "map", "package", "range", "return", "select", "struct",
            "switch", "type", "var",
          ],
          literals: ["true", "false", "nil", "iota"], lineComments: ["//"], blockComment: ("/*", "*/"),
          quotes: ["\"", "'", "`"], multilineQuotes: ["`"],
          types: [
            "string", "int", "int8", "int16", "int32", "int64", "uint", "uint8", "uint16", "uint32", "uint64",
            "float32", "float64", "bool", "byte", "rune", "error", "any",
          ])
      case .rust:
        Spec(
          keywords: [
            "as", "async", "await", "break", "const", "continue", "crate", "dyn", "else", "enum", "extern", "fn",
            "for", "if", "impl", "in", "let", "loop", "match", "mod", "move", "mut", "pub", "ref", "return", "self",
            "Self", "static", "struct", "super", "trait", "type", "unsafe", "use", "where", "while",
          ],
          literals: ["true", "false", "None", "Some", "Ok", "Err"], lineComments: ["//"],
          blockComment: ("/*", "*/"), quotes: ["\""], identifierStarts: ["#"],
          types: [
            "i8", "i16", "i32", "i64", "i128", "isize", "u8", "u16", "u32", "u64", "u128", "usize", "f32", "f64",
            "bool", "char", "str", "String",
          ])
      default:
        Spec()
      }
    }
  }

  // MARK: - Scanner

  struct Scanner {
    let chars: [Character]
    var index = 0
    var tokens: [Token] = []

    init(_ chars: [Character]) { self.chars = chars }

    var atEnd: Bool { index >= chars.count }

    func peek(_ offset: Int = 0) -> Character? {
      let position = index + offset
      return position < chars.count ? chars[position] : nil
    }

    func starts(with text: String, at position: Int? = nil) -> Bool {
      var position = position ?? index
      for character in text {
        guard position < chars.count, chars[position] == character else { return false }
        position += 1
      }
      return true
    }

    /// Add `chars[start..<end]` as one token; plain text joins the plain token before it.
    mutating func emit(_ start: Int, _ end: Int, _ kind: Kind) {
      guard end > start else { return }
      let text = String(chars[start..<end])
      if let last = tokens.last, last.kind == kind, kind == .plain {
        tokens[tokens.count - 1].text += text
      } else {
        tokens.append(Token(text: text, kind: kind))
      }
    }

    mutating func toEndOfLine() -> Int {
      while !atEnd && chars[index] != "\n" { index += 1 }
      return index
    }

    static func isIdentifier(_ character: Character) -> Bool {
      character.isLetter || character.isNumber || character == "_"
    }

    // MARK: Code

    mutating func code(_ spec: Spec) {
      var plainStart = index
      func flush(_ scanner: inout Scanner, _ end: Int) {
        scanner.emit(plainStart, end, .plain)
      }
      while !atEnd {
        let start = index
        let character = chars[index]
        // Comments.
        if let comment = spec.lineComments.first(where: { starts(with: $0) }),
          comment != "#" || start == 0 || !Self.isIdentifier(chars[start - 1])
        {
          flush(&self, start)
          emit(start, toEndOfLine(), .comment)
          plainStart = index
          continue
        }
        if let (open, close) = spec.blockComment, starts(with: open) {
          flush(&self, start)
          index += open.count
          while !atEnd && !starts(with: close) { index += 1 }
          index = min(chars.count, index + close.count)
          emit(start, index, .comment)
          plainStart = index
          continue
        }
        // Strings.
        if spec.quotes.contains(character) {
          flush(&self, start)
          string(quote: character, spec: spec)
          let kind: Kind = spec.keyStrings && nextNonSpace() == ":" ? .attribute : .string
          emit(start, index, kind)
          plainStart = index
          continue
        }
        // Shell variables.
        if spec.dollarVariables && character == "$" {
          flush(&self, start)
          index += 1
          if peek() == "{" {
            while !atEnd && chars[index] != "}" && chars[index] != "\n" { index += 1 }
            if !atEnd && chars[index] == "}" { index += 1 }
          } else if peek() == "(" {
            index += 1
          } else {
            while !atEnd && (Self.isIdentifier(chars[index]) || "@#?*!$-".contains(chars[index])) {
              index += 1
              if index - start == 2 && !Self.isIdentifier(chars[index - 1]) { break }
            }
          }
          emit(start, index, .variable)
          plainStart = index
          continue
        }
        // Numbers.
        if character.isNumber && (start == 0 || !Self.isIdentifier(chars[start - 1])) {
          flush(&self, start)
          index += 1
          while !atEnd && (Self.isIdentifier(chars[index]) || (chars[index] == "." && (peek(1)?.isNumber ?? false))) {
            index += 1
          }
          emit(start, index, .number)
          plainStart = index
          continue
        }
        // Identifiers.
        if character.isLetter || character == "_" || spec.identifierStarts.contains(character) {
          if start > 0 && (Self.isIdentifier(chars[start - 1])) {
            index += 1
            continue
          }
          index += 1
          while !atEnd && (Self.isIdentifier(chars[index]) || (spec.dollarVariables && chars[index] == "-")) {
            index += 1
          }
          let word = String(chars[start..<index])
          let kind = classify(word, spec: spec, start: start)
          if kind == .plain { continue }
          flush(&self, start)
          emit(start, index, kind)
          plainStart = index
          continue
        }
        index += 1
      }
      flush(&self, index)
    }

    private func nextNonSpace() -> Character? {
      var position = index
      while position < chars.count, chars[position] == " " || chars[position] == "\t" { position += 1 }
      return position < chars.count ? chars[position] : nil
    }

    private func previousNonSpace(before position: Int) -> Character? {
      var position = position - 1
      while position >= 0, chars[position] == " " || chars[position] == "\t" { position -= 1 }
      return position >= 0 ? chars[position] : nil
    }

    private func classify(_ word: String, spec: Spec, start: Int) -> Kind {
      if let first = word.first, first == "@" || first == "#" {
        return word.count > 1 ? .attribute : .plain
      }
      if spec.keywords.contains(word) || spec.literals.contains(word) {
        // `obj.default` is a property, not a keyword.
        if start > 0 && chars[start - 1] == "." && !spec.literals.contains(word) { return .plain }
        return .keyword
      }
      if spec.types.contains(word) { return .type }
      if nextNonSpace() == "(" && !spec.dollarVariables { return .function }
      if spec.capitalTypes, let first = word.first, first.isUppercase { return .type }
      return .plain
    }

    /// Read a string that starts at `index` with `quote`.
    private mutating func string(quote: Character, spec: Spec) {
      if spec.tripleQuotes && starts(with: String(repeating: quote, count: 3)) {
        let fence = String(repeating: quote, count: 3)
        index += 3
        while !atEnd && !starts(with: fence) {
          if chars[index] == "\\" { index += 1 }
          index += 1
        }
        index = min(chars.count, index + 3)
        return
      }
      index += 1
      let multiline = spec.multilineQuotes.contains(quote)
      while !atEnd {
        let character = chars[index]
        if character == "\\" {
          index += 2
          continue
        }
        if character == "\n" && !multiline { return }
        index += 1
        if character == quote { return }
      }
      index = min(index, chars.count)
    }

    // MARK: Diff

    mutating func diff() {
      while !atEnd {
        let start = index
        let end = toEndOfLine()
        let line = chars[start..<end]
        let kind: Kind =
          line.starts(with: "+++") || line.starts(with: "---") || line.starts(with: "diff ")
            || line.starts(with: "index ")
          ? .heading
          : line.first == "+" ? .inserted : line.first == "-" ? .deleted : line.starts(with: "@@") ? .hunk : .plain
        emit(start, end, kind)
        if !atEnd {
          emit(index, index + 1, .plain)
          index += 1
        }
      }
    }

    // MARK: Markdown

    mutating func markdown() {
      var plainStart = index
      var inFence = false
      while !atEnd {
        let lineStart = index
        let atLineStart = lineStart == 0 || chars[lineStart - 1] == "\n"
        if atLineStart && (starts(with: "```") || starts(with: "~~~")) {
          emit(plainStart, lineStart, .plain)
          inFence.toggle()
          emit(lineStart, toEndOfLine(), .comment)
          plainStart = index
          continue
        }
        if inFence {
          let end = toEndOfLine()
          emit(plainStart, lineStart, .plain)
          emit(lineStart, end, .string)
          plainStart = index
          if !atEnd { index += 1 }
          continue
        }
        let character = chars[index]
        if atLineStart && character == "#" {
          emit(plainStart, lineStart, .plain)
          emit(lineStart, toEndOfLine(), .heading)
          plainStart = index
          continue
        }
        if atLineStart && (character == "-" || character == "*" || character == ">") && peek(1) == " " {
          emit(plainStart, lineStart, .plain)
          emit(lineStart, lineStart + 1, .keyword)
          index += 1
          plainStart = index
          continue
        }
        if character == "`" {
          emit(plainStart, index, .plain)
          let start = index
          index += 1
          while !atEnd && chars[index] != "`" && chars[index] != "\n" { index += 1 }
          if !atEnd && chars[index] == "`" { index += 1 }
          emit(start, index, .string)
          plainStart = index
          continue
        }
        if character == "*" || character == "_", peek(1) == character {
          let start = index
          let marker = String(repeating: character, count: 2)
          index += 2
          while !atEnd && !starts(with: marker) && chars[index] != "\n" { index += 1 }
          if starts(with: marker) {
            index += 2
            emit(plainStart, start, .plain)
            emit(start, index, .emphasis)
            plainStart = index
          }
          continue
        }
        if character == "[" {
          let start = index
          var position = index + 1
          while position < chars.count && chars[position] != "]" && chars[position] != "\n" { position += 1 }
          if position + 1 < chars.count && chars[position] == "]" && chars[position + 1] == "(" {
            var end = position + 2
            while end < chars.count && chars[end] != ")" && chars[end] != "\n" { end += 1 }
            if end < chars.count && chars[end] == ")" {
              emit(plainStart, start, .plain)
              emit(start, position + 1, .function)
              emit(position + 1, end + 1, .attribute)
              index = end + 1
              plainStart = index
              continue
            }
          }
        }
        index += 1
      }
      emit(plainStart, index, .plain)
    }

    // MARK: YAML

    mutating func yaml() {
      let spec = Spec(
        literals: ["true", "false", "null", "yes", "no", "on", "off", "~"], lineComments: ["#"], capitalTypes: false)
      while !atEnd {
        // A key at the start of a line: `key:` or `- key:`.
        let lineStart = index
        var position = index
        while position < chars.count && (chars[position] == " " || chars[position] == "\t") { position += 1 }
        if position < chars.count && chars[position] == "-" && position + 1 < chars.count
          && chars[position + 1] == " "
        {
          position += 2
        }
        let keyStart = position
        while position < chars.count && chars[position] != ":" && chars[position] != "\n" && chars[position] != "#" {
          position += 1
        }
        let isKey =
          position < chars.count && chars[position] == ":" && position > keyStart
          && (position + 1 == chars.count || chars[position + 1] == " " || chars[position + 1] == "\n")
          && !chars[keyStart..<position].contains(" ")
        if isKey {
          emit(lineStart, keyStart, .plain)
          emit(keyStart, position, .attribute)
          index = position
        }
        // The rest of the line as code.
        let restStart = index
        let end = toEndOfLine()
        var line = Scanner(Array(chars[restStart..<end]))
        line.code(spec)
        for token in line.tokens {
          if let last = tokens.last, last.kind == .plain, token.kind == .plain {
            tokens[tokens.count - 1].text += token.text
          } else {
            tokens.append(token)
          }
        }
        if !atEnd {
          emit(index, index + 1, .plain)
          index += 1
        }
      }
    }

    // MARK: HTML

    mutating func html() {
      var plainStart = index
      while !atEnd {
        if starts(with: "<!--") {
          emit(plainStart, index, .plain)
          let start = index
          while !atEnd && !starts(with: "-->") { index += 1 }
          index = min(chars.count, index + 3)
          emit(start, index, .comment)
          plainStart = index
          continue
        }
        if chars[index] == "<", let next = peek(1), next.isLetter || next == "/" || next == "!" || next == "?" {
          emit(plainStart, index, .plain)
          // The tag name.
          let start = index
          index += 1
          if !atEnd && "/!?".contains(chars[index]) { index += 1 }
          while !atEnd && (Self.isIdentifier(chars[index]) || "-:".contains(chars[index])) { index += 1 }
          emit(start, index, .tag)
          // Attributes up to ">".
          var attrStart = index
          while !atEnd && chars[index] != ">" {
            let character = chars[index]
            if character == "\"" || character == "'" {
              emit(attrStart, index, .plain)
              let stringStart = index
              index += 1
              while !atEnd && chars[index] != character { index += 1 }
              if !atEnd { index += 1 }
              emit(stringStart, index, .string)
              attrStart = index
            } else if character.isLetter {
              emit(attrStart, index, .plain)
              let nameStart = index
              while !atEnd && (Self.isIdentifier(chars[index]) || "-:@.".contains(chars[index])) { index += 1 }
              emit(nameStart, index, .attribute)
              attrStart = index
            } else {
              index += 1
            }
          }
          emit(attrStart, index, .plain)
          if !atEnd {
            let close = index
            index += 1
            emit(close, index, .tag)
          }
          plainStart = index
          continue
        }
        if chars[index] == "&" {
          var position = index + 1
          while position < chars.count && (chars[position].isLetter || chars[position].isNumber || chars[position] == "#") {
            position += 1
          }
          if position < chars.count && chars[position] == ";" && position > index + 1 {
            emit(plainStart, index, .plain)
            emit(index, position + 1, .number)
            index = position + 1
            plainStart = index
            continue
          }
        }
        index += 1
      }
      emit(plainStart, index, .plain)
    }

    // MARK: CSS

    mutating func css() {
      var plainStart = index
      var depth = 0
      while !atEnd {
        let start = index
        let character = chars[index]
        if starts(with: "/*") {
          emit(plainStart, start, .plain)
          while !atEnd && !starts(with: "*/") { index += 1 }
          index = min(chars.count, index + 2)
          emit(start, index, .comment)
          plainStart = index
          continue
        }
        if character == "\"" || character == "'" {
          emit(plainStart, start, .plain)
          index += 1
          while !atEnd && chars[index] != character && chars[index] != "\n" { index += 1 }
          if !atEnd && chars[index] == character { index += 1 }
          emit(start, index, .string)
          plainStart = index
          continue
        }
        if character == "{" { depth += 1 }
        if character == "}" { depth = max(0, depth - 1) }
        if character == "@" {
          emit(plainStart, start, .plain)
          index += 1
          while !atEnd && (Self.isIdentifier(chars[index]) || chars[index] == "-") { index += 1 }
          emit(start, index, .keyword)
          plainStart = index
          continue
        }
        if character == "#" && depth > 0 {
          emit(plainStart, start, .plain)
          index += 1
          while !atEnd && chars[index].isHexDigit { index += 1 }
          emit(start, index, .number)
          plainStart = index
          continue
        }
        if (character.isNumber || (character == "." && (peek(1)?.isNumber ?? false)))
          && (start == 0 || !(Self.isIdentifier(chars[start - 1]) || chars[start - 1] == "-")) && depth > 0
        {
          emit(plainStart, start, .plain)
          index += 1
          while !atEnd && (chars[index].isNumber || chars[index] == "." || chars[index].isLetter || chars[index] == "%")
          {
            index += 1
          }
          emit(start, index, .number)
          plainStart = index
          continue
        }
        if character.isLetter || character == "-" || character == "." || character == ":" {
          let selectorMark = depth == 0 && (character == "." || character == ":")
          if start > 0 && (Self.isIdentifier(chars[start - 1]) || chars[start - 1] == "-") && !selectorMark {
            index += 1
            continue
          }
          index += 1
          while !atEnd && (Self.isIdentifier(chars[index]) || chars[index] == "-") { index += 1 }
          let kind: Kind
          if depth > 0 {
            // A property before ":", else a value.
            kind = nextNonSpace() == ":" && character != ":" ? .attribute : .plain
          } else {
            // Selectors: tags, .classes, :pseudo.
            kind = character == "." || character == ":" ? .type : .tag
          }
          if kind == .plain { continue }
          emit(plainStart, start, .plain)
          emit(start, index, kind)
          plainStart = index
          continue
        }
        index += 1
      }
      emit(plainStart, index, .plain)
    }
  }
}
