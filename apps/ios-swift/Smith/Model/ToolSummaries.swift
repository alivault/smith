import Foundation

/// The one-line summaries of tool calls, ported from the web's renderers
/// (the `summary` of each `registerToolRenderer` call), so the same call
/// has the same text on both. Each function keeps the web's checks: a
/// value counts only with the type that the web tests (`typeof … ===
/// "string"`), empty parts drop out (`filter(Boolean)`), and a number reads
/// as JavaScript writes it. nil means the web's `undefined`: the row then
/// shows the default summary.
nonisolated enum ToolSummaries {
  typealias Summary = @Sendable (ToolBlock) -> String?

  /// The summaries by tool name.
  static let table: [String: Summary] = {
    var table: [String: Summary] = [:]

    // agent/dev-tools.tsx: git
    table["git_status"] = { block in
      let details = details(block)
      guard let files = details["files"]?.array else { return nil }
      let ahead = int(details["ahead"])
      let behind = int(details["behind"])
      return "\(details["branch"]?.string ?? "detached") · \(files.isEmpty ? "clean" : "\(files.count) changed")"
        + (ahead != 0 ? " · ↑\(ahead)" : "") + (behind != 0 ? " · ↓\(behind)" : "")
    }
    table["git_diff"] = { block in
      let args = args(block)
      let scope = truthy(args["staged"]) ? "staged" : args["ref"]?.string.map { "against \($0)" } ?? "unstaged"
      let paths = args["paths"]?.array.map { $0.map(jsText).joined(separator: ", ") } ?? ""
      return join([scope, paths], " · ")
    }
    table["git_commit"] = { argText($0, "message").components(separatedBy: "\n")[0] }
    table["git_log"] = { or(argText($0, "ref", "path"), "recent commits") }
    table["git_branch"] = { or(argText($0, "create", "switch"), "list branches") }

    // agent/dev-tools.tsx: GitHub
    table["gh_checks"] = { block in
      let details = details(block)
      guard details["total"] != nil else { return argText(block, "pr") }
      return
        "\(jsText(details["passed"])) passed · \(jsText(details["failed"])) failed · \(jsText(details["pending"])) pending"
    }
    table["gh_pr"] = { argText($0, "action", "pr", "title") }
    table["gh_issue"] = { argText($0, "action", "number", "title") }
    table["gh_run_log"] = { or(argText($0, "run_id", "pr"), "newest run") }

    // agent/dev-tools.tsx: tests
    table["run_tests"] = { block in
      let report = details(block)
      guard report["passed"] != nil else { return or(argText(block, "filter", "command"), "all tests") }
      let failed = report["failed"]?.number ?? 0
      let ok = failed == 0 && report["exitCode"]?.number == 0
      let skipped = report["skipped"]?.number ?? 0
      let seconds = String(format: "%.1f", (report["durationMs"]?.number ?? 0) / 1000)
      return "\(ok ? "PASS" : "FAIL") · \(jsText(report["passed"])) passed · \(jsText(report["failed"])) failed"
        + (skipped != 0 ? " · \(jsText(report["skipped"])) skipped" : "") + " · \(seconds)s"
    }

    // agent/dev-tools.tsx: language servers
    table["lsp"] = { block in
      let args = args(block)
      let action = args["action"]?.string ?? ""
      if action == "diagnostics" {
        let paths = args["paths"]?.array.map { $0.map(jsText).joined(separator: ", ") } ?? "changed files"
        return block.running ? "diagnostics \(paths)" : "diagnostics \(paths) · \(firstLine(block.output))"
      }
      if action == "symbols" { return "symbols \(argText(block, "query", "path"))" }
      return join([action, lspWhere(args), lspSymbol(args)], " ")
    }
    for name in ["lsp_definition", "lsp_references", "lsp_hover", "lsp_rename"] {
      table[name] = { block in
        let args = args(block)
        return join([lspWhere(args), lspSymbol(args)], " ")
      }
    }
    table["lsp_diagnostics"] = { block in
      let paths = args(block)["paths"]?.array.map { $0.map(jsText).joined(separator: ", ") } ?? "changed files"
      return block.running ? paths : "\(paths) · \(firstLine(block.output))"
    }
    table["lsp_symbols"] = { argText($0, "query", "path") }

    // agent/jobs.tsx
    table["job_start"] = { block in
      join([details(block)["id"]?.string ?? "", args(block)["command"]?.string ?? ""], " · ")
    }
    for name in ["job_status", "job_output", "job_stop"] {
      table[name] = { args($0)["id"]?.string ?? "all jobs" }
    }

    // agent/subagents.tsx
    table["agents"] = { block in
      let args = args(block)
      let action = args["action"]?.string ?? ""
      if action == "send" {
        return join([action, args["id"]?.string ?? "", args["message"]?.string ?? ""], " · ")
      }
      if action == "unsend" {
        let removed = details(block)["removed"]?.string
        return join([action, args["id"]?.string ?? "", removed ?? args["item"]?.string ?? ""], " · ")
      }
      let ids =
        args["ids"]?.array.map { $0.map(jsText).joined(separator: ", ") } ?? args["id"]?.string ?? args["scope"]?.string
        ?? ""
      return join([action, ids, args["any"]?.bool == true ? "any" : ""], " · ")
    }

    // agent/timers.tsx
    table["schedule"] = { block in
      let args = args(block)
      if let action = timerAction(args) { return action }
      if args["action"]?.string == "watch" || truthy(args["check"]) { return watchSummary(args) }
      var when = ""
      for key in ["in", "at", "every", "cron"] {
        if let value = args[key]?.string {
          when = "\(key) \(value)"
          break
        }
      }
      let label = args["label"]?.string ?? args["message"]?.string ?? ""
      return join([when, label], " · ")
    }
    table["watch"] = { block in
      let args = args(block)
      return timerAction(args) ?? watchSummary(args)
    }

    // agent/scratch.tsx
    table["scratch_put"] = { block in
      join([details(block)["id"].map(jsText) ?? "", args(block)["name"]?.string ?? ""], " · ")
    }
    table["scratch_get"] = { block in
      let args = args(block)
      return join([args["id"]?.string ?? "", args["grep"]?.string.map { "grep \($0)" } ?? ""], " · ")
    }

    // agent/browser.tsx
    for name in ["preview_screenshot", "browser_screenshot"] {
      table[name] = { details($0)["title"]?.string ?? "" }
    }
    table["preview_url"] = { block in
      let args = args(block)
      if let url = args["url"]?.string { return url }
      if case .number = args["port"] { return "port \(jsText(args["port"]))" }
      return ""
    }
    table["preview"] = { block in
      join([args(block)["action"]?.string ?? "", details(block)["title"]?.string ?? ""], " · ")
    }
    table["browser"] = { block in
      let args = args(block)
      let action = args["action"]?.string ?? ""
      if action == "open", let url = args["url"]?.string { return "open \(url)" }
      if action == "screenshot" { return "screenshot \(details(block)["title"]?.string ?? "")".trimmed }
      if ["eval", "tabs", "snapshot"].contains(action) { return action }
      if action == "handoff" || action == "use_user_tab" { return "\(action) \(args["text"]?.string ?? "")".trimmed }
      if action == "release_user_tab" { return action }
      if action == "switch_tab" || action == "close_tab" { return "\(action) \(args["id"]?.string ?? "")".trimmed }
      return browserAct(args)
    }
    table["browser_open"] = { args($0)["url"]?.string ?? "" }
    table["browser_act"] = { browserAct(args($0)) }
    table["notify"] = { args($0)["title"]?.string ?? "" }

    // agent/open-file.tsx: the row of a failed call (`formatFileReference`).
    table["open_file"] = { block in
      let details = details(block)
      let args = args(block)
      guard let path = details["path"]?.string ?? args["path"]?.string, !path.isEmpty else { return "" }
      var line: JSONValue? = details["line"]
      if line == nil, case .number = args["line"] { line = args["line"] }
      var end: JSONValue? = details["endLine"]
      if end == nil, case .number = args["end_line"] { end = args["end_line"] }
      guard truthy(line) else { return path }
      return truthy(end) ? "\(path):\(jsText(line))-\(jsText(end))" : "\(path):\(jsText(line))"
    }

    // agent/todo.tsx
    table["todo"] = { block in
      guard let items = block.details?["items"]?.array else { return nil }
      let done = items.filter { $0["status"]?.string == "done" }.count
      let active = items.first { $0["status"]?.string == "active" }?["text"]
      return "\(done) of \(items.count) done\(active.map { " · \(jsText($0))" } ?? "")"
    }
    return table
  }()

  // MARK: The web's helpers

  static func args(_ block: ToolBlock) -> [String: JSONValue] { block.args?.asObject ?? [:] }
  static func details(_ block: ToolBlock) -> [String: JSONValue] { block.details?.object ?? [:] }

  /// The web's `argText`: the string and number values of `keys`, with a
  /// space between them.
  static func argText(_ block: ToolBlock, _ keys: String...) -> String {
    let args = args(block)
    return keys.compactMap { key -> String? in
      switch args[key] {
      case .string(let text): text
      case .number: jsText(args[key])
      default: nil
      }
    }.joined(separator: " ")
  }

  /// A value as JavaScript's `String(value)` writes it: `3`, not `3.0`.
  static func jsText(_ value: JSONValue?) -> String {
    switch value {
    case .string(let text): text
    case .number(let number):
      number.rounded() == number && abs(number) < 1e21 ? String(Int64(number)) : String(number)
    case .bool(let flag): flag ? "true" : "false"
    case .null: "null"
    case nil: "undefined"
    default: ""
    }
  }

  /// JavaScript's truthiness.
  static func truthy(_ value: JSONValue?) -> Bool {
    switch value {
    case .bool(let flag): flag
    case .number(let number): number != 0 && !number.isNaN
    case .string(let text): !text.isEmpty
    case .array, .object: true
    case .null, nil: false
    }
  }

  private static func int(_ value: JSONValue?) -> Int { Int(value?.number ?? 0) }

  /// `parts.filter(Boolean).join(separator)`.
  static func join(_ parts: [String], _ separator: String) -> String {
    parts.filter { !$0.isEmpty }.joined(separator: separator)
  }

  /// `text || fallback`.
  static func or(_ text: String, _ fallback: String) -> String { text.isEmpty ? fallback : text }

  static func firstLine(_ text: String) -> String { text.components(separatedBy: "\n").first ?? "" }

  /// "src/a.ts:12" (`typeof line === "number"` only).
  private static func lspWhere(_ args: [String: JSONValue]) -> String {
    var line = ""
    if case .number = args["line"] { line = ":\(jsText(args["line"]))" }
    return (args["path"]?.string ?? "") + line
  }

  /// "greet → welcome".
  private static func lspSymbol(_ args: [String: JSONValue]) -> String {
    (args["symbol"]?.string ?? "") + (args["new_name"]?.string.map { " → \($0)" } ?? "")
  }

  /// `actionSummary` of the timers: "list", "cancel t3", or nil.
  private static func timerAction(_ args: [String: JSONValue]) -> String? {
    if args["action"]?.string == "list" { return "list" }
    if args["action"]?.string == "cancel" { return "cancel \(args["id"]?.string ?? "")".trimmed }
    return nil
  }

  /// `watchSummary`: "command gh pr checks 42 until success"; old calls
  /// have the check in `check`.
  private static func watchSummary(_ args: [String: JSONValue]) -> String {
    let check = args["check"]?.object ?? args
    let kind = (check["kind"] ?? check["type"])?.string ?? ""
    let target = ["command", "url", "path", "pr"].lazy.compactMap { check[$0]?.string }.first ?? ""
    return join([kind, target, check["until"]?.string.map { "until \($0)" } ?? ""], " ")
  }

  /// `browserActSummary`: "click [12]", "type #search smith".
  private static func browserAct(_ args: [String: JSONValue]) -> String {
    var target = ""
    if case .number = args["ref"] {
      target = "[\(jsText(args["ref"]))]"
    } else if let selector = args["selector"]?.string {
      target = selector
    } else if let text = args["text"]?.string {
      target = "\"\(text)\""
    }
    let value = args["value"]?.string.map { " \($0)" } ?? ""
    return "\(args["action"]?.string ?? "") \(target)\(value)".trimmed
  }
}

extension String {
  /// JavaScript's `trim()`.
  fileprivate var trimmed: String { trimmingCharacters(in: .whitespacesAndNewlines) }
}
