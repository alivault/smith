import SwiftUI

/// A Markdown table as on the web (Tailwind Typography `prose-sm`): no
/// card, a bold header with a stronger line under it, a thin line between
/// the rows, and cells at the top of their row.
///
/// The column widths work like the browser's automatic table layout
/// (`TableLayout`): the table fills the width, and the long columns wrap
/// while the short ones keep their width. Only when the columns cannot fit
/// with wrapping (many columns, or long words) does the table scroll
/// sideways, with a soft edge to show that it scrolls.
struct MarkdownTableView: View {
  let header: [String]
  let alignments: [MarkdownBlock.TableAlignment]
  let rows: [[String]]
  /// The rows to draw, when the list shows a giant table in several rows:
  /// the header is in the first part only, and every part has the whole
  /// table's column widths, so the columns line up.
  var slice: Range<Int>?

  @Environment(\.dynamicTypeSize) private var typeSize
  /// The space between two columns (2 × 1em in `prose-sm`).
  @ScaledMetric(relativeTo: .subheadline) private var gap: CGFloat = 20
  /// The space above and below the text of a row (0.67em).
  @ScaledMetric(relativeTo: .subheadline) private var padding: CGFloat = 10
  /// The narrowest a column gets before the table scrolls.
  @ScaledMetric(relativeTo: .subheadline) private var narrowest: CGFloat = 64

  @State private var copied = false

  var body: some View {
    VStack(alignment: .leading, spacing: 4) {
      if hasHeader { copyButton }
      grid
    }
  }

  private var copyButton: some View {
    Group {
      Button {
        MarkdownClipboard.copyTable(header: header, rows: rows)
        copied = true
      } label: {
        Label(copied ? "Copied" : "Copy Table", icon: copied ? .check : .copy).font(.caption)
      }
      .buttonStyle(.bordered)
      .sensoryFeedback(.success, trigger: copied)
      .task(id: copied) {
        guard copied else { return }
        try? await Task.sleep(for: .seconds(1.4))
        if !Task.isCancelled { copied = false }
      }
    }
  }

  private var grid: some View {
    ViewThatFits(in: .horizontal) {
      table(scrolls: false)
      TableScroller { table(scrolls: true) }
    }
    .font(.subheadline)
    // At the table's own top and bottom (the parts of a giant table touch).
    .padding(.top, hasHeader ? 4 : 0)
    .padding(.bottom, (slice?.upperBound ?? rows.count) == rows.count ? 4 : 0)
    .accessibilityRepresentation {
      // A row reads with its column headers: "PR: #1536. What it does: …".
      VStack {
        if hasHeader { Text("Table: \(header.map(Self.plain).joined(separator: ", "))") }
        ForEach(Array(shown.enumerated()), id: \.offset) { _, row in
          Text(Self.spoken(header: header, row: row))
        }
      }
    }
  }

  private var hasHeader: Bool { (slice?.lowerBound ?? 0) == 0 }
  private var shown: ArraySlice<[String]> { slice.map { rows[$0] } ?? rows[...] }

  private func table(scrolls: Bool) -> some View {
    let columns = header.count
    let identity = Self.identity(header: header, typeSize: typeSize)
    let shown = shown
    let hasHeader = hasHeader
    return TableLayout(
      columns: columns, alignments: alignments, gap: gap, padding: padding, narrowest: narrowest,
      scrolls: scrolls, identity: identity, hasHeader: hasHeader,
      fixed: slice == nil
        ? nil : TableWidths.of(header: header, rows: rows, typeSize: typeSize, narrowest: narrowest)
    ) {
      if hasHeader {
        ForEach(Array(header.enumerated()), id: \.offset) { column, cell in
          cellView(cell, column: column, header: true)
        }
      }
      ForEach(Array(shown.enumerated()), id: \.offset) { _, row in
        ForEach(Array(row.enumerated()), id: \.offset) { column, cell in
          cellView(cell, column: column, header: false)
        }
      }
      // The lines under the header and between the rows (none under the
      // last row, as on the web). A part without the header has a line at
      // its top: the part above has none under its last row.
      ForEach(0..<max(shown.count, 1), id: \.self) { index in
        Rectangle()
          .fill(Color.primary.opacity(index == 0 && hasHeader ? 0.28 : 0.13))
          .layoutValue(key: TableRole.self, value: .rule)
      }
    }
  }

  private func cellView(_ cell: String, column: Int, header: Bool) -> some View {
    let alignment = alignments.indices.contains(column) ? alignments[column] : .leading
    let text = Self.styled(cell, header: header)
    return Text(text)
      .fontWeight(header ? .semibold : nil)
      .foregroundStyle(header ? AnyShapeStyle(.primary) : AnyShapeStyle(Color.primary.opacity(0.8)))
      .multilineTextAlignment(alignment == .center ? .center : alignment == .trailing ? .trailing : .leading)
      // Numbers in a right-aligned column line up (tabular digits).
      .font(alignment == .trailing ? Font.subheadline.monospacedDigit() : .subheadline)
      .fixedSize(horizontal: false, vertical: true)
      .layoutValue(key: TableRole.self, value: .cell(word: Self.longestWord(text, header: header, typeSize: typeSize)))
  }

  /// The cell's inline Markdown, with the web's accents: bold text at full
  /// strength (the rest is muted), and links underlined.
  static func styled(_ cell: String, header: Bool) -> AttributedString {
    var text = MarkdownBlock.inline(cell)
    for run in text.runs {
      if run.link != nil {
        text[run.range].underlineStyle = .single
      }
      if !header, run.inlinePresentationIntent?.contains(.stronglyEmphasized) == true {
        text[run.range].foregroundColor = .primary
      }
    }
    return text
  }

  /// The width of the cell's longest word: a column is never narrower
  /// (the browser's min-content width).
  static func longestWord(_ text: AttributedString, header: Bool, typeSize: DynamicTypeSize) -> CGFloat {
    let traits = UITraitCollection(preferredContentSizeCategory: UIContentSizeCategory(typeSize))
    let size = UIFont.preferredFont(forTextStyle: .subheadline, compatibleWith: traits).pointSize
    var longest: CGFloat = 0
    for run in text.runs {
      let intent = run.inlinePresentationIntent ?? []
      let font: UIFont =
        intent.contains(.code)
        ? .monospacedSystemFont(ofSize: size, weight: .regular)
        : .systemFont(ofSize: size, weight: header || intent.contains(.stronglyEmphasized) ? .semibold : .regular)
      for word in String(text[run.range].characters).split(whereSeparator: \.isWhitespace) {
        longest = max(longest, ceil((String(word) as NSString).size(withAttributes: [.font: font]).width))
      }
    }
    return longest
  }

  /// A row for VoiceOver, with its column headers: "PR: #1536. What it
  /// does: …". The links of the cells stay links (the rotor finds them).
  static func spoken(header: [String], row: [String]) -> AttributedString {
    var text = AttributedString()
    for (index, (name, cell)) in zip(header, row).enumerated() {
      if index > 0 { text += AttributedString(". ") }
      text += AttributedString("\(plain(name)): ")
      var value = MarkdownBlock.inline(cell)
      for run in value.runs where run.inlinePresentationIntent != nil {
        value[run.range].inlinePresentationIntent = nil
      }
      text += value
    }
    return text
  }

  /// The plain text of a cell, for VoiceOver.
  static func plain(_ cell: String) -> String {
    String(MarkdownBlock.inline(cell).characters).replacingOccurrences(of: "\n", with: " ")
  }

  /// Which table this is, for the widths that `TableLayout` keeps.
  static func identity(header: [String], typeSize: DynamicTypeSize) -> Int {
    var hasher = Hasher()
    hasher.combine(header)
    hasher.combine(typeSize)
    return hasher.finalize()
  }
}

/// The natural and least widths of a whole table's columns, from its text
/// (for the parts of a giant table, which draw some rows each). Measured
/// as one line of the cell's text in its font; cached by table and text
/// size.
@MainActor enum TableWidths {
  private static var cache: [Int: (natural: [CGFloat], least: [CGFloat])] = [:]

  static func of(header: [String], rows: [[String]], typeSize: DynamicTypeSize, narrowest: CGFloat)
    -> (natural: [CGFloat], least: [CGFloat])
  {
    var hasher = Hasher()
    hasher.combine(header)
    hasher.combine(rows)
    hasher.combine(typeSize)
    hasher.combine(narrowest)
    let key = hasher.finalize()
    if let hit = cache[key] { return hit }
    let traits = UITraitCollection(preferredContentSizeCategory: UIContentSizeCategory(typeSize))
    let size = UIFont.preferredFont(forTextStyle: .subheadline, compatibleWith: traits).pointSize
    var natural = Array(repeating: CGFloat(0), count: header.count)
    var least = natural
    for (index, row) in ([header] + rows).enumerated() {
      let isHeader = index == 0
      let font = UIFont.systemFont(ofSize: size, weight: isHeader ? .semibold : .regular)
      for (column, cell) in row.enumerated() where column < header.count {
        // The cell's text without its Markdown marks: close enough for the
        // widths, and no inline parse of every cell.
        let plain = cell.filter { $0 != "*" && $0 != "`" && $0 != "_" } as NSString
        let width = ceil(plain.size(withAttributes: [.font: font]).width)
        var word: CGFloat = 0
        for part in (plain as String).split(whereSeparator: \.isWhitespace) {
          word = max(word, ceil((String(part) as NSString).size(withAttributes: [.font: font]).width))
        }
        natural[column] = max(natural[column], width)
        least[column] = max(least[column], min(width, max(word, narrowest)))
      }
    }
    if cache.count > 64 { cache.removeAll() }
    cache[key] = (natural, least)
    return (natural, least)
  }
}

/// What a subview of `TableLayout` is.
private enum TableRole: LayoutValueKey {
  case cell(word: CGFloat)
  case rule
  static let defaultValue = TableRole.cell(word: 0)
}

/// The browser's automatic table layout, simplified. A column's natural
/// width is its widest cell on one line; its least width is its longest
/// word (at least `narrowest`, at most its natural width).
///
/// - When the natural widths fit, each column gets its natural width, and
///   the extra space goes to the columns by their natural widths (the web's
///   table is 100% wide).
/// - Else a short column (at most a third of the width) keeps its natural
///   width, and each long column gets its least width plus a share of the
///   rest by how much more it needs (`natural - least`): it wraps. When the
///   short columns leave too little, every column gets its least width
///   plus such a share.
/// - With no width (the ideal size, for `ViewThatFits`), the layout reports
///   the least widths: the table fits when they do.
/// - In the sideways scroller, each column gets its natural width, at most
///   260 pt (but never less than its least width).
///
/// While a table streams, the natural and least widths only grow (the
/// cache keeps them for the same header and text size), so the columns do
/// not move about on each token.
private struct TableLayout: Layout {
  let columns: Int
  let alignments: [MarkdownBlock.TableAlignment]
  let gap: CGFloat
  let padding: CGFloat
  let narrowest: CGFloat
  let scrolls: Bool
  let identity: Int
  /// False for a part of a giant table after the first: no header row.
  var hasHeader = true
  /// The whole table's widths (a part of a giant table).
  var fixed: (natural: [CGFloat], least: [CGFloat])?

  struct Cache {
    var identity: Int
    var natural: [CGFloat]
    var least: [CGFloat]
  }

  func makeCache(subviews: Subviews) -> Cache {
    if let fixed { return Cache(identity: identity, natural: fixed.natural, least: fixed.least) }
    return measure(subviews, keeping: nil)
  }

  func updateCache(_ cache: inout Cache, subviews: Subviews) {
    if let fixed {
      cache = Cache(identity: identity, natural: fixed.natural, least: fixed.least)
      return
    }
    cache = measure(subviews, keeping: cache)
  }

  private func measure(_ subviews: Subviews, keeping old: Cache?) -> Cache {
    var natural = Array(repeating: CGFloat(0), count: columns)
    var least = natural
    var index = 0
    for subview in subviews {
      guard case .cell(let word) = subview[TableRole.self], columns > 0 else { continue }
      let column = index % columns
      index += 1
      let width = ceil(subview.sizeThatFits(.unspecified).width)
      natural[column] = max(natural[column], width)
      least[column] = max(least[column], min(width, max(word, narrowest)))
    }
    if let old, old.identity == identity, old.natural.count == columns {
      natural = zip(natural, old.natural).map { max($0, $1) }
      least = zip(least, old.least).map { max($0, $1) }
    }
    return Cache(identity: identity, natural: natural, least: least)
  }

  private func widths(_ width: CGFloat?, _ cache: Cache) -> [CGFloat] {
    if scrolls {
      return zip(cache.natural, cache.least).map { natural, least in max(least, min(natural, 260)) }
    }
    guard let width, width.isFinite else { return cache.least }
    let room = width - gap * CGFloat(max(columns - 1, 0))
    let natural = cache.natural.reduce(0, +)
    let least = cache.least.reduce(0, +)
    if room >= natural {
      guard natural > 0 else { return cache.natural }
      return cache.natural.map { $0 + ($0 / natural) * (room - natural) }
    }
    guard room > least, natural > least else { return cache.least }
    // A short column (at most a third of the room) keeps its natural
    // width; the long columns share the rest and wrap.
    let cap = room / 3
    let short = cache.natural.map { $0 <= cap }
    let kept = zip(cache.natural, short).reduce(0) { $0 + ($1.1 ? $1.0 : 0) }
    let longNatural = natural - kept
    let longLeast = zip(cache.least, short).reduce(0) { $0 + ($1.1 ? 0 : $1.0) }
    if short.contains(false), room - kept >= longLeast, longNatural > longLeast {
      let share = (room - kept - longLeast) / (longNatural - longLeast)
      return cache.natural.indices.map { index in
        short[index] ? cache.natural[index] : cache.least[index] + (cache.natural[index] - cache.least[index]) * share
      }
    }
    // Else every column gives up width by how much more than its least it
    // needs.
    let share = (room - least) / (natural - least)
    return zip(cache.natural, cache.least).map { natural, least in least + (natural - least) * share }
  }

  /// The heights of the rows (the header first), with their padding.
  private func heights(_ widths: [CGFloat], _ subviews: Subviews) -> [CGFloat] {
    var heights: [CGFloat] = []
    var index = 0
    for subview in subviews {
      guard case .cell = subview[TableRole.self], columns > 0 else { continue }
      let row = index / columns
      let column = index % columns
      index += 1
      let height = ceil(subview.sizeThatFits(ProposedViewSize(width: widths[column], height: nil)).height)
      let padded = height + (row == 0 && hasHeader ? padding : 2 * padding)
      if heights.count <= row { heights.append(padded) } else { heights[row] = max(heights[row], padded) }
    }
    return heights
  }

  func sizeThatFits(proposal: ProposedViewSize, subviews: Subviews, cache: inout Cache) -> CGSize {
    let widths = widths(proposal.width, cache)
    let width = widths.reduce(0, +) + gap * CGFloat(max(columns - 1, 0))
    return CGSize(width: width, height: heights(widths, subviews).reduce(0, +))
  }

  func placeSubviews(in bounds: CGRect, proposal: ProposedViewSize, subviews: Subviews, cache: inout Cache) {
    let widths = widths(bounds.width, cache)
    let heights = heights(widths, subviews)
    var lefts: [CGFloat] = []
    var x = bounds.minX
    for width in widths {
      lefts.append(x)
      x += width + gap
    }
    var tops: [CGFloat] = []
    var y = bounds.minY
    for height in heights {
      tops.append(y)
      y += height
    }
    var cell = 0
    var rule = 0
    for subview in subviews {
      switch subview[TableRole.self] {
      case .cell:
        guard columns > 0 else { continue }
        let row = cell / columns
        let column = cell % columns
        cell += 1
        guard heights.indices.contains(row) else { continue }
        let alignment = alignments.indices.contains(column) ? alignments[column] : .leading
        let left = lefts[column]
        let width = widths[column]
        let x: CGFloat
        let horizontal: HorizontalAlignment
        switch alignment {
        case .leading: (x, horizontal) = (left, .leading)
        case .center: (x, horizontal) = (left + width / 2, .center)
        case .trailing: (x, horizontal) = (left + width, .trailing)
        }
        // The header sits at the bottom of its row (as `th`), the cells at
        // the top of theirs.
        let header = row == 0 && hasHeader
        let y = header ? tops[row] + heights[row] - padding : tops[row] + padding
        let anchor = UnitPoint(
          x: horizontal == .leading ? 0 : horizontal == .center ? 0.5 : 1, y: header ? 1 : 0)
        subview.place(at: CGPoint(x: x, y: y), anchor: anchor, proposal: ProposedViewSize(width: width, height: nil))
      case .rule:
        guard heights.indices.contains(rule) else { continue }
        // Under each row; in a part without the header, above each row.
        let bottom = hasHeader ? tops[rule] + heights[rule] : tops[rule] + 1
        subview.place(
          at: CGPoint(x: bounds.minX, y: bottom - 1), anchor: .topLeading,
          proposal: ProposedViewSize(width: bounds.width, height: 1))
        rule += 1
      }
    }
  }
}

/// The sideways scroller of a wide table, with a soft edge on each side
/// that has more.
private struct TableScroller<Content: View>: View {
  @ViewBuilder let content: Content
  @State private var more: Edge.Set = .trailing

  var body: some View {
    ScrollView(.horizontal) {
      content
    }
    .scrollIndicators(.hidden)
    .scrollBounceBehavior(.basedOnSize, axes: .horizontal)
    .onScrollGeometryChange(for: Edge.Set.self) { geometry in
      var more: Edge.Set = []
      let x = geometry.contentOffset.x + geometry.contentInsets.leading
      if x > 1 { more.insert(.leading) }
      if x + geometry.containerSize.width < geometry.contentSize.width - 1 { more.insert(.trailing) }
      return more
    } action: { _, value in
      more = value
    }
    .mask {
      HStack(spacing: 0) {
        LinearGradient(
          colors: [.black.opacity(more.contains(.leading) ? 0 : 1), .black], startPoint: .leading, endPoint: .trailing
        )
        .frame(width: 28)
        Color.black
        LinearGradient(
          colors: [.black, .black.opacity(more.contains(.trailing) ? 0 : 1)], startPoint: .leading,
          endPoint: .trailing
        )
        .frame(width: 28)
      }
    }
  }
}
