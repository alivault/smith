import SwiftUI

// The rows of the agent's work, as Smith web draws them (`ui/trace.tsx`,
// `ai-elements/tool.tsx`): one muted line that opens, a chevron after it,
// and the open content beside a thin rail.

/// Which rows are open, kept while the app runs (the web's
/// `useRememberedToolCollapsibleOpen`): a row that scrolls out of the lazy
/// stack and back keeps its state.
@MainActor
enum OpenRows {
  private static var keys: [String] = []
  private static var set = Set<String>()

  static func isOpen(_ key: String) -> Bool {
    #if DEBUG
      // Screenshots: `-openRows all` opens every row, `-openRows work` the
      // "Worked for…" rows.
      switch UserDefaults.standard.string(forKey: "openRows") {
      case "all": return true
      case "work" where key.hasPrefix("work:"): return true
      default: break
      }
    #endif
    return set.contains(key)
  }

  static func set(_ key: String, open: Bool) {
    keys.removeAll { $0 == key }
    set.remove(key)
    guard open else { return }
    keys.append(key)
    set.insert(key)
    while keys.count > 500 { set.remove(keys.removeFirst()) }
  }
}

/// The state of a trace line.
enum TraceStatus {
  case normal, running, error
}

/// A line that opens: the header, then a chevron that turns; the content is
/// built only while it is open.
struct TraceRow<Header: View, Content: View>: View {
  let key: String
  var status: TraceStatus = .normal
  /// False for content in its own box, without the rail.
  var rail = true
  @ViewBuilder let header: () -> Header
  @ViewBuilder let content: () -> Content
  @State private var open: Bool

  init(
    key: String, status: TraceStatus = .normal, rail: Bool = true,
    @ViewBuilder header: @escaping () -> Header, @ViewBuilder content: @escaping () -> Content
  ) {
    self.key = key
    self.status = status
    self.rail = rail
    self.header = header
    self.content = content
    _open = State(initialValue: OpenRows.isOpen(key))
  }

  var body: some View {
    VStack(alignment: .leading, spacing: 0) {
      Button {
        withAnimation(.easeInOut(duration: 0.2)) { open.toggle() }
        OpenRows.set(key, open: open)
      } label: {
        HStack(spacing: 4) {
          header()
          Image(systemName: "chevron.right")
            .font(.system(size: 11, weight: .semibold))
            .frame(width: 16, height: 16)
            .rotationEffect(.degrees(open ? 90 : 0))
        }
        .font(.subheadline)
        .foregroundStyle(status == .error ? AnyShapeStyle(.red) : AnyShapeStyle(.secondary))
        .contentShape(.rect)
      }
      .buttonStyle(.plain)
      .accessibilityValue(open ? "Open" : "Closed")
      if open {
        Group {
          if rail {
            content()
              .font(.subheadline)
              .foregroundStyle(.secondary)
              .padding(.leading, 16)
              .padding(.trailing, 4)
              .overlay(alignment: .leading) {
                Rectangle().fill(Color(.separator)).frame(width: 1)
              }
              .padding(.leading, 7)
              .padding(.bottom, 4)
          } else {
            content()
          }
        }
        .padding(.top, 8)
        .frame(maxWidth: .infinity, alignment: .leading)
        .transition(.opacity)
      }
    }
    .frame(maxWidth: .infinity, alignment: .leading)
    .onChange(of: key) { open = OpenRows.isOpen(key) }
  }
}

/// A title that shimmers while its step runs, as the web's `shimmer`: the
/// text stays as it is, and a band of the text color sweeps across it,
/// drawn only on the glyphs (masked by the text itself). Still with Reduce
/// Motion.
struct Shimmer: ViewModifier {
  let active: Bool
  @Environment(\.accessibilityReduceMotion) private var reduceMotion

  func body(content: Content) -> some View {
    if active && !reduceMotion {
      content.overlay {
        TimelineView(.animation) { context in
          GeometryReader { proxy in
            let width = proxy.size.width
            let band = max(width * 0.6, 60)
            // 2 s a sweep: from just left of the text to just right of it.
            let phase = context.date.timeIntervalSinceReferenceDate.truncatingRemainder(dividingBy: 2) / 2
            LinearGradient(
              colors: [.primary.opacity(0), .primary.opacity(0.85), .primary.opacity(0)],
              startPoint: .leading, endPoint: .trailing
            )
            .frame(width: band)
            .offset(x: -band + (width + band) * phase)
          }
        }
        .mask(content)
        .allowsHitTesting(false)
        .accessibilityHidden(true)
      }
    } else {
      content
    }
  }
}

// MARK: - Tool calls

/// What the header of a tool line shows (the web's `toolDisplayName`,
/// `toolSummary`, `toolFileTarget`, `getEditDiffStats`).
nonisolated enum ToolText {
  static func displayName(_ name: String?) -> String {
    switch name {
    case "bash": "Bash"
    case "read": "Read"
    case "write": "Write"
    case "edit": "Edit"
    case "grep": "Grep"
    case "glob": "Glob"
    case "find": "Find"
    case "rg": "Ripgrep"
    case "ls", "list": "List"
    default: name?.isEmpty == false ? name! : "Tool"
    }
  }

  static func args(_ block: ToolBlock) -> [String: JSONValue]? { block.args?.asObject }

  static func text(_ args: [String: JSONValue]?, _ key: String) -> String {
    args?[key]?.string?.trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
  }

  static func number(_ args: [String: JSONValue]?, _ key: String) -> Int? {
    if let value = args?[key]?.number { return Int(value) }
    if let value = args?[key]?.string, let number = Int(value.trimmingCharacters(in: .whitespaces)) {
      return number
    }
    return nil
  }

  static func path(_ args: [String: JSONValue]?) -> String {
    let path = text(args, "path")
    if !path.isEmpty { return path }
    let filePath = text(args, "filePath")
    return filePath.isEmpty ? text(args, "file_path") : filePath
  }

  static func command(_ block: ToolBlock) -> String {
    if let raw = block.args?.string, block.args?.asObject == nil {
      return raw.trimmingCharacters(in: .whitespacesAndNewlines)
    }
    return text(args(block), "command")
  }

  static func readLocation(_ args: [String: JSONValue]?) -> String {
    let path = path(args)
    let offset = number(args, "offset")
    let limit = number(args, "limit")
    if let offset, let limit, limit > 0 { return "\(path):\(offset)-\(offset + limit - 1)" }
    if let offset { return "\(path):\(offset)" }
    if let limit, limit > 0 { return "\(path) limit=\(limit)" }
    return path
  }

  static func searchSummary(_ name: String?, _ block: ToolBlock) -> String {
    let args = args(block)
    let path = text(args, "path")
    var parts: [String]
    switch name {
    case "bash":
      let description = text(args, "description")
      return collapse(description.isEmpty ? command(block) : description)
    case "grep", "rg", "glob", "find":
      var pattern = text(args, "pattern")
      if pattern.isEmpty { pattern = text(args, "query") }
      if pattern.isEmpty && name == "find" { pattern = text(args, "name") }
      if pattern.isEmpty && path.isEmpty { return "" }
      parts = [
        !pattern.isEmpty && !path.isEmpty ? "\(pattern) in \(path)" : (pattern.isEmpty ? path : pattern),
        arg("glob", text(args, "glob")), arg("include", text(args, "include")),
        arg("limit", number(args, "limit").map(String.init) ?? ""),
      ]
    case "ls", "list":
      guard args != nil else { return "" }
      parts = [path.isEmpty ? "." : path, arg("limit", number(args, "limit").map(String.init) ?? "")]
    default:
      return ""
    }
    return collapse(parts.filter { !$0.isEmpty }.joined(separator: " · "))
  }

  private static func arg(_ key: String, _ value: String) -> String { value.isEmpty ? "" : "\(key)=\(value)" }

  static func collapse(_ text: String) -> String {
    text.replacingOccurrences(of: "\\s+", with: " ", options: .regularExpression)
      .trimmingCharacters(in: .whitespaces)
  }

  static func summary(_ block: ToolBlock) -> String {
    let args = args(block)
    var preview: String
    switch block.name {
    case "read":
      preview = readLocation(args)
    case "write":
      let path = path(args)
      if let content = args?["content"]?.string, !path.isEmpty {
        let lines = content.isEmpty ? 0 : content.split(separator: "\n", omittingEmptySubsequences: false).count
        preview = "\(path) · \(lines) \(lines == 1 ? "line" : "lines")"
      } else {
        preview = path
      }
    default:
      preview = searchSummary(block.name, block)
      if preview.isEmpty && block.name != "bash" {
        for key in ["description", "command", "path", "filePath", "file_path"] {
          preview = text(args, key)
          if !preview.isEmpty { break }
        }
        if preview.isEmpty, let raw = block.args?.string { preview = raw }
      }
    }
    preview = collapse(preview)
    if !preview.isEmpty { return preview }
    if block.running { return "Running" }
    if block.isError { return "Failed" }
    return "Done"
  }

  /// The file at the start of the summary (read, write, edit).
  static func filePath(_ block: ToolBlock) -> String? {
    guard !block.running, ["read", "write", "edit"].contains(block.name ?? "") else { return nil }
    let path = path(args(block))
    return path.isEmpty ? nil : path
  }

  static func patch(_ block: ToolBlock) -> String {
    guard block.name == "edit" else { return "" }
    return block.details?["patch"]?.string?.trimmingCharacters(in: .newlines) ?? ""
  }

  static func diffStats(_ patch: String) -> (added: Int, removed: Int) {
    var added = 0
    var removed = 0
    for line in patch.split(separator: "\n", omittingEmptySubsequences: false) {
      if line.hasPrefix("+++") || line.hasPrefix("---") { continue }
      if line.hasPrefix("+") { added += 1 }
      if line.hasPrefix("-") { removed += 1 }
    }
    return (added, removed)
  }

  /// The call: `$ command` for a shell, else the arguments as JSON.
  static func callText(_ block: ToolBlock) -> String {
    if block.name == "bash" {
      let command = command(block)
      return command.isEmpty ? "" : "$ \(command)"
    }
    return block.args?.pretty ?? ""
  }

  static func outputText(_ block: ToolBlock) -> String {
    let diff = patch(block)
    let output = block.output.trimmingCharacters(in: .whitespacesAndNewlines)
    var parts: [String] = []
    if !diff.isEmpty { parts.append(diff) }
    if !output.isEmpty && (diff.isEmpty || output != diff) { parts.append(output) }
    if !parts.isEmpty { return parts.joined(separator: "\n\n") }
    if block.running { return "Running…" }
    if block.isError { return "Tool failed with no output." }
    return "No output available."
  }

  /// The end of a long output: big texts make Text slow.
  static func clip(_ text: String, limit: Int = 12_000) -> String {
    guard text.count > limit else { return text }
    return "…\n" + text.suffix(limit)
  }
}

/// A tool call: "Bash  npm test  ›", red when it failed, shimmering while it
/// runs; open, the command and output (or the diff, the file, the call).
struct ToolRow: View {
  let block: ToolBlock
  var key: String
  @Environment(ConversationStore.self) private var store: ConversationStore?
  @Environment(\.openAgentPath) private var openAgentPath

  /// The call of a `terminal` tool, else nil.
  private var terminal: TerminalCall? { block.name == "terminal" ? TerminalCall(block) : nil }

  var body: some View {
    let status: TraceStatus = block.running ? .running : block.isError ? .error : .normal
    VStack(alignment: .leading, spacing: 8) {
      TraceRow(key: key, status: status) {
        header
      } content: {
        ToolBody(block: block)
      }
      if let images = block.images, !images.isEmpty {
        ToolImages(images: images)
      }
    }
    .accessibilityElement(children: .combine)
    .accessibilityLabel("\(title): \(spokenSummary)\(ToolDuration.spokenSuffix(block))")
    .accessibilityValue(block.running ? "Running" : block.isError ? "Failed" : "Done")
    .modifier(TerminalJobLink(call: terminal, job: terminalJob, reveal: reveal))
    .task(id: terminal?.id) {
      // An older call without the job's name: look it up.
      if let terminal, terminal.id != nil, terminal.name == nil { store?.loadJobNames() }
    }
  }

  private var title: String { TerminalCall.label(block) ?? ToolText.displayName(block.name) }

  private var summary: String {
    guard terminal != nil else { return ToolText.summary(block) }
    return TerminalCall.summary(block) { store?.job($0)?.name }
  }

  private var spokenSummary: String {
    guard let terminal, let deadline = waitDeadline(terminal) else { return summary }
    let end = Date(timeIntervalSince1970: deadline / 1000).formatted(date: .omitted, time: .shortened)
    return "\(summary), at most until \(end)"
  }

  /// The job of a terminal call, as the app knows it: its name, its agent
  /// (another agent's job), and whether a tap can show it.
  private var terminalJob: (label: String, agentId: String?, known: Bool)? {
    guard let terminal, let id = terminal.id else { return nil }
    let found = terminal.name == nil ? store?.job(id) : nil
    let label = terminal.jobLabel { _ in found?.name } ?? id
    let known = (terminal.name != nil || found != nil) && !id.hasPrefix("u-")
    return (label, terminal.agentId ?? found?.agentId, known)
  }

  /// When a running wait ends at the latest.
  private func waitDeadline(_ call: TerminalCall) -> Double? {
    guard call.isWait, block.running else { return nil }
    return call.deadline(startedAt: block.startedAt ?? block.callStartedAt)
  }

  /// Show the job in the Agent panel: of this agent, or of the agent that
  /// started it.
  private func reveal() {
    guard let id = terminal?.id, let job = terminalJob, job.known else { return }
    if let agentId = job.agentId {
      let path = agentId.contains(":") ? agentId : "smith:\(agentId)"
      ConversationStore.pendingReveal = (path, id)
      openAgentPath(path)
    } else {
      store?.revealJob = id
    }
  }

  private var header: some View {
    let summary = summary
    let file = ToolText.filePath(block)
    let stats = block.name == "edit" && !block.running ? ToolText.diffStats(ToolText.patch(block)) : nil
    return HStack(spacing: 8) {
      Text(title)
        .fontWeight(.medium)
        .lineLimit(1)
        .fixedSize()
        .modifier(Shimmer(active: block.running))
      Group {
        if let terminal, let job = terminalJob {
          terminalText(terminal, job: job)
        } else {
          summaryText(summary, file: file)
        }
      }
      .lineLimit(1)
      .truncationMode(.tail)
      .monospacedDigit()
      // A wait's time left or outcome: never cut off, as the time.
      if let terminal, terminal.isWait, terminalJob != nil {
        if let deadline = waitDeadline(terminal) {
          TimelineView(.periodic(from: .now, by: 1)) { context in
            Text("· " + TerminalCall.timeLeft(deadline - context.date.timeIntervalSince1970 * 1000))
          }
          .monospacedDigit()
          .fixedSize()
          .layoutPriority(1)
          .accessibilityHidden(true)
        } else if !block.running, let outcome = TerminalCall.outcome(terminal.result, output: block.output) {
          Text("· " + outcome).fixedSize().layoutPriority(1)
        }
      }
      if let stats, stats.added + stats.removed > 0 {
        HStack(spacing: 8) {
          Text("+\(stats.added)").foregroundStyle(.green)
          Text("−\(stats.removed)").foregroundStyle(.red)
        }
        .font(.system(.subheadline, design: .monospaced))
        .fixedSize()
        .accessibilityLabel("\(stats.added) lines added, \(stats.removed) lines removed")
      }
      // Never compressed: the summary truncates first. A running wait
      // shows its time left instead.
      if let span = ToolDuration.span(block), terminal.flatMap(waitDeadline) == nil {
        Elapsed(start: span.start, end: span.end, title: ToolDuration.title(block))
      }
    }
  }

  /// A terminal call on a job: "read · engine builder", or for a wait
  /// "engine builder until ready" (the time left or the outcome follow).
  /// The name is a link that shows the job in the Agent panel.
  private func terminalText(_ call: TerminalCall, job: (label: String, agentId: String?, known: Bool)) -> Text {
    var name = AttributedString(job.label)
    if job.known, let id = call.id, let url = URL(string: "smith-job:\(id)") {
      name.link = url
      name.underlineStyle = .single
    }
    let nameText = Text(name).foregroundStyle(Color.primary.opacity(0.85))
    guard call.isWait else { return Text("\(call.action) · \(nameText)") }
    let until = call.pattern.map { " until \($0)" } ?? ""
    return Text("\(nameText)\(until)")
  }

  /// The file part of the summary shows as a link (the web links it to the
  /// file viewer).
  private func summaryText(_ summary: String, file: String?) -> Text {
    guard let file, summary.hasPrefix(file) else { return Text(summary) }
    let rest = summary.dropFirst(file.count)
    let end = rest.firstIndex(of: " ") ?? rest.endIndex
    let fileText = file + rest[rest.startIndex..<end]
    let link = Text(fileText).foregroundStyle(Color.primary.opacity(0.85)).underline(color: .secondary.opacity(0.5))
    return Text("\(link)\(String(rest[end...]))")
  }
}

/// How long something took, as the muted time at the end of a trace line
/// (the web's `Elapsed`): it counts up with the shared `SecondClock` while
/// `end` is nil. A long press (and `.help`) shows `title`, or the start and
/// end clock times.
struct Elapsed: View {
  let start: Double
  var end: Double?
  var title: String?

  var body: some View {
    Group {
      if let end {
        Text(TimeText.format(end - start))
      } else {
        RunningDuration(start: start)
      }
    }
    .monospacedDigit()
    .foregroundStyle(.secondary)
    .fixedSize()
    .layoutPriority(1)
    .help(title ?? TimeText.span(start, end))
    .contextMenu { Text(title ?? TimeText.span(start, end)) }
    .accessibilityHidden(true)
  }
}

/// The formats of times (the web's `duration.ts`).
enum TimeText {
  /// "0.4s" under a second, "12s", "1m 4s", "1h 2m" (`formatDuration`).
  static func format(_ milliseconds: Double) -> String {
    let ms = max(0, milliseconds)
    if ms < 950 { return String(format: "%.1fs", ms / 1000) }
    let total = Int((ms / 1000).rounded())
    let hours = total / 3600
    let minutes = (total % 3600) / 60
    let seconds = total % 60
    if hours > 0 { return "\(hours)h \(minutes)m" }
    if minutes > 0 { return "\(minutes)m \(seconds)s" }
    return "\(seconds)s"
  }

  /// "10:42:03" (`formatClockTime`).
  static func clock(_ ms: Double) -> String {
    Date(timeIntervalSince1970: ms / 1000).formatted(date: .omitted, time: .standard)
  }

  /// "Started 10:42:03 · Ended 10:43:07", without the end while it runs.
  static func span(_ start: Double, _ end: Double?) -> String {
    guard let end else { return "Started \(clock(start))" }
    return "Started \(clock(start)) · Ended \(clock(end))"
  }

  /// "1 minute, 4 seconds", for VoiceOver.
  static func spoken(_ ms: Double) -> String {
    let ms = max(0, ms)
    if ms < 950 { return String(format: "%.1f seconds", ms / 1000) }
    let total = (ms / 1000).rounded()
    let formatter = DateComponentsFormatter()
    formatter.unitsStyle = .full
    formatter.allowedUnits = total >= 3600 ? [.hour, .minute] : [.minute, .second]
    return formatter.string(from: total) ?? "\(Int(total)) seconds"
  }
}

/// The time of a tool line: from when the model started to write the call
/// (`callStartedAt`, else `startedAt`) to its result, so a long write
/// counts while its arguments stream (the web's `ToolHeader`). A call that
/// ended without a result has no end and shows nothing.
enum ToolDuration {
  static func span(_ block: ToolBlock) -> (start: Double, end: Double?)? {
    guard let start = block.callStartedAt ?? block.startedAt else { return nil }
    let end = block.running ? nil : block.endedAt
    guard block.running || end != nil else { return nil }
    return (start, end)
  }

  /// "Writing 34s · Ran 0.1s · Started 10:42:03 · Ended 10:43:07", without
  /// what is unknown (`toolDurationTitle`).
  static func title(_ block: ToolBlock) -> String {
    let end = block.running ? nil : block.endedAt
    var parts: [String] = []
    if let call = block.callStartedAt, let start = block.startedAt {
      parts.append("Writing \(TimeText.format(start - call))")
    }
    if let start = block.startedAt, let end { parts.append("Ran \(TimeText.format(end - start))") }
    if let start = block.callStartedAt ?? block.startedAt { parts.append("Started \(TimeText.clock(start))") }
    if let end { parts.append("Ended \(TimeText.clock(end))") }
    return parts.joined(separator: " · ")
  }

  /// ", took 1 minute, 4 seconds" or ", running for 12 seconds", for the
  /// row's VoiceOver label; empty without a time.
  @MainActor
  static func spokenSuffix(_ block: ToolBlock) -> String {
    guard let span = span(block) else { return "" }
    let ms = (span.end ?? Date.now.timeIntervalSince1970 * 1000) - span.start
    return span.end == nil ? ", running for \(TimeText.spoken(ms))" : ", took \(TimeText.spoken(ms))"
  }
}

/// The time of a running call, from the one shared clock.
private struct RunningDuration: View {
  let start: Double
  @State private var clock = SecondClock.shared

  var body: some View {
    Text(TimeText.format(clock.now * 1000 - start))
      .onAppear { clock.retain() }
      .onDisappear { clock.release() }
  }
}

/// One clock for all running durations (the web's `useSecondClock`): it
/// ticks once a second while a view shows it, and stops when none does.
@MainActor
@Observable
final class SecondClock {
  static let shared = SecondClock()
  /// The time in seconds since 1970, updated once a second.
  private(set) var now = Date.now.timeIntervalSince1970
  @ObservationIgnored private var users = 0
  @ObservationIgnored private var task: Task<Void, Never>?

  func retain() {
    users += 1
    guard task == nil else { return }
    now = Date.now.timeIntervalSince1970
    task = Task { [weak self] in
      while !Task.isCancelled {
        try? await Task.sleep(for: .seconds(1))
        self?.now = Date.now.timeIntervalSince1970
      }
    }
  }

  func release() {
    users = max(0, users - 1)
    if users == 0 {
      task?.cancel()
      task = nil
    }
  }
}

/// The open content of a tool line, by tool.
struct ToolBody: View {
  let block: ToolBlock

  var body: some View {
    switch block.name {
    case "bash":
      TerminalBox(text: terminalText, isError: block.isError)
    case "edit" where !ToolText.patch(block).isEmpty:
      VStack(alignment: .leading, spacing: 12) {
        CappedBox { DiffText(patch: ToolText.patch(block)) }
        if let extra = editExtra { PlainOutput(text: extra, isError: block.isError).boxed() }
      }
    case "write" where !block.isError && ToolText.args(block)?["content"]?.string != nil:
      CappedBox {
        CodeText(code: ToolText.args(block)?["content"]?.string ?? "", path: ToolText.path(ToolText.args(block)))
      }
    case "read" where !block.running && !block.isError && !block.output.isEmpty:
      CappedBox { CodeText(code: ToolText.clip(block.output), path: ToolText.path(ToolText.args(block))) }
    default:
      VStack(alignment: .leading, spacing: 16) {
        let call = ToolText.callText(block)
        if !call.isEmpty { section("Call", call, isError: false) }
        section(block.running ? "Output (streaming)" : "Output", ToolText.outputText(block), isError: block.isError)
      }
      .boxed()
    }
  }

  private var terminalText: String {
    let call = ToolText.callText(block)
    let output = block.output.trimmingCharacters(in: .whitespacesAndNewlines)
    let joined = [call, output].filter { !$0.isEmpty }.joined(separator: "\n\n")
    return ToolText.clip(joined.isEmpty ? ToolText.outputText(block) : joined)
  }

  private var editExtra: String? {
    let output = block.output.split(separator: "\n", omittingEmptySubsequences: false)
      .filter { $0.firstMatch(of: #/^Successfully replaced \d+ block\(s\) in .+\.$/#) == nil }
      .joined(separator: "\n").trimmingCharacters(in: .whitespacesAndNewlines)
    return output.isEmpty || output == ToolText.patch(block) ? nil : output
  }

  private func section(_ title: String, _ text: String, isError: Bool) -> some View {
    VStack(alignment: .leading, spacing: 6) {
      Text(title.uppercased())
        .font(.system(size: 11, weight: .medium))
        .tracking(0.4)
        .foregroundStyle(.secondary)
      PlainOutput(text: ToolText.clip(text), isError: isError)
    }
  }
}

/// Monospaced output text (12 pt, 20 pt lines), red for an error.
struct PlainOutput: View {
  let text: String
  var isError = false

  var body: some View {
    Text(text)
      .font(.system(.caption, design: .monospaced))
      .lineSpacing(4)
      .foregroundStyle(isError ? AnyShapeStyle(.red) : AnyShapeStyle(.primary))
      .textSelection(.enabled)
      .frame(maxWidth: .infinity, alignment: .leading)
  }
}

extension View {
  /// The box of tool output: a border, a light background, at most 384 pt
  /// high with its own scroll.
  func boxed() -> some View {
    CappedBox(padding: 12) { self }
  }
}

/// A rounded box at most 384 pt high (the web's `max-h-96`); a taller
/// content scrolls inside it.
struct CappedBox<Content: View>: View {
  var padding: CGFloat = 0
  @ViewBuilder let content: () -> Content
  @State private var height: CGFloat = 0

  var body: some View {
    ScrollView(.vertical) {
      content()
        .padding(padding)
        .onGeometryChange(for: CGFloat.self) { $0.size.height } action: { height = $0 }
    }
    .defaultScrollAnchor(.topLeading)
    .scrollBounceBehavior(.basedOnSize)
    .frame(height: min(max(height, 1), 384))
    .background(Color(.systemBackground).opacity(0.8), in: .rect(cornerRadius: 10))
    .overlay(RoundedRectangle(cornerRadius: 10).stroke(Color(.separator), lineWidth: 0.5))
  }
}

/// The command and output of a shell call (the web's Terminal).
struct TerminalBox: View {
  let text: String
  let isError: Bool

  var body: some View {
    CappedBox(padding: 12) {
      PlainOutput(text: text, isError: isError)
    }
  }
}

/// A unified diff: green and red lines.
struct DiffText: View {
  let patch: String

  var body: some View {
    VStack(alignment: .leading, spacing: 0) {
      ForEach(Array(patch.split(separator: "\n", omittingEmptySubsequences: false).enumerated()), id: \.offset) {
        _, line in
        Text(line.isEmpty ? " " : String(line))
          .font(.system(.caption, design: .monospaced))
          .foregroundStyle(color(line))
          .frame(maxWidth: .infinity, alignment: .leading)
          .padding(.horizontal, 10)
          .padding(.vertical, 1)
          .background(background(line))
      }
    }
    .padding(.vertical, 8)
    .textSelection(.enabled)
  }

  private func color(_ line: Substring) -> Color {
    if line.hasPrefix("@@") { return .secondary }
    if line.hasPrefix("+") && !line.hasPrefix("+++") { return Color(.systemGreen) }
    if line.hasPrefix("-") && !line.hasPrefix("---") { return Color(.systemRed) }
    return .primary
  }

  private func background(_ line: Substring) -> Color {
    if line.hasPrefix("+") && !line.hasPrefix("+++") { return Color.green.opacity(0.12) }
    if line.hasPrefix("-") && !line.hasPrefix("---") { return Color.red.opacity(0.12) }
    return .clear
  }
}

/// File content with syntax colors when the language is known.
struct CodeText: View {
  let code: String
  let path: String

  var body: some View {
    let language = (path as NSString).pathExtension.lowercased()
    let highlighted = SyntaxHighlighter.language(language) != nil
    if highlighted {
      CodeBlockView(language: language, code: code)
    } else {
      PlainOutput(text: code).padding(12)
    }
  }
}

/// The images that a tool returned.
struct ToolImages: View {
  @Environment(ConversationStore.self) private var store
  let images: [ConversationImage]

  var body: some View {
    HStack(spacing: 8) {
      ForEach(images, id: \.url) { image in
        let url = store.client.resource(image.url)
        RemoteImage(url: url) { _ in Color(.secondarySystemBackground) }
        .frame(width: 96, height: 96)
        .clipShape(.rect(cornerRadius: 10))
        .lightboxSource(url, label: "Tool image")
      }
    }
  }
}

/// The job name in a terminal call opens the Agent panel at the job: a tap on
/// the link (its own URL, caught here), or the VoiceOver action.
private struct TerminalJobLink: ViewModifier {
  let call: TerminalCall?
  let job: (label: String, agentId: String?, known: Bool)?
  let reveal: () -> Void

  func body(content: Content) -> some View {
    if let job, job.known {
      content
        .environment(
          \.openURL,
          OpenURLAction { url in
            guard url.scheme == "smith-job" else { return .systemAction }
            reveal()
            return .handled
          }
        )
        .accessibilityAction(named: "Show \(job.label) in the Agent Panel") { reveal() }
    } else {
      content
    }
  }
}

/// Open another agent of this machine by its path.
struct OpenAgentPathAction {
  var run: (String) -> Void = { _ in }
  func callAsFunction(_ path: String) { run(path) }
}

extension EnvironmentValues {
  @Entry var openAgentPath = OpenAgentPathAction()
}
