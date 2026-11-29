import SwiftUI

/// Markdown with native Text views, so selection, Dynamic Type, and dark
/// mode stay native.
struct MarkdownView: View {
  let text: String

  var body: some View {
    let blocks = MarkdownBlock.parse(text)
    VStack(alignment: .leading, spacing: 10) {
      ForEach(Array(blocks.enumerated()), id: \.offset) { _, block in
        view(for: block)
      }
    }
    .frame(maxWidth: .infinity, alignment: .leading)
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
    }
  }
}

struct CodeBlockView: View {
  let language: String
  let code: String
  @State private var copied = 0

  var body: some View {
    VStack(alignment: .leading, spacing: 0) {
      HStack {
        Text(language.isEmpty ? "code" : language)
          .font(.caption.weight(.medium))
          .foregroundStyle(.secondary)
        Spacer()
        Button {
          UIPasteboard.general.string = code
          copied += 1
        } label: {
          Image(systemName: "doc.on.doc")
            .font(.caption)
        }
        .buttonStyle(.borderless)
        .accessibilityLabel("Copy Code")
      }
      .padding(.horizontal, 12)
      .padding(.top, 8)
      ScrollView(.horizontal, showsIndicators: false) {
        Text(code)
          .font(.system(.footnote, design: .monospaced))
          .textSelection(.enabled)
          .fixedSize(horizontal: true, vertical: true)
          .padding(12)
      }
    }
    .background(Color(.secondarySystemBackground), in: .rect(cornerRadius: 12))
    .sensoryFeedback(.success, trigger: copied)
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
