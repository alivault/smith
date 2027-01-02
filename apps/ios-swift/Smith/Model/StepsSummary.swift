import Foundation

nonisolated enum StepsSummary {
  private struct Deed {
    var verb: String
    var one = ""
    var many: String?
    var thing: String?

    func count(_ count: Int) -> String { "\(count) \(count == 1 ? one : many ?? one + "s")" }
  }

  private static let searches: Set<String> = ["ag", "egrep", "fd", "fgrep", "find", "grep", "mdfind", "rg"]
  private static let searchHelpers: Set<String> = [
    "awk", "cat", "cd", "cut", "echo", "head", "ls", "sed", "sort", "tail", "tr", "true", "uniq", "wc",
  ]

  static func isSearchCommand(_ command: String) -> Bool {
    func replace(_ text: String, _ pattern: String, _ with: String) -> String {
      text.replacingOccurrences(of: pattern, with: with, options: .regularExpression)
    }
    var bare = replace(command, #"\\."#, "_")
    bare = replace(bare, #"'[^']*'|"[^"]*""#, "_")
    bare = replace(bare, #"\d?>\s*(?:&\d|/dev/null)"#, " ")
    guard bare.range(of: #"[>`$]|<<|\bsed\b[^|;&]*\s-i|-exec\b|-delete\b"#, options: .regularExpression) == nil else {
      return false
    }
    var found = false
    for part in bare.split(whereSeparator: { "|;&\n".contains($0) }) {
      let words = part.split(whereSeparator: \.isWhitespace).map(String.init)
      guard let name = words.first else { continue }
      if searches.contains(name) || (name == "git" && words.dropFirst().first == "grep") {
        found = true
      } else if !searchHelpers.contains(name) {
        return false
      }
    }
    return found
  }

  static func withoutLeadingCd(_ command: String) -> String {
    command.replacingOccurrences(
      of:
        #"^\s*(?:set\s+-\S+(?:\s+pipefail)?\s*(?:&&|;|\n)\s*)?cd\s+(?:"[^"]*"|'[^']*'|[^\s;&|]+)\s*(?:&&|;|\n)\s*(?=\S)"#,
      with: "", options: .regularExpression)
  }

  private static func deed(_ call: ToolBlock) -> Deed {
    let args = ToolText.args(call) ?? [:]
    let path = args["path"]?.string ?? args["file_path"]?.string
    let search = Deed(verb: "ran", one: "search", many: "searches")
    switch call.name ?? "" {
    case "read": return Deed(verb: "read", one: "file", thing: path)
    case "edit": return Deed(verb: "edited", one: "file", thing: path)
    case "write": return Deed(verb: "wrote", one: "file", thing: path)
    case "open_file": return Deed(verb: "showed", one: "file", thing: path)
    case "grep", "glob", "find", "ls": return search
    case "bash":
      return args["command"]?.string.map(isSearchCommand) == true ? search : Deed(verb: "ran", one: "command")
    case "codemode": return Deed(verb: "ran", one: "script")
    case "job_start": return Deed(verb: "started", one: "job")
    case "web_search": return Deed(verb: "ran", one: "web search", many: "web searches")
    case "fetch_content": return Deed(verb: "fetched", one: "page")
    case "tabs":
      return Deed(verb: args["changes"]?.array?.isEmpty == false ? "arranged the tabs" : "looked at the tabs")
    case "todo": return Deed(verb: "updated the todo list")
    case "agents":
      return args["action"]?.string == "send" ? Deed(verb: "sent", one: "message") : Deed(verb: "checked on agents")
    default: return Deed(verb: "used \(ToolText.displayName(call.name))")
    }
  }

  static func text(_ calls: [ToolBlock]) -> String {
    var order: [String] = []
    var kinds: [String: (deed: Deed, calls: Int, things: Set<String>)] = [:]
    for call in calls {
      let deed = deed(call)
      let key = "\(deed.verb) \(deed.one)"
      var kind = kinds[key] ?? (deed, 0, [])
      if kinds[key] == nil { order.append(key) }
      if let thing = deed.thing { kind.things.insert(thing) } else { kind.calls += 1 }
      kinds[key] = kind
    }
    var verbs: [String] = []
    var counts: [String: [String]] = [:]
    for kind in order.compactMap({ kinds[$0] }) {
      let verb = kind.deed.verb
      if counts[verb] == nil { verbs.append(verb) }
      counts[verb, default: []] += kind.deed.one.isEmpty ? [] : [kind.deed.count(kind.calls + kind.things.count)]
    }
    let text = verbs.map { verb in
      let parts = counts[verb] ?? []
      return parts.isEmpty ? verb : "\(verb) \(parts.joined(separator: " and "))"
    }.joined(separator: ", ")
    return text.prefix(1).uppercased() + text.dropFirst()
  }
}
