import SwiftUI

nonisolated struct ConversationTreeResponse: Decodable {
  struct Message: Decodable {
    struct Call: Decodable {
      let name: String
      let preview: String?
    }
    let role: String
    let text, toolName, errorMessage: String?
    let toolCalls: [Call]?
  }
  struct Entry: Decodable {
    let id: String
    let parentId, timestamp, summary: String?
    let message: Message?
  }
  struct Node: Decodable, Identifiable {
    let entry: Entry
    let label: String?
    var id: String { entry.id }
    var role: String { entry.message?.toolName ?? entry.message?.role.capitalized ?? "Compaction" }
    var text: String {
      let message = entry.message
      let calls = message?.toolCalls?.map { "\($0.name) \($0.preview ?? "")" }.joined(separator: "\n")
      return [message?.text, message?.errorMessage, calls, entry.summary].compactMap { $0 }.filter { !$0.isEmpty }
        .joined(separator: "\n")
    }
    var depth = 0
    var current = false
    var branch = false
    enum CodingKeys: CodingKey { case entry, label }
  }
  let nodes: [Node]
  let leafId, streamingEntryId: String?

  // Indent only at forks. A long sequence of messages is one level.
  func rows() -> [Node] {
    let children = Dictionary(grouping: nodes, by: { $0.entry.parentId })
    let lookup = Dictionary(nodes.map { ($0.id, $0) }, uniquingKeysWith: { first, _ in first })
    var active = Set<String>()
    var cursor = leafId
    while let id = cursor, active.insert(id).inserted { cursor = lookup[id]?.entry.parentId }
    var stack = (children[nil] ?? []).reversed().map { ($0, 0) }
    var rows = [Node]()
    var seen = Set<String>()
    while let (node, depth) = stack.popLast() {
      guard seen.insert(node.id).inserted else { continue }
      var row = node
      row.current = active.contains(node.id)
      row.depth = depth
      row.branch = (children[node.entry.parentId]?.count ?? 0) > 1
      rows.append(row)
      let next = children[node.id] ?? []
      for child in next.reversed() { stack.append((child, depth + (next.count > 1 ? 1 : 0))) }
    }
    return rows
  }
}

struct ConversationTreePage: View {
  typealias Tree = ConversationTreeResponse
  let agents: AgentsStore
  let query: [(String, String)]
  let open: (String) -> Void
  @State private var tree: Tree?
  @State private var search = ""
  @State private var filter = Filter.all
  @State private var editing: Tree.Node?
  @State private var label = ""
  @State private var destination: Tree.Node?
  @State private var error: String?
  @Binding var saving: Bool
  @State private var loading = false

  private enum Filter: String, CaseIterable {
    case all = "All"
    case branch = "Current Branch"
    case prompts = "Prompts"
    case labels = "Labels"
  }

  var body: some View {
    List {
      if let error {
        Label(error, icon: .warning).foregroundStyle(.red)
        Button("Reload Tree") { Task { await load() } }
      }
      if let tree {
        Picker("Show", selection: $filter) {
          ForEach(Filter.allCases, id: \.self) { Text($0.rawValue) }
        }
        if tree.streamingEntryId != nil { Text("Wait for the turn to finish, then pull to refresh.") }
        let rows = tree.rows().filter(matches)
        if rows.isEmpty { Text("No matching entries.").foregroundStyle(.secondary) }
        ForEach(rows) { node in
          Menu {
            Button(node.entry.message?.role == "user" ? "Edit Prompt" : "Continue Here") { destination = node }
              .disabled(node.id == tree.leafId && node.entry.message?.role != "user")
            Button(node.label == nil ? "Add Label" : "Edit Label") {
              label = node.label ?? ""
              editing = node
            }
            if node.label != nil { Button("Remove Label", role: .destructive) { save(node, label: "") } }
          } label: {
            row(node, leaf: node.id == tree.leafId)
          }.disabled(tree.streamingEntryId != nil).tint(.primary)
        }
      }
    }
    .searchable(text: $search, prompt: "Messages and Labels")
    .refreshable { await load() }
    .task { await load() }
    .disabled(saving)
    .overlay { if saving || loading { SmithLoader() } }
    .interactiveDismissDisabled(saving)
    .alert(
      "Could Not Update Tree",
      isPresented: Binding(get: { error != nil && tree != nil }, set: { if !$0 { error = nil } })
    ) {
      Button("OK", role: .cancel) {}
    } message: {
      Text(error ?? "")
    }
    .alert(
      "Entry Label", isPresented: Binding(get: { editing != nil }, set: { if !$0 { editing = nil } }),
      presenting: editing
    ) { node in
      TextField("Label", text: $label)
      Button("Save") { save(node, label: label) }
      Button("Cancel", role: .cancel) {}
    }
    .alert(
      "Switch Branch?", isPresented: Binding(get: { destination != nil }, set: { if !$0 { destination = nil } }),
      presenting: destination
    ) { node in
      Button("Continue") { navigate(node) }
      Button("Cancel", role: .cancel) {}
    } message: { node in
      Text(
        node.entry.message?.role == "user"
          ? "Return to before this prompt and put it in the composer. Later replies stay in the tree."
          : "Continue from this entry. Other branches stay in the tree.")
    }
  }

  private func row(_ node: Tree.Node, leaf: Bool) -> some View {
    HStack(alignment: .top) {
      Image(systemName: leaf ? "checkmark.circle.fill" : node.branch ? "arrow.triangle.branch" : "circle.fill")
        .font(.caption).foregroundStyle(node.current ? Color.accentColor : Color.secondary)
      VStack(alignment: .leading, spacing: 4) {
        if let label = node.label { Label(label, systemImage: "tag").foregroundStyle(.tint) }
        Text(node.role + (leaf ? " · Current" : "")).font(.subheadline.bold())
        if !node.text.isEmpty { Text(node.text).lineLimit(4).font(.callout) }
        if let date = SmithDate.parse(node.entry.timestamp) {
          Text(date.formatted()).font(.caption).foregroundStyle(.secondary)
        }
      }
    }.padding(.leading, CGFloat(min(node.depth, 5)) * 10)
  }

  private func matches(_ node: Tree.Node) -> Bool {
    if filter == .branch && !node.current { return false }
    if filter == .prompts && node.entry.message?.role != "user" { return false }
    if filter == .labels && node.label == nil { return false }
    return search.isEmpty
      || [node.text, node.role, node.label ?? ""].contains { $0.localizedCaseInsensitiveContains(search) }
  }

  private func load() async {
    guard !saving, !loading else { return }
    loading = true
    defer { loading = false }
    do {
      tree = try await agents.client.get("/api/agent/tree", query)
      error = nil
    } catch { self.error = error.localizedDescription }
  }

  private func save(_ node: Tree.Node, label: String) {
    perform {
      tree = try await agents.client.post(
        "/api/agent/tree/label", ["entryId": .string(node.id), "label": .string(label)], query: query, as: Tree.self)
    }
  }

  private func navigate(_ node: Tree.Node) {
    struct Result: Decodable {
      let agentId, editorText: String?
      let editorImages: [EditorImage]?
    }
    perform {
      let result = try await agents.client.post(
        "/api/agent/tree", ["targetId": .string(node.id), "clientEditor": .bool(true)], query: query, as: Result.self)
      guard let id = result.agentId else {
        await agents.refresh()
        return
      }
      let path = "smith:\(id)"
      if result.editorText != nil || result.editorImages != nil {
        agents.editorSeeds[path] = AgentEditorSeed(text: result.editorText ?? "", images: result.editorImages ?? [])
      }
      await agents.refresh()
      open(path)
    }
  }

  private func perform(_ operation: @escaping @MainActor () async throws -> Void) {
    guard !saving, !loading else { return }
    saving = true
    error = nil
    Task {
      defer { saving = false }
      do { try await operation() } catch { self.error = error.localizedDescription }
    }
  }
}
