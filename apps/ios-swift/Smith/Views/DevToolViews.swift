import SwiftUI

// The bodies of the web's dev tools (`features/smith/agent/dev-tools.tsx`)
// and of the browser's image results (`agent/browser.tsx`).

/// The colors of the web's results: emerald passed, amber pending.
enum ResultColor {
  static let passed = Color(
    uiColor: UIColor { traits in
      traits.userInterfaceStyle == .dark
        ? UIColor(red: 0.20, green: 0.83, blue: 0.60, alpha: 1) : UIColor(red: 0.02, green: 0.59, blue: 0.41, alpha: 1)
    })
  static let pending = Color(red: 0.96, green: 0.62, blue: 0.04)
}

/// A `run_tests` report: the counts as badges, the runner and the time,
/// the command, and each failure in a red box (or the end of the output
/// when the run failed with no failure listed).
struct RunTestsBody: View {
  let block: ToolBlock

  var body: some View {
    let report = ToolSummaries.details(block)
    if report["passed"] == nil {
      PlainText(text: block.output)
    } else {
      let failed = Int(report["failed"]?.number ?? 0)
      let skipped = Int(report["skipped"]?.number ?? 0)
      let failures = report["failures"]?.array ?? []
      VStack(alignment: .leading, spacing: 12) {
        FlowLayout(spacing: 6) {
          Badge(text: "\(ToolSummaries.jsText(report["passed"])) passed", color: ResultColor.passed)
          Badge(text: "\(failed) failed", color: failed > 0 ? .red : .primary)
          if skipped > 0 { Badge(text: "\(skipped) skipped", color: .primary) }
          Text(
            "\(report["runner"]?.string ?? "") · \(String(format: "%.1f", (report["durationMs"]?.number ?? 0) / 1000))s"
          )
          .font(.caption)
          .foregroundStyle(.secondary)
        }
        Text("$ \(report["command"]?.string ?? "")")
          .font(.caption.monospaced())
          .foregroundStyle(.secondary)
          .lineLimit(1)
          .truncationMode(.tail)
        if !failures.isEmpty {
          VStack(alignment: .leading, spacing: 8) {
            ForEach(Array(failures.enumerated()), id: \.offset) { _, failure in
              FailureBox(failure: failure)
            }
          }
        } else if report["exitCode"]?.number != 0, let tail = report["outputTail"]?.string, !tail.isEmpty {
          CappedBox(padding: 8, maxHeight: 256) {
            Text(tail).font(.system(size: 11, design: .monospaced)).frame(maxWidth: .infinity, alignment: .leading)
          }
        }
      }
      .font(.subheadline)
    }
  }

  private struct FailureBox: View {
    let failure: JSONValue

    var body: some View {
      VStack(alignment: .leading, spacing: 2) {
        HStack(spacing: 6) {
          Image(icon: .failed).foregroundStyle(.red).font(.caption).accessibilityHidden(true)
          Text(failure["name"]?.string ?? "")
            .font(.caption.weight(.medium))
            .foregroundStyle(.primary)
            .lineLimit(1)
            .truncationMode(.middle)
        }
        if let file = failure["file"]?.string {
          let line = failure["line"]?.number.map { ":\(Int($0))" } ?? ""
          Text(file + line).font(.caption).foregroundStyle(.secondary)
        }
        if let message = failure["message"]?.string, !message.isEmpty {
          CappedBox(padding: 0, maxHeight: 192) {
            Text(message)
              .font(.system(size: 11, design: .monospaced))
              .foregroundStyle(.primary)
              .textSelection(.enabled)
              .frame(maxWidth: .infinity, alignment: .leading)
          }
          .padding(.top, 4)
        }
      }
      .padding(8)
      .frame(maxWidth: .infinity, alignment: .leading)
      .background(Color.red.opacity(0.05), in: .rect(cornerRadius: 6))
      .overlay(RoundedRectangle(cornerRadius: 6).strokeBorder(Color.red.opacity(0.3)))
      .accessibilityElement(children: .combine)
    }
  }
}

/// An outlined badge (the web's `Badge variant="outline"`).
private struct Badge: View {
  let text: String
  let color: Color

  var body: some View {
    Text(text)
      .font(.caption.weight(.medium))
      .foregroundStyle(color)
      .padding(.horizontal, 8)
      .padding(.vertical, 2)
      .overlay(Capsule().strokeBorder(Color(.separator)))
  }
}

/// `gh_checks`: each check with its state's icon, "workflow / name", and
/// "details" (its page, in Safari).
struct GHChecksBody: View {
  let block: ToolBlock
  @Environment(\.openURL) private var openURL

  var body: some View {
    if let checks = ToolSummaries.details(block)["checks"]?.array {
      VStack(alignment: .leading, spacing: 4) {
        ForEach(Array(checks.enumerated()), id: \.offset) { _, check in
          row(check)
        }
      }
    } else {
      PlainText(text: block.output)
    }
  }

  private func row(_ check: JSONValue) -> some View {
    let bucket = check["bucket"]?.string
    let name = (check["workflow"]?.string.map { "\($0) / " } ?? "") + (check["name"]?.string ?? "")
    let state =
      bucket == "pass" ? "Passed" : bucket == "fail" ? "Failed" : bucket == "cancel" ? "Cancelled" : "Pending"
    return HStack(spacing: 8) {
      Group {
        switch bucket {
        case "pass": Image(icon: .done).foregroundStyle(ResultColor.passed)
        case "fail", "cancel": Image(icon: .failed).foregroundStyle(.red)
        default: Image(icon: .active).foregroundStyle(ResultColor.pending)
        }
      }
      .font(.caption)
      .accessibilityHidden(true)
      Text(name).lineLimit(1).truncationMode(.tail).foregroundStyle(.primary)
      Spacer(minLength: 0)
      if let link = check["link"]?.string, let url = URL(string: link) {
        Button {
          openURL(url)
        } label: {
          // A 44 pt place to tap, with the row's height in the layout.
          Text("details")
            .padding(.vertical, 12)
            .padding(.horizontal, 8)
            .contentShape(.rect)
            .padding(.vertical, -12)
            .padding(.horizontal, -8)
        }
        .buttonStyle(.plain)
        .foregroundStyle(.secondary)
        .accessibilityLabel("Details of \(name)")
      }
    }
    .font(.caption)
    .frame(minHeight: 24)
    .accessibilityElement(children: .combine)
    .accessibilityValue(state)
  }
}

/// The web's `ImageResult`: the call's output as plain text (the header
/// shows the result's images), or the image of the details.
struct ImageResultBody: View {
  let block: ToolBlock

  var body: some View {
    let data = ToolSummaries.details(block)["data"]?.string
    if let data, block.images?.isEmpty ?? true {
      ShowImageView(path: data, title: ToolSummaries.details(block)["title"]?.string)
    } else {
      PlainText(text: block.output)
    }
  }
}

/// Output as the web's `<pre class="text-xs whitespace-pre-wrap">`.
struct PlainText: View {
  let text: String

  var body: some View {
    Text(ToolText.clip(text))
      .font(.caption.monospaced())
      .foregroundStyle(.primary)
      .textSelection(.enabled)
      .frame(maxWidth: .infinity, alignment: .leading)
  }
}

/// The images of a tool's result, as the web's `ToolResultImages`: each at
/// its own shape, at most 256 pt high, with a border; a tap opens the
/// viewer. An image that is not loaded yet keeps a place of 160 pt, so
/// it changes the row's height one time, when it loads.
struct ToolResultImages: View {
  @Environment(ConversationStore.self) private var store
  let images: [ConversationImage]

  var body: some View {
    FlowLayout(spacing: 12) {
      ForEach(images, id: \.url) { image in
        ResultImage(url: store.client.resource(image.url))
      }
    }
    .padding(.top, 4)
  }

  private struct ResultImage: View {
    let url: URL?
    @Environment(\.colorScheme) private var colorScheme
    @State private var size: CGSize?

    var body: some View {
      let known =
        size ?? url.flatMap { ImageCache.cached($0, dark: colorScheme == .dark)?.size ?? ImageSizes.shared.size($0) }
      RemoteImage(url: url, fill: false) { failed in
        Color(.secondarySystemBackground).overlay {
          if failed { Image(icon: .imageError).foregroundStyle(.secondary) }
        }
      }
      .frame(width: fitted(known).width, height: fitted(known).height)
      .clipShape(.rect(cornerRadius: 8))
      .overlay(RoundedRectangle(cornerRadius: 8).strokeBorder(Color(.separator)))
      .lightboxSource(url, label: "Tool result")
      .task(id: url) {
        guard size == nil, let url, let image = try? await ImageCache.load(url, dark: colorScheme == .dark) else {
          return
        }
        size = image.size
        ImageSizes.shared.remember(image.size, for: url)
      }
    }

    /// The image's size, at most 256 pt high and 320 pt wide.
    private func fitted(_ size: CGSize?) -> CGSize {
      guard let size, size.width > 0, size.height > 0 else { return CGSize(width: 240, height: 160) }
      let scale = min(1, 256 / size.height, 320 / size.width)
      return CGSize(width: (size.width * scale).rounded(), height: (size.height * scale).rounded())
    }
  }
}

/// The sizes of the result images that the app loaded, kept in Caches:
/// an image that is not in memory (a new launch) keeps its final place
/// while it loads, so the list measures the row's height once.
@MainActor
final class ImageSizes {
  static let shared = ImageSizes()
  private var sizes: [String: [Double]]
  private var saving: Task<Void, Never>?
  private let file = FileManager.default.urls(for: .cachesDirectory, in: .userDomainMask).first?
    .appendingPathComponent("image-sizes.json")

  private init() {
    sizes = file.flatMap { try? Data(contentsOf: $0) }.flatMap { try? JSONDecoder().decode([String: [Double]].self, from: $0) } ?? [:]
  }

  func size(_ url: URL) -> CGSize? {
    guard let pair = sizes[url.absoluteString], pair.count == 2 else { return nil }
    return CGSize(width: pair[0], height: pair[1])
  }

  func remember(_ size: CGSize, for url: URL) {
    let pair = [Double(size.width), Double(size.height)]
    guard sizes[url.absoluteString] != pair else { return }
    sizes[url.absoluteString] = pair
    // At most 2,000: the oldest go first (any of them, as a dictionary).
    while sizes.count > 2000, let key = sizes.keys.first { sizes[key] = nil }
    saving?.cancel()
    saving = Task { [sizes, file] in
      try? await Task.sleep(for: .seconds(1))
      guard !Task.isCancelled, let file, let data = try? JSONEncoder().encode(sizes) else { return }
      try? data.write(to: file, options: .atomic)
    }
  }
}

/// An image that the server saved (a path on its machine), at most 384 pt
/// high, as the web's `ImageView`; a tap opens the viewer.
struct ShowImageView: View {
  @Environment(ConversationStore.self) private var store
  let path: String
  let title: String?

  var body: some View {
    let url = store.client.resource(path)
    RemoteImage(url: url, fill: false) { failed in
      Color(.secondarySystemBackground).overlay {
        if failed { Image(icon: .imageError).foregroundStyle(.secondary) }
      }
    }
    .frame(maxWidth: .infinity, alignment: .leading)
    .frame(height: 384)
    .clipShape(.rect(cornerRadius: 8))
    .lightboxSource(url, label: title ?? "Image")
  }
}

/// Views in rows that wrap, left to right (the web's `flex flex-wrap`).
struct FlowLayout: Layout {
  var spacing: CGFloat = 8

  func sizeThatFits(proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) -> CGSize {
    let rows = rows(width: proposal.width ?? .infinity, subviews: subviews)
    let width = rows.map { $0.width }.max() ?? 0
    let height = rows.reduce(0) { $0 + $1.height } + spacing * CGFloat(max(0, rows.count - 1))
    return CGSize(width: proposal.width ?? width, height: height)
  }

  func placeSubviews(in bounds: CGRect, proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) {
    var y = bounds.minY
    for row in rows(width: bounds.width, subviews: subviews) {
      var x = bounds.minX
      for index in row.indices {
        let size = subviews[index].sizeThatFits(.unspecified)
        subviews[index].place(
          at: CGPoint(x: x, y: y + (row.height - size.height) / 2), proposal: ProposedViewSize(size))
        x += size.width + spacing
      }
      y += row.height + spacing
    }
  }

  private struct Row {
    var indices: [Int] = []
    var width: CGFloat = 0
    var height: CGFloat = 0
  }

  private func rows(width: CGFloat, subviews: Subviews) -> [Row] {
    var rows: [Row] = []
    var row = Row()
    for index in subviews.indices {
      let size = subviews[index].sizeThatFits(.unspecified)
      if !row.indices.isEmpty && row.width + spacing + size.width > width {
        rows.append(row)
        row = Row()
      }
      row.width += (row.indices.isEmpty ? 0 : spacing) + min(size.width, width)
      row.height = max(row.height, size.height)
      row.indices.append(index)
    }
    if !row.indices.isEmpty { rows.append(row) }
    return rows
  }
}

// MARK: - Patches

/// A unified patch as the web's `DiffView` (`@pierre/diffs`' `FileDiff`,
/// unified, lines wrapped): for each file, its name and its counts, then
/// the lines with their numbers, green and red. Text that is not a patch
/// shows as it is, in a box. (The web also marks the changed words in a
/// line; this view does not.)
struct PatchView: View {
  let patch: String

  struct Line: Hashable {
    enum Kind { case context, added, removed, hunk }
    var kind: Kind
    var number: Int?
    var text: String
  }

  struct File: Hashable {
    var name: String
    var lines: [Line] = []
    var added = 0
    var removed = 0
  }

  /// The files of a patch; empty when the text is not one.
  static func files(_ patch: String) -> [File] {
    var files: [File] = []
    var old = 0
    var new = 0
    var inHunk = false
    func name(_ line: Substring, prefix: String) -> String {
      let path = line.dropFirst(4).split(separator: "\t").first.map(String.init) ?? ""
      return path.hasPrefix(prefix) ? String(path.dropFirst(2)) : path
    }
    for line in patch.split(separator: "\n", omittingEmptySubsequences: false) {
      if line.hasPrefix("diff --git ") {
        let parts = line.split(separator: " ")
        let path = parts.last.map { $0.hasPrefix("b/") ? String($0.dropFirst(2)) : String($0) } ?? ""
        files.append(File(name: path))
        inHunk = false
      } else if line.hasPrefix("--- ") && !inHunk {
        if files.isEmpty { files.append(File(name: name(line, prefix: "a/"))) }
      } else if line.hasPrefix("+++ ") && !inHunk {
        let path = name(line, prefix: "b/")
        if path != "/dev/null", !files.isEmpty { files[files.count - 1].name = path }
      } else if let match = line.firstMatch(of: #/^@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@(.*)$/#) {
        if files.isEmpty { files.append(File(name: "")) }
        old = Int(match.1) ?? 0
        new = Int(match.2) ?? 0
        inHunk = true
        if files[files.count - 1].lines.contains(where: { $0.kind != .hunk }) {
          files[files.count - 1].lines.append(Line(kind: .hunk, text: String(match.3).trimmingCharacters(in: .whitespaces)))
        }
      } else if inHunk, !files.isEmpty {
        if line.hasPrefix("+") {
          files[files.count - 1].lines.append(Line(kind: .added, number: new, text: String(line.dropFirst())))
          files[files.count - 1].added += 1
          new += 1
        } else if line.hasPrefix("-") {
          files[files.count - 1].lines.append(Line(kind: .removed, number: old, text: String(line.dropFirst())))
          files[files.count - 1].removed += 1
          old += 1
        } else if line.hasPrefix(" ") || line.isEmpty {
          files[files.count - 1].lines.append(Line(kind: .context, number: new, text: String(line.dropFirst())))
          old += 1
          new += 1
        }
      }
    }
    return files.filter { !$0.lines.isEmpty }
  }

  var body: some View {
    let files = Self.files(patch)
    if files.isEmpty {
      CappedBox(padding: 12) {
        Text(ToolText.clip(patch))
          .font(.caption.monospaced())
          .textSelection(.enabled)
          .frame(maxWidth: .infinity, alignment: .leading)
      }
    } else {
      VStack(alignment: .leading, spacing: 8) {
        ForEach(Array(files.enumerated()), id: \.offset) { _, file in
          FileBox(file: file)
        }
      }
    }
  }

  private struct FileBox: View {
    let file: File
    @ScaledMetric(relativeTo: .caption) private var fontSize: CGFloat = 12

    var body: some View {
      let digits = max(2, String(file.lines.compactMap(\.number).max() ?? 0).count)
      let font = UIFont.monospacedSystemFont(ofSize: fontSize, weight: .regular)
      let gutter = ceil(("0" as NSString).size(withAttributes: [.font: font]).width * CGFloat(digits)) + 12
      VStack(alignment: .leading, spacing: 0) {
        HStack(spacing: 6) {
          Image(icon: .textFile).foregroundStyle(.secondary).accessibilityHidden(true)
          Text(file.name).fontWeight(.medium).lineLimit(1).truncationMode(.middle)
          Spacer(minLength: 8)
          if file.removed > 0 { Text("-\(file.removed)").foregroundStyle(.red) }
          if file.added > 0 { Text("+\(file.added)").foregroundStyle(.green) }
        }
        .font(.caption)
        .padding(.horizontal, 10)
        .padding(.vertical, 8)
        .accessibilityElement(children: .combine)
        Divider()
        VStack(alignment: .leading, spacing: 0) {
          ForEach(Array(file.lines.enumerated()), id: \.offset) { _, line in
            row(line, gutter: gutter)
          }
        }
        .padding(.vertical, 4)
        .font(.system(size: fontSize, design: .monospaced))
        .textSelection(.enabled)
      }
      .background(Color(.systemBackground), in: .rect(cornerRadius: 8))
      .overlay(RoundedRectangle(cornerRadius: 8).strokeBorder(Color(.separator)))
      .clipShape(.rect(cornerRadius: 8))
    }

    @ViewBuilder private func row(_ line: Line, gutter: CGFloat) -> some View {
      if line.kind == .hunk {
        Text(line.text.isEmpty ? "⋯" : "⋯ \(line.text)")
          .foregroundStyle(.secondary)
          .frame(maxWidth: .infinity, alignment: .leading)
          .padding(.horizontal, 10)
          .padding(.vertical, 2)
          .background(Color(.secondarySystemBackground))
      } else {
        HStack(alignment: .firstTextBaseline, spacing: 0) {
          Text(line.number.map(String.init) ?? "")
            .foregroundStyle(.tertiary)
            .frame(width: gutter, alignment: .trailing)
            .padding(.trailing, 10)
          Text(line.text.isEmpty ? " " : line.text.replacingOccurrences(of: "\t", with: "    "))
            .frame(maxWidth: .infinity, alignment: .leading)
            .fixedSize(horizontal: false, vertical: true)
        }
        .padding(.vertical, 1)
        .padding(.trailing, 8)
        .background(background(line.kind))
        .overlay(alignment: .leading) {
          if line.kind != .context { Rectangle().fill(line.kind == .added ? Color.green : Color.red).frame(width: 2) }
        }
        .accessibilityElement(children: .ignore)
        .accessibilityLabel(label(line))
      }
    }

    private func background(_ kind: Line.Kind) -> Color {
      switch kind {
      case .added: Color.green.opacity(0.14)
      case .removed: Color.red.opacity(0.14)
      default: .clear
      }
    }

    private func label(_ line: Line) -> String {
      let number = line.number.map { "line \($0)" } ?? ""
      switch line.kind {
      case .added: return "Added, \(number): \(line.text)"
      case .removed: return "Removed, \(number): \(line.text)"
      default: return "\(number.capitalized): \(line.text)"
      }
    }
  }
}

/// `git_diff`: the patch, "The diff is cut." when the tool cut it, and Open
/// Changes (the Changes tab).
struct GitDiffBody: View {
  let block: ToolBlock
  @Environment(\.openChanges) private var openChanges

  var body: some View {
    let details = ToolSummaries.details(block)
    if let patch = details["patch"]?.string, !patch.isEmpty {
      VStack(alignment: .leading, spacing: 8) {
        PatchView(patch: patch)
        HStack(spacing: 8) {
          if details["truncated"]?.bool == true {
            Text("The diff is cut.").font(.caption).foregroundStyle(.secondary)
          }
          Button {
            openChanges("")
          } label: {
            Label("Open Changes", icon: .changes)
              .font(.footnote.weight(.medium))
              .frame(minHeight: 44)
              .contentShape(.rect)
          }
          .buttonStyle(.plain)
          .foregroundStyle(.secondary)
        }
      }
    } else {
      Text(block.output).font(.caption.monospaced()).foregroundStyle(.secondary).textSelection(.enabled)
    }
  }
}

extension EnvironmentValues {
  /// Show the conversation's Changes tab.
  @Entry var openChanges = OpenAgentPathAction()
}
