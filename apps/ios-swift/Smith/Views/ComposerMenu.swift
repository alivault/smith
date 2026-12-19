import SwiftUI

@MainActor @Observable
final class ComposerMenu {
  enum Item: Equatable {
    case command(ComposerCommand)
    case upload
    case match(ComposerMatch)

    var label: String {
      switch self {
      case .command(let command): "/" + command.name
      case .upload: "Upload from Files…"
      case .match(let match): match.label
      }
    }

    var detail: String? {
      switch self {
      case .command(let command): command.detail
      case .upload: nil
      case .match(let match): match.description
      }
    }

    var symbol: String {
      switch self {
      case .command(let command): command.skill == nil ? "command" : "sparkles"
      case .upload: "arrow.up.doc"
      case .match(let match): match.isDirectory ? "folder" : "doc"
      }
    }
  }

  struct Request: Equatable {
    let store: ObjectIdentifier
    let query: ComposerQuery?
    let commands: [ComposerCommand]
  }

  var request: Request?
  var items: [Item] = []
  var index = 0
  var loading = false
  var note: String?
  var shown: Bool { loading || note != nil || !items.isEmpty }
  var selected: Item? { items.indices.contains(index) ? items[index] : nil }

  func move(_ step: Int) {
    guard !items.isEmpty else { return }
    index = (index + step + items.count) % items.count
  }

  func dismiss() {
    request = nil
    items = []
    index = 0
    loading = false
    note = nil
  }

  func load(_ next: Request, api: AgentAPI) async {
    guard !Task.isCancelled else { return }
    dismiss()
    guard let query = next.query else { return }
    request = next
    if query.kind == .slash {
      items = ComposerCommand.matching(next.commands, query: query.prefix).map(Item.command)
      return
    }
    if query.kind == .reference {
      items = [.upload]
      if query.prefix.isEmpty {
        note = "Type a file name to search this project."
        return
      }
    }
    loading = true
    do {
      try await Task.sleep(for: .milliseconds(80))
      let matches = try await api.composerMatches(query)
      guard !Task.isCancelled, request == next else { return }
      if !matches.isEmpty { index = items.count }
      items += matches.map(Item.match)
      loading = false
    } catch {
      guard !Task.isCancelled, request == next else { return }
      loading = false
      note = error.localizedDescription
    }
  }
}

struct ComposerMenuView: View {
  let menu: ComposerMenu
  let apply: (ComposerMenu.Item) -> Void
  @Environment(\.verticalSizeClass) private var verticalSize

  var body: some View {
    ScrollViewReader { reader in
      ScrollView {
        LazyVStack(spacing: 0) {
          ForEach(Array(menu.items.enumerated()), id: \.offset) { index, item in
            Button { apply(item) } label: {
              HStack(spacing: 10) {
                Image(systemName: item.symbol).frame(width: 22).foregroundStyle(.secondary)
                VStack(alignment: .leading, spacing: 1) {
                  Text(item.label).font(.subheadline.weight(.medium)).truncationMode(.middle)
                  if let detail = item.detail, !detail.isEmpty {
                    Text(detail).font(.caption).foregroundStyle(.secondary)
                  }
                }.lineLimit(1)
                Spacer(minLength: 0)
              }
              .padding(.leading, 10)
              .padding(.trailing, 44)
              .padding(.vertical, 5)
              .frame(minHeight: 44)
              .contentShape(.rect)
              .background(index == menu.index ? Color.accentColor.opacity(0.14) : .clear, in: .rect(cornerRadius: 12))
            }
            .buttonStyle(.plain)
            .accessibilityAddTraits(index == menu.index ? .isSelected : [])
            .id(index)
          }
          if menu.loading { ProgressView().controlSize(.small).frame(height: 44).accessibilityLabel("Searching files") }
          if let note = menu.note {
            Text(note).font(.footnote).foregroundStyle(.secondary).padding(.horizontal, 12)
              .padding(.trailing, 36).frame(minHeight: 44)
          }
        }
      }
      .scrollBounceBehavior(.basedOnSize)
      .onChange(of: menu.index) { _, index in reader.scrollTo(index) }
      .onChange(of: menu.request) { _, _ in reader.scrollTo(0, anchor: .top) }
    }
    .frame(maxHeight: verticalSize == .compact ? 88 : 176)
    .fixedSize(horizontal: false, vertical: true)
    .overlay(alignment: .topTrailing) {
      Button { menu.dismiss() } label: {
        Image(icon: .close).frame(width: 44, height: 44).contentShape(.rect)
      }
      .foregroundStyle(.secondary)
      .accessibilityLabel("Dismiss suggestions")
    }
    .padding(4)
    .background(.regularMaterial, in: .rect(cornerRadius: 16))
  }
}
