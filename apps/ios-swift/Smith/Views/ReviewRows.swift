import SwiftUI

/// Match removed and inserted lines by position within a change, never
/// across a context line or hunk. Both layouts use the same word pairs.
nonisolated struct ReviewRow: Identifiable {
  let row: DiffRow
  var other: DiffLine?
  var id: String { row.id }

  static func layout(_ rows: [DiffRow], split: Bool) -> [ReviewRow] {
    var result: [ReviewRow] = []
    var removed: [DiffLine] = []
    var added: [DiffLine] = []
    func flush() {
      for (i, line) in removed.enumerated() {
        result.append(Self(row: .line(line), other: i < added.count ? added[i] : nil))
      }
      for (i, line) in added.enumerated() where !split || i >= removed.count {
        result.append(Self(row: .line(line), other: i < removed.count ? removed[i] : nil))
      }
      removed.removeAll(keepingCapacity: true)
      added.removeAll(keepingCapacity: true)
    }
    for row in rows {
      switch row {
      case .line(let line) where line.kind == .removed:
        if !added.isEmpty { flush() }
        removed.append(line)
      case .line(let line) where line.kind == .added:
        added.append(line)
      default:
        if !added.isEmpty || !removed.isEmpty { flush() }
        result.append(Self(row: row))
      }
    }
    flush()
    return result
  }

  func matches(_ query: String, split: Bool) -> Bool {
    guard case .line(let line) = row else { return false }
    if query.first == ":", let number = Int(query.dropFirst()) {
      return line.new == number || (split && line.new == nil && other?.new == number)
    }
    return line.text.localizedCaseInsensitiveContains(query)
      || (split && line.new == nil && other?.text.localizedCaseInsensitiveContains(query) == true)
  }
}

nonisolated enum WordChanges {
  /// Offsets in Characters, not UTF-16. Limit the quadratic worst case of
  /// CollectionDifference on generated code. The line tint always remains.
  static func ranges(_ text: String, against other: String) -> [Range<Int>] {
    guard text != other, text.utf8.count <= 4096, other.utf8.count <= 4096 else { return [] }
    func words(_ line: String) -> [Substring] {
      line.matches(of: /\w+|\s+|./).map(\.output)
    }
    let current = words(text)
    let previous = words(other)
    guard current.count * previous.count <= 65_536 else { return [] }
    var changed: Set<Int> = []
    for case .insert(let index, _, _) in current.difference(from: previous).insertions { changed.insert(index) }
    var start = 0
    var result: [Range<Int>] = []
    for (index, word) in current.enumerated() {
      let end = start + word.count
      if changed.contains(index) { result.append(start..<end) }
      start = end
    }
    return result
  }
}

struct ReviewLine: View {
  let line: DiffLine
  let other: DiffLine?
  let path: String
  let revision: String
  let gutter: CGFloat
  let marker: CGFloat
  let split: Bool
  let left: Bool
  @Environment(ConversationStore.self) private var store: ConversationStore?
  @Environment(\.addSourceComment) private var add
  @State private var comment: SourceComment?

  private var number: Int { (left ? line.old : line.new) ?? line.old ?? line.new ?? 0 }
  private var accent: Color {
    switch line.kind {
    case .added: .green
    case .removed: .red
    case .context: .clear
    }
  }

  private var code: AttributedString {
    let text = DiffView.shown(line.text)
    var value = CodeTheme.attributed(SyntaxHighlighter.tokens(text, language: FilePaths.ext(path)))
    if let other, line.kind != .context, value.characters.count == text.count {
      for range in WordChanges.ranges(text, against: DiffView.shown(other.text)) {
        let start = value.characters.index(value.startIndex, offsetBy: range.lowerBound)
        let end = value.characters.index(start, offsetBy: range.count)
        value[start..<end].backgroundColor = accent.opacity(0.32)
      }
    }
    return value
  }

  var body: some View {
    HStack(alignment: .firstTextBaseline, spacing: 0) {
      HStack(spacing: 0) {
        if !split || left { digits(line.old) }
        if !split || !left { digits(line.new) }
        Text(line.kind == .added ? "+" : line.kind == .removed ? "−" : " ")
          .frame(width: marker).foregroundStyle(accent)
      }
      .contentShape(.rect)
      .onTapGesture { if add != nil || store != nil { begin() } }
      Text(code).fixedSize(horizontal: !split, vertical: true)
    }
    .padding(.vertical, 2)
    .frame(maxWidth: .infinity, alignment: .leading)
    .background(accent.opacity(0.16))
    .contentShape(.rect)
    .contextMenu {
      if add != nil || store != nil {
        Button("Comment on Line", icon: .edit) { begin() }
      }
      if let store {
        Button("Open File", icon: .file) { store.fileToShow = FileTarget(path: path, line: number) }
      }
      Button("Copy Line", icon: .copy) { UIPasteboard.general.string = line.text }
      Button("Copy Reference", icon: .copy) { UIPasteboard.general.string = "\(path):L\(number)" }
    }
    .sheet(item: $comment) { SourceCommentSheet(comment: $0) }
    .accessibilityElement(children: .ignore)
    .accessibilityLabel(label)
  }

  private func digits(_ value: Int?) -> some View {
    Text(value.map(String.init) ?? "").foregroundStyle(.secondary).frame(width: gutter, alignment: .trailing)
  }

  private func begin() {
    comment = SourceComment(path: path, start: number, end: number, snippet: line.text,
      revision: revision, removed: left || line.kind == .removed)
  }

  private var label: String {
    let text = line.text.trimmingCharacters(in: .whitespaces)
    switch line.kind {
    case .added: return "Added, line \(number): \(text)"
    case .removed: return "Removed, line \(number): \(text)"
    case .context: return "Line \(number): \(text)"
    }
  }
}

struct BranchPullRequestAction {
  let hub: GitHubRuns
  let create: () -> Void
}

extension EnvironmentValues {
  @Entry var branchPullRequest: BranchPullRequestAction? = nil
}

/// Match ChangesPrCard: never offer creation on an open or merged PR,
/// or while the branch lookup is unavailable.
extension BranchPullRequestAction {
  private struct Summary: Decodable { let state: String }
  private struct Response: Decodable { let prs: [String: Summary?] }

  @MainActor func canCreate(branch: String) async -> Bool {
    do {
      let data: Response = try await hub.work.get("branch-prs", query: [("branches", branch)])
      let summary = data.prs[branch] ?? nil
      return summary == nil || summary?.state == "CLOSED"
    } catch {
      return false
    }
  }
}
