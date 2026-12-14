import SwiftUI
import WebKit

/// A `show` call, as the web's `ShowCard`
/// (`features/smith/tool-renderers/show.tsx`): a box with the title, and
/// the content by its kind: a Mermaid diagram, a chart, a table, HTML,
/// Markdown, an image, or a diff. While the call runs, "Preparing chart…";
/// a failed call shows its output in red.
struct ShowCard: View {
  let block: ToolBlock

  private var details: [String: JSONValue]? { block.details?.asObject }
  private var kind: String? { details?["kind"]?.string }
  private var title: String? { details?["title"]?.string ?? ToolText.args(block)?["title"]?.string }

  var body: some View {
    VStack(alignment: .leading, spacing: 8) {
      if let title, !title.isEmpty {
        Text(title).fontWeight(.medium).accessibilityAddTraits(.isHeader)
      }
      if block.running {
        HStack(spacing: 8) {
          SmithSpinner(size: .xs, label: "Preparing")
          Text("Preparing \(ToolText.args(block)?["kind"]?.string ?? "output")…")
        }
        .font(.caption)
        .foregroundStyle(.secondary)
      } else if block.isError || kind == nil {
        Text(block.output.isEmpty ? "Nothing to show." : block.output)
          .font(.caption.monospaced())
          .foregroundStyle(.red)
          .textSelection(.enabled)
          .frame(maxWidth: .infinity, alignment: .leading)
      } else {
        content
      }
    }
    .font(.subheadline)
    .padding(12)
    .frame(maxWidth: .infinity, alignment: .leading)
    .background(Color(.secondarySystemBackground).opacity(0.35), in: .rect(cornerRadius: 12))
    .overlay(RoundedRectangle(cornerRadius: 12).strokeBorder(Color(.separator)))
    .accessibilityElement(children: .contain)
  }

  @ViewBuilder private var content: some View {
    let data = details?["data"]
    switch kind {
    case "mermaid":
      DiagramView(kind: .mermaid, source: data?.string ?? "", label: title ?? "Diagram")
    case "chart":
      DiagramView(kind: .chart, source: data.map(Self.json) ?? "{}", label: title ?? "Chart")
    case "table":
      ShowTable(data: data)
    case "html":
      ShowHTML(html: data?.string ?? "", title: title)
    case "markdown":
      MarkdownView(text: data?.string ?? "")
    case "image":
      ShowImageView(path: data?.string ?? "", title: title)
    case "diff":
      PatchView(patch: data?.string ?? "")
    default:
      EmptyView()
    }
  }

  /// A chart's spec as JSON text, for the diagram page.
  /// The keys sorted: the text is the diagram's cache key.
  static func json(_ value: JSONValue) -> String {
    let encoder = JSONEncoder()
    encoder.outputFormatting = .sortedKeys
    guard let data = try? encoder.encode(value) else { return "{}" }
    return String(decoding: data, as: UTF8.self)
  }
}

/// A table: a header that sorts by a column (a tap: up, a second: down),
/// numbers at the right, at most 448 pt high (the web's `max-h-[28rem]`).
private struct ShowTable: View {
  let data: JSONValue?
  @State private var sort: (column: Int, ascending: Bool)?

  private var columns: [String] { data?["columns"]?.array?.map { Self.text($0) } ?? [] }
  private var rows: [[JSONValue]] { data?["rows"]?.array?.compactMap(\.array) ?? [] }

  var body: some View {
    let rows = sorted
    CappedBox(maxHeight: 448) {
      ScrollView(.horizontal, showsIndicators: false) {
        Grid(alignment: .leading, horizontalSpacing: 0, verticalSpacing: 0) {
          GridRow {
            ForEach(Array(columns.enumerated()), id: \.offset) { index, column in
              Button {
                sort = sort?.column == index ? (index, !(sort?.ascending ?? true)) : (index, true)
              } label: {
                Text(column + (sort?.column == index ? (sort!.ascending ? " ▲" : " ▼") : ""))
                  .font(.caption.weight(.medium))
                  .foregroundStyle(.primary)
                  .fixedSize()
                  .padding(.horizontal, 8)
                  .frame(minHeight: 32, alignment: .leading)
              }
              .buttonStyle(.plain)
              .accessibilityValue(
                sort?.column == index ? (sort!.ascending ? "Sorted ascending" : "Sorted descending") : "")
              .accessibilityHint("Sorts by this column")
            }
          }
          .background(Color(.secondarySystemBackground))
          ForEach(Array(rows.enumerated()), id: \.offset) { _, row in
            Divider()
            GridRow {
              ForEach(Array(row.enumerated()), id: \.offset) { _, value in
                Text(Self.text(value))
                  .font(.caption)
                  .monospacedDigit()
                  .fixedSize()
                  .padding(.horizontal, 8)
                  .padding(.vertical, 6)
                  .gridColumnAlignment(value.number != nil ? .trailing : .leading)
              }
            }
          }
        }
        .textSelection(.enabled)
      }
    }
  }

  private var sorted: [[JSONValue]] {
    guard let sort else { return rows }
    return rows.sorted { left, right in
      let a = sort.column < left.count ? left[sort.column] : .null
      let b = sort.column < right.count ? right[sort.column] : .null
      let ordered: Bool
      if let x = a.number, let y = b.number {
        ordered = x < y
      } else {
        ordered = Self.text(a).localizedStandardCompare(Self.text(b)) == .orderedAscending
      }
      return sort.ascending ? ordered : !ordered && Self.text(a) != Self.text(b)
    }
  }

  static func text(_ value: JSONValue) -> String {
    switch value {
    case .null: ""
    case .bool(let flag): flag ? "true" : "false"
    case .number(let number): number.rounded() == number && abs(number) < 1e15 ? String(Int(number)) : String(number)
    case .string(let text): text
    default: ShowCard.json(value)
    }
  }
}

/// HTML that the agent made, in a web view 384 pt high (the web's `h-96`
/// iframe): scripts run, with no storage, and a link opens in Safari.
private struct ShowHTML: View {
  let html: String
  let title: String?

  var body: some View {
    HTMLFrame(html: html)
      .frame(height: 384)
      .clipShape(.rect(cornerRadius: 8))
      .overlay(RoundedRectangle(cornerRadius: 8).strokeBorder(Color(.separator)))
      .accessibilityLabel(title ?? "HTML preview")
  }
}

private struct HTMLFrame: UIViewRepresentable {
  let html: String

  func makeCoordinator() -> Coordinator { Coordinator() }

  func makeUIView(context: Context) -> WKWebView {
    let configuration = WKWebViewConfiguration()
    configuration.websiteDataStore = .nonPersistent()
    let view = WKWebView(frame: .zero, configuration: configuration)
    view.navigationDelegate = context.coordinator
    // The web's iframe is white, as a page with no style of its own.
    view.backgroundColor = .white
    view.loadHTMLString(Self.page(html), baseURL: nil)
    context.coordinator.html = html
    return view
  }

  func updateUIView(_ view: WKWebView, context: Context) {
    guard context.coordinator.html != html else { return }
    context.coordinator.html = html
    view.loadHTMLString(Self.page(html), baseURL: nil)
  }

  /// The page at the frame's width, as in the web's iframe (without a
  /// viewport tag, WebKit lays a page out 980 px wide and shrinks it).
  static func page(_ html: String) -> String {
    guard html.range(of: "name=\"viewport\"", options: .caseInsensitive) == nil,
      html.range(of: "name='viewport'", options: .caseInsensitive) == nil
    else { return html }
    return "<meta name=\"viewport\" content=\"width=device-width, initial-scale=1\">" + html
  }

  final class Coordinator: NSObject, WKNavigationDelegate {
    var html = ""

    func webView(
      _ webView: WKWebView, decidePolicyFor action: WKNavigationAction,
      decisionHandler: @escaping @MainActor (WKNavigationActionPolicy) -> Void
    ) {
      // The page itself loads; a link goes to Safari.
      if action.navigationType == .linkActivated, let url = action.request.url {
        UIApplication.shared.open(url)
        decisionHandler(.cancel)
      } else {
        decisionHandler(.allow)
      }
    }
  }
}
