import SwiftUI

@MainActor
enum OpenRows {
  private static var keys: [String] = []
  private static var set = Set<String>()

  static func isOpen(_ key: String) -> Bool {
    #if DEBUG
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

enum TraceStatus {
  case normal, running, error
}

struct TraceRow<Header: View, Content: View>: View {
  let key: String
  var status: TraceStatus = .normal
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
          Image(icon: .chevronRight)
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

  static func clip(_ text: String, limit: Int = 12_000) -> String {
    guard text.count > limit else { return text }
    return "…\n" + text.suffix(limit)
  }
}

struct ToolRow: View {
  let block: ToolBlock
  var key: String
  @Environment(ConversationStore.self) private var store: ConversationStore?

  private var renderer: ToolRenderer? { ToolRenderers.renderer(block.name) }

  var body: some View {
    let status: TraceStatus = block.running ? .running : block.isError ? .error : .normal
    let showImages = renderer.map(\.showImages) ?? true
    VStack(alignment: .leading, spacing: 8) {
      TraceRow(key: key, status: status) {
        header
      } content: {
        ToolBody(block: block)
      }
      if showImages, let images = block.images, !images.isEmpty {
        ToolResultImages(images: images)
      }
    }
    .accessibilityElement(children: .combine)
    .accessibilityLabel("\(title): \(spokenSummary)\(ToolDuration.spokenSuffix(block))")
    .accessibilityValue(block.running ? "Running" : block.isError ? "Failed" : "Done")
  }

  private var title: String { renderer?.label?(block) ?? ToolText.displayName(block.name) }

  private var summary: String { renderer?.summary?(block) ?? ToolText.summary(block) }

  private var spokenSummary: String { renderer?.spoken?(block, store) ?? summary }

  private var header: some View {
    HStack(spacing: 8) {
      Text(title)
        .fontWeight(.medium)
        .lineLimit(1)
        .fixedSize()
        .modifier(Shimmer(active: block.running))
      if let summaryView = renderer?.summaryView {
        summaryView(block)
      } else {
        defaultSummary
      }
    }
  }

  @ViewBuilder private var defaultSummary: some View {
    let stats = block.name == "edit" && !block.running ? ToolText.diffStats(ToolText.patch(block)) : nil
    summaryText(summary, file: ToolText.filePath(block))
      .lineLimit(1)
      .truncationMode(.tail)
      .monospacedDigit()
    if let stats, stats.added + stats.removed > 0 {
      HStack(spacing: 8) {
        Text("+\(stats.added)").foregroundStyle(.green)
        Text("−\(stats.removed)").foregroundStyle(.red)
      }
      .font(.system(.subheadline, design: .monospaced))
      .fixedSize()
      .accessibilityLabel("\(stats.added) lines added, \(stats.removed) lines removed")
    }
    if let span = ToolDuration.span(block) {
      Elapsed(start: span.start, end: span.end, title: ToolDuration.title(block))
    }
  }

  private func summaryText(_ summary: String, file: String?) -> Text {
    guard let file, summary.hasPrefix(file) else { return Text(summary) }
    let rest = summary.dropFirst(file.count)
    let end = rest.firstIndex(of: " ") ?? rest.endIndex
    let fileText = file + rest[rest.startIndex..<end]
    let link = Text(fileText).foregroundStyle(Color.primary.opacity(0.85)).underline(color: .secondary.opacity(0.5))
    return Text("\(link)\(String(rest[end...]))")
  }
}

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

enum TimeText {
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

  static func clock(_ ms: Double) -> String {
    Date(timeIntervalSince1970: ms / 1000).formatted(date: .omitted, time: .standard)
  }

  static func span(_ start: Double, _ end: Double?) -> String {
    guard let end else { return "Started \(clock(start))" }
    return "Started \(clock(start)) · Ended \(clock(end))"
  }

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

enum ToolDuration {
  static func span(_ block: ToolBlock) -> (start: Double, end: Double?)? {
    guard let start = block.callStartedAt ?? block.startedAt else { return nil }
    let end = block.running ? nil : block.endedAt
    guard block.running || end != nil else { return nil }
    return (start, end)
  }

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

  @MainActor
  static func spokenSuffix(_ block: ToolBlock) -> String {
    guard let span = span(block) else { return "" }
    let ms = (span.end ?? Date.now.timeIntervalSince1970 * 1000) - span.start
    return span.end == nil ? ", running for \(TimeText.spoken(ms))" : ", took \(TimeText.spoken(ms))"
  }
}

private struct RunningDuration: View {
  let start: Double
  @State private var clock = SecondClock.shared

  var body: some View {
    Text(TimeText.format(clock.now * 1000 - start))
      .onAppear { clock.retain() }
      .onDisappear { clock.release() }
  }
}

@MainActor
@Observable
final class SecondClock {
  static let shared = SecondClock()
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

struct ToolBody: View {
  let block: ToolBlock

  var body: some View {
    if let body = ToolRenderers.renderer(block.name)?.body {
      body(block)
    } else {
      DefaultToolBody(block: block)
    }
  }
}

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
  func boxed() -> some View {
    CappedBox(padding: 12) { self }
  }
}

struct CappedBox<Content: View>: View {
  var padding: CGFloat = 0
  var maxHeight: CGFloat = 384
  @ViewBuilder let content: () -> Content

  var body: some View {
    CappedHeight(maxHeight: maxHeight) {
      ScrollView(.vertical) {
        content().padding(padding)
      }
      .defaultScrollAnchor(.topLeading)
      .scrollBounceBehavior(.basedOnSize)
    }
    .background(Color(.systemBackground).opacity(0.8), in: .rect(cornerRadius: 10))
    .overlay(RoundedRectangle(cornerRadius: 10).stroke(Color(.separator), lineWidth: 0.5))
  }
}

struct CappedHeight: Layout {
  let maxHeight: CGFloat

  func sizeThatFits(proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) -> CGSize {
    guard let scroll = subviews.first else { return .zero }
    let ideal = scroll.sizeThatFits(ProposedViewSize(width: proposal.width, height: nil))
    return CGSize(width: proposal.width ?? ideal.width, height: min(max(ideal.height, 1), maxHeight))
  }

  func placeSubviews(in bounds: CGRect, proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) {
    subviews.first?.place(at: bounds.origin, proposal: ProposedViewSize(width: bounds.width, height: bounds.height))
  }
}

struct TerminalBox: View {
  let text: String
  let isError: Bool

  var body: some View {
    CappedBox(padding: 12) {
      PlainOutput(text: text, isError: isError)
    }
  }
}

struct DiffText: View {
  let patch: String

  var body: some View {
    VStack(alignment: .leading, spacing: 0) {
      let diff = ChatDiffMarks(patch)
      ForEach(Array(diff.lines.enumerated()), id: \.offset) { index, line in
        Text(diff[index])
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

struct OpenAgentPathAction {
  var run: (String) -> Void = { _ in }
  func callAsFunction(_ path: String) { run(path) }
}

extension EnvironmentValues {
  @Entry var openAgentPath = OpenAgentPathAction()
}
