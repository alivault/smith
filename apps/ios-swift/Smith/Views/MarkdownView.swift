import SwiftUI

/// Markdown with native Text views, so selection, Dynamic Type, and dark
/// mode stay native.
struct MarkdownView: View {
  let text: String

  var body: some View {
    #if DEBUG
      let blocks = Perf.time("parse") { MarkdownBlock.blocks(text) }
    #else
      let blocks = MarkdownBlock.blocks(text)
    #endif
    VStack(alignment: .leading, spacing: 10) {
      ForEach(Array(blocks.enumerated()), id: \.offset) { _, block in
        MarkdownBlockView(block: block).equatable()
      }
    }
    .frame(maxWidth: .infinity, alignment: .leading)
  }
}

/// One block. Equatable: while a reply streams, only its last block
/// changes, and SwiftUI skips the others.
private struct MarkdownBlockView: View, Equatable {
  let block: MarkdownBlock

  var body: some View {
    #if DEBUG
      let _ = Perf.count("blockBody")
    #endif
    view(for: block)
  }

  @ViewBuilder
  private func view(for block: MarkdownBlock) -> some View {
    switch block {
    case .heading(let level, let text):
      Text(MarkdownBlock.inline(text))
        .font(level == 1 ? .title2.bold() : level == 2 ? .title3.bold() : .headline)
        .padding(.top, 4)
        .accessibilityAddTraits(.isHeader)
    case .paragraph(let text):
      Text(MarkdownBlock.inline(text))
        .fixedSize(horizontal: false, vertical: true)
    case .code(let language, let code):
      CodeBlockView(language: language, code: code)
    case .listItem(_, let marker, let depth, let text):
      HStack(alignment: .firstTextBaseline, spacing: 6) {
        Text(marker)
          .foregroundStyle(.secondary)
          .monospacedDigit()
          .frame(minWidth: 14, alignment: .trailing)
        Text(MarkdownBlock.inline(text))
          .fixedSize(horizontal: false, vertical: true)
      }
      .padding(.leading, CGFloat(depth) * 16)
    case .quote(let text):
      Text(MarkdownBlock.inline(text))
        .foregroundStyle(.secondary)
        .padding(.leading, 12)
        .overlay(alignment: .leading) {
          RoundedRectangle(cornerRadius: 1.5)
            .fill(.tertiary)
            .frame(width: 3)
        }
    case .table(let header, let rows):
      TableView(header: header, rows: rows)
    case .rule:
      Divider()
    case .image(let alt, let url):
      MarkdownImage(alt: alt, path: url)
    }
  }
}

/// An image of the markdown: fitted, at most 260 pt high; a tap opens it.
private struct MarkdownImage: View {
  @Environment(Lightbox.self) private var lightbox: Lightbox?
  let alt: String
  let path: String

  var body: some View {
    let url = lightbox?.resolve(path) ?? URL(string: path)
    RemoteImage(url: url, fill: false) { failed in
      if failed {
        Label(alt.isEmpty ? "Image" : alt, icon: .image)
          .foregroundStyle(.secondary)
      } else {
        Color(.secondarySystemBackground).frame(height: 160)
      }
    }
    .frame(maxHeight: 260, alignment: .leading)
    .clipShape(.rect(cornerRadius: 10))
    .lightboxSource(url, label: alt.isEmpty ? "Image" : alt)
  }
}

private struct TableView: View {
  let header: [String]
  let rows: [[String]]

  var body: some View {
    ScrollView(.horizontal, showsIndicators: false) {
      Grid(alignment: .leading, horizontalSpacing: 16, verticalSpacing: 8) {
        GridRow {
          ForEach(Array(header.enumerated()), id: \.offset) { _, cell in
            Text(MarkdownBlock.inline(cell)).bold()
          }
        }
        Divider()
        ForEach(Array(rows.enumerated()), id: \.offset) { _, row in
          GridRow {
            ForEach(Array(row.enumerated()), id: \.offset) { _, cell in
              Text(MarkdownBlock.inline(cell))
            }
          }
        }
      }
      .font(.subheadline)
      .padding(12)
    }
    .background(Color(.secondarySystemBackground), in: .rect(cornerRadius: 12))
  }
}
