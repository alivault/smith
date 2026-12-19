import SwiftUI

nonisolated struct ConversationMatches: Decodable, Sendable {
  struct Hit: Decodable, Identifiable, Hashable, Sendable {
    let id: String
    let index: Int
    let role: String
    let snippet: String

    var author: String {
      switch role {
      case "user": "You"
      case "tool": "Tool"
      default: "Agent"
      }
    }

    func marked(_ query: String) -> AttributedString {
      var text = AttributedString(snippet)
      var start = text.startIndex
      while !query.isEmpty, let range = text[start...].range(of: query, options: .caseInsensitive) {
        text[range].backgroundColor = .yellow.opacity(0.45)
        start = range.upperBound
      }
      return text
    }
  }

  let items: [Hit]
  let total: Int
}

struct ConversationMatch: Equatable {
  let id = UUID()
  let hit: ConversationMatches.Hit
  let query: String

  // One hit per item. Inside a grouped turn, find its first matching block
  // in server order, then the visible part of a long Markdown answer.
  func matches(_ block: AssistantBlock) -> Bool {
    switch block {
    case .text(let text): contains(text.text)
    case .compaction(let compact): contains(compact.summary)
    case .tool(let tool): contains(tool.output) || contains(tool.name ?? "")
    default: false
    }
  }

  private func contains(_ text: String) -> Bool {
    text.range(of: query, options: .caseInsensitive) != nil
  }

  func matches(_ part: ChatPart) -> Bool {
    switch part {
    case .code(let code): contains(code.code)
    case .table(let table):
      (table.range.lowerBound == 0 && table.header.contains(where: contains))
        || table.rows[table.range].contains { $0.contains(where: contains) }
    case .blocks(let blocks): blocks.contains { block in
      switch block {
      case .heading(_, let text), .paragraph(let text), .quote(let text), .listItem(_, _, _, let text),
        .code(_, let text), .diagram(let text): contains(text)
      case .table(let header, _, let rows): header.contains(where: contains) || rows.contains { $0.contains(where: contains) }
      case .image(let alt, let url): contains(alt) || contains(url)
      case .rule: false
      }
    }
    }
  }
}

struct ConversationSearch: View {
  let store: ConversationStore
  let showConversation: () -> Void
  @Environment(\.dismiss) private var dismiss
  @State private var text = ""
  @State private var searching = true
  @State private var hits: [ConversationMatches.Hit] = []
  @State private var total: Int?
  @State private var offset = 0
  @State private var selection: ConversationMatches.Hit?
  @State private var failure: String?
  @State private var retry = 0
  @State private var selectionError: String?

  private var query: String { text.trimmingCharacters(in: .whitespacesAndNewlines) }

  var body: some View {
    NavigationStack {
      List {
        if !hits.isEmpty {
          Section("\(total ?? hits.count) matching messages") {
            ForEach(hits) { hit in
              Button { selection = hit } label: {
                VStack(alignment: .leading, spacing: 4) {
                  Text(hit.author).font(.caption.bold()).foregroundStyle(.secondary)
                  Text(hit.marked(query)).font(.subheadline)
                }
                .frame(maxWidth: .infinity, alignment: .leading)
                .contentShape(Rectangle())
              }
              .buttonStyle(.plain)
            }
          }
        }
        if let failure {
          Text(failure).foregroundStyle(.secondary)
          Button("Try Again") { retry += 1 }
        } else if !query.isEmpty, offset < (total ?? 1) {
          ProgressView().frame(maxWidth: .infinity)
            .task(id: offset) { if offset > 0 { await load(offset) } }
        }
      }
      .overlay {
        if query.isEmpty {
          ContentUnavailableView("Search Conversation", icon: .search, description: Text("Search messages and tool output in this conversation."))
        } else if total == 0 {
          ContentUnavailableView.search(text: query)
        } else if selection != nil {
          ProgressView("Loading message…").padding().background(.regularMaterial, in: RoundedRectangle(cornerRadius: 14))
        }
      }
      .disabled(selection != nil)
      .navigationTitle("Search Conversation")
      .navigationBarTitleDisplayMode(.inline)
      .toolbar { ToolbarItem(placement: .cancellationAction) { Button("Close") { dismiss() } } }
      .searchable(text: $text, isPresented: $searching, prompt: "Messages and tool output")
      .task(id: query) {
        selection = nil
        failure = nil
        total = nil
        offset = 0
        hits = []
        guard !query.isEmpty else { return }
        do { try await Task.sleep(for: .milliseconds(250)) } catch { return }
        await load(0)
      }
      .task(id: retry) { if retry > 0 { await load(offset) } }
      .alert("Could Not Open Message", isPresented: Binding(get: { selectionError != nil }, set: { if !$0 { selectionError = nil } })) {
        Button("OK") {}
      } message: { Text(selectionError ?? "") }
      .task(id: selection) {
        guard let selection else { return }
        do {
          try await store.revealMatch(ConversationMatch(hit: selection, query: query))
          showConversation()
          dismiss()
        } catch {
          guard !Task.isCancelled else { return }
          self.selection = nil
          selectionError = error.localizedDescription
        }
      }
    }
  }

  private func load(_ start: Int) async {
    do {
      let page = try await store.api.searchHistory(query, offset: start)
      guard !Task.isCancelled, start == offset else { return }
      failure = nil
      // A new message can push the last result onto the next page.
      var seen = Set(hits.map(\.id))
      hits += page.items.filter { seen.insert($0.id).inserted }
      offset += page.items.count
      total = page.items.isEmpty ? offset : page.total
    } catch {
      if !Task.isCancelled { failure = error.localizedDescription }
    }
  }
}
