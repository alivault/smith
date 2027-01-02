import Foundation

nonisolated struct TurnEntry: Identifiable, Sendable {
  var id: String
  var itemKey: String?
  var block: AssistantBlock
  var streaming: Bool

  var tool: ToolBlock? {
    if case .tool(let tool) = block { tool } else { nil }
  }

  var isText: Bool {
    if case .text = block { true } else { false }
  }

  var isCompaction: Bool {
    if case .compaction = block { true } else { false }
  }

  var startedAt: Double? {
    switch block {
    case .tool(let tool): tool.callStartedAt ?? tool.startedAt
    case .thinking(let thinking): thinking.startedAt
    case .compaction(let block): block.startedAt
    default: nil
    }
  }

  var endedAt: Double? {
    switch block {
    case .tool(let tool): tool.endedAt
    case .thinking(let thinking): thinking.endedAt
    case .compaction(let block): block.endedAt
    default: nil
    }
  }

  fileprivate var isVisible: Bool {
    switch block {
    case .text(let text): text.text.contains { !$0.isWhitespace }
    case .thinking(let thinking):
      thinking.text.contains { !$0.isWhitespace } || thinking.summaryLabel?.isEmpty == false
    case .other: false
    default: true
    }
  }

  fileprivate var isAnsweredQuestion: Bool {
    guard let tool, tool.name == "ask_user" else { return false }
    let status = tool.details?["status"]?.string
    return status == "answered" || (!tool.running && !tool.isError && status != "cancelled")
  }

  static func entries(_ item: AssistantItem, index: Int) -> [TurnEntry] {
    let row = item.renderKey ?? item.itemKey ?? "item-\(index)"
    return item.blocks.enumerated().compactMap { position, block in
      let id: String
      if case .tool(let tool) = block, let callId = tool.callId {
        id = "call:\(callId)"
      } else if let key = block.blockKey {
        let own = item.itemKey.flatMap { key.hasPrefix($0 + ":") ? String(key.dropFirst($0.count + 1)) : nil } ?? key
        id = "\(row):\(own)"
      } else {
        id = "\(row):\(position)"
      }
      let entry = TurnEntry(
        id: id, itemKey: item.itemKey, block: block, streaming: item.isStreaming && position == item.blocks.count - 1)
      return entry.isVisible ? entry : nil
    }
  }
}

nonisolated struct TurnSection {
  enum Kind { case work, question, compaction }

  var kind = Kind.work
  var entries: [TurnEntry] = []
  var items: [AssistantItem] = []
  var startsAt: Double?
  var endsBeforeQuestion = false

  var id: String { entries.first?.id ?? items.first?.itemKey ?? "" }

  static func sections(_ items: [AssistantItem]) -> [TurnSection] {
    var sections: [TurnSection] = []
    var work = TurnSection()
    func flush() {
      if !work.items.isEmpty { sections.append(work) }
      work = TurnSection()
    }
    for (index, item) in items.enumerated() {
      let entries = TurnEntry.entries(item, index: index)
      if entries.contains(where: \.isCompaction) && (work.items.isEmpty || !isInWork(items, index)) {
        flush()
        sections.append(TurnSection(kind: .compaction, entries: entries, items: [item]))
        continue
      }
      var start = 0
      for (position, entry) in entries.enumerated() where entry.isAnsweredQuestion {
        if position > start { work.append(entries[start..<position], of: item, fromStart: start == 0) }
        work.endsBeforeQuestion = true
        flush()
        sections.append(TurnSection(kind: .question, entries: [entry], items: [item]))
        start = position + 1
      }
      if start == 0 || start < entries.count {
        work.append(entries[start...], of: item, fromStart: start == 0)
      }
    }
    flush()
    return sections
  }

  private static func isInWork(_ items: [AssistantItem], _ index: Int) -> Bool {
    if index > 0, let last = items[index - 1].blocks.last {
      if case .text = last {} else { return true }
    }
    return index + 1 < items.count
  }

  private mutating func append(_ entries: ArraySlice<TurnEntry>, of item: AssistantItem, fromStart: Bool) {
    self.entries += entries
    items.append(item)
    let start = fromStart ? item.startedAt : entries.lazy.compactMap(\.startedAt).first
    if let start { startsAt = min(startsAt ?? start, start) }
  }

  var span: (start: Double, end: Double)? {
    let blocks = entries.compactMap(\.endedAt)
    let ends = endsBeforeQuestion ? blocks : blocks + items.compactMap(\.endedAt)
    guard let startsAt, let end = ends.max(), end > startsAt else { return nil }
    return (startsAt, end)
  }

  var working: Bool {
    !endsBeforeQuestion
      && items.contains { item in
        item.isStreaming || item.done == false || item.blocks.contains { if case .tool(let tool) = $0 { tool.running } else { false } }
      }
  }

  var answerStart: Int? {
    var index = entries.count
    while index > 0, entries[index - 1].isText { index -= 1 }
    return index > 0 && index < entries.count ? index : nil
  }

  var endedAt: Double? { items.compactMap(\.endedAt).filter { $0 > 0 }.max() }

  var copyText: String {
    entries.compactMap { entry in
      if case .text(let text) = entry.block { text.text } else { nil }
    }
    .joined(separator: "\n\n").trimmingCharacters(in: .whitespacesAndNewlines)
  }

  func modelLabel(_ models: [ModelOption]) -> String? {
    guard let model = items.last(where: { $0.model != nil })?.model else { return nil }
    if models.contains(where: { $0.id == model.id && ($0.provider == model.provider || model.provider == nil) }) {
      let short = ModelOption.shortLabel(model, in: models).trimmingCharacters(in: .whitespaces)
      if !short.isEmpty { return short }
    }
    let label = model.name?.isEmpty == false ? model.name! : model.id.replacingOccurrences(
      of: "^gpt", with: "GPT", options: [.regularExpression, .caseInsensitive])
    let trimmed = label.trimmingCharacters(in: .whitespaces)
    return trimmed.isEmpty ? nil : trimmed
  }
}

nonisolated struct StepsGroup {
  var id: String
  var openKeys: [String]
  var steps: [TurnEntry]
  var live: Bool
  var open: Bool
  var start: Double?
  var end: Double?

  var single: TurnEntry? { steps.count == 1 ? steps.first : nil }

  var summary: String {
    let text = StepsSummary.text(steps.compactMap(\.tool))
    return text.isEmpty ? "Thinking" : text
  }

  var current: TurnEntry? {
    guard live else { return single }
    guard let last = steps.last, last.tool != nil else { return steps.last }
    return steps.last { $0.tool?.running == true } ?? last
  }
}

enum TurnPart {
  case steps(StepsGroup)
  case entry(TurnEntry, nested: Bool)
  case body(TurnEntry)
}

@MainActor struct TurnLayout {
  var hideThinking: Bool
  var working: Bool
  var keepsParts: Bool
  var isOpen: (String) -> Bool

  static func standsOut(_ entry: TurnEntry) -> Bool {
    guard let tool = entry.tool else { return false }
    switch tool.name {
    case "ask_user", "spawn_subagent", "open_file", "show": return true
    case "browser": return BrowserHandoffCard.isHandoff(tool) || UserTabCard.isRequest(tool)
    case "job_start": return JobStartCard.isLive(tool)
    default: return false
    }
  }

  static func staysOutside(_ entry: TurnEntry) -> Bool {
    switch entry.block {
    case .text(let text): return text.isError == true
    case .tool(let tool): return tool.name == "ask_user" || tool.name == "show" || (tool.running && standsOut(entry))
    default: return false
    }
  }

  private func isStep(_ entry: TurnEntry) -> Bool {
    if entry.tool != nil { return !Self.standsOut(entry) }
    if case .thinking = entry.block { return hideThinking }
    return false
  }

  func parts(_ section: TurnSection) -> [TurnPart] {
    guard section.kind == .work else { return section.entries.map { .entry($0, nested: false) } }
    guard !working, !keepsParts, let answer = section.answerStart else { return runs(section) }
    let before = section.entries[..<answer]
    let folded = before.filter { !Self.staysOutside($0) }
    guard folded.contains(where: { !$0.isText && !$0.isCompaction }) else {
      return section.entries.map { .entry($0, nested: false) }
    }
    let keys = ["work:\(section.id)", "work-until:\(folded[folded.count - 1].id)"]
    let span = section.span
    let only = folded.count == 1 ? folded[0] : nil
    let group = StepsGroup(
      id: folded[0].id, openKeys: keys + ["steps:\(folded[0].id)"], steps: folded, live: false,
      open: keys.contains(where: isOpen),
      start: only?.startedAt ?? span?.start, end: only == nil ? span?.end : only?.endedAt)
    var parts: [TurnPart] = [.steps(group)]
    if !group.open {
      parts += before.filter(Self.staysOutside).map { .entry($0, nested: false) }
    } else if let only {
      parts += before.map { $0.id == only.id ? .body($0) : .entry($0, nested: false) }
    } else {
      parts += before.map { .entry($0, nested: isStep($0)) }
    }
    return parts + section.entries[answer...].map { .entry($0, nested: false) }
  }

  private func runs(_ section: TurnSection) -> [TurnPart] {
    var parts: [TurnPart] = []
    var run: [TurnEntry] = []
    func flush(last: Bool) {
      guard let first = run.first else { return }
      let keys = ["steps:\(first.id)"] + (run.last.map { ["steps-until:\($0.id)"] } ?? [])
      let live = working && last
      let end = run.compactMap(\.endedAt).max()
      let group = StepsGroup(
        id: first.id, openKeys: keys + ["work:\(section.id)"], steps: run, live: live,
        open: keys.contains(where: isOpen),
        start: live || end != nil ? run.lazy.compactMap(\.startedAt).first : nil, end: live ? nil : end)
      parts.append(.steps(group))
      if group.open {
        parts += group.single.map { [.body($0)] } ?? run.map { .entry($0, nested: true) }
      }
      run = []
    }
    for entry in section.entries {
      if isStep(entry) {
        run.append(entry)
      } else {
        flush(last: false)
        parts.append(.entry(entry, nested: false))
      }
    }
    flush(last: true)
    return parts
  }
}
