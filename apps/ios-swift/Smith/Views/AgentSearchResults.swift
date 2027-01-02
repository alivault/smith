import SwiftUI

struct AgentSearchResults<RowContent: View>: View {
  @Environment(MachinesStore.self) private var machines
  let search: String
  let found: [AgentRow]
  let searchesMessages: Bool
  @Binding var selection: AgentRef?
  @ViewBuilder let row: (AgentRow) -> RowContent
  @State private var messages: MessageSearch?

  var body: some View {
    Group {
      if !found.isEmpty {
        Section("Agents") { ForEach(found, content: row) }
      }
      if let messages, !messages.matches.isEmpty {
        Section("Messages") {
          ForEach(messages.matches) { match in
            MessageMatchRow(match: match) { selection = match.ref }
              .environment(machines.store(match.machine))
          }
        }
      }
      if let status = messages?.status {
        Text(status).font(.footnote).foregroundStyle(.secondary)
      } else if found.isEmpty && (!searchesMessages || messages?.matches.isEmpty == true) {
        ContentUnavailableView.search(text: search)
      }
    }
    .task(id: search) {
      guard searchesMessages else { messages = nil; return }
      messages = MessageSearch(status: "Searching messages…")
      try? await Task.sleep(for: .milliseconds(250))
      guard !Task.isCancelled else { return }
      let result = await machines.searchMessages(search)
      if !Task.isCancelled { messages = result }
    }
  }
}

nonisolated struct MessageSearch: Sendable {
  struct Match: Identifiable, Sendable {
    var machine: String
    var place: String
    var agent: Response.Agent
    var ref: AgentRef { AgentRef(machine, "smith:" + agent.agentId) }
    var id: AgentRef { ref }
  }

  struct Response: Decodable, Sendable {
    struct Agent: Decodable, Sendable {
      struct Hit: Decodable, Sendable { let snippet: String }
      let agentId, title, project: String
      let archived: Bool?
      let hits: [Hit]
    }
    let agents: [Agent]
    let indexing: JSONValue?
  }

  var matches: [Match] = []
  var status: String?
}

extension MachinesStore {
  func search(_ text: String) -> [AgentRow] {
    let needle = text.trimmingCharacters(in: .whitespaces).lowercased()
    return machines.filter { $0.isLocal || $0.enabled }.flatMap { machine in
      store(machine.id).allAgents.filter { agent in
        [agent.id, agent.displayTitle, agent.lastMessagePreview ?? "", Format.projectName(agent.cwd ?? "")]
          .contains { $0.lowercased().contains(needle) }
      }.map {
        AgentRow(
          machine: machine.id, agent: $0, subagents: store(machine.id).tree.subagentsByKey[$0.pinKey],
          isPinned: store(machine.id).isPinned($0))
      }
    }.map { (row: $0, time: $0.agent.promptTime) }.sorted { $0.time > $1.time }.map(\.row)
  }

  func searchMessages(_ text: String) async -> MessageSearch {
    let query = [("q", text.trimmingCharacters(in: .whitespacesAndNewlines)), ("limit", "8"), ("prefix", "1")]
    let clients = machines.filter(\.reachable).map { store($0.id).client }
    let answers = await withTaskGroup(of: (String, MessageSearch.Response?).self) { group in
      for client in clients {
        group.addTask { (client.machine, try? await client.get("/api/machine/agent/search", query)) }
      }
      var answers: [String: MessageSearch.Response] = [:]
      for await (machine, answer) in group { answers[machine] = answer }
      return answers
    }
    let matches = clients.flatMap { client in
      (answers[client.machine]?.agents ?? []).map { agent in
        let place = [
          Format.projectName(agent.project), machineName(client.machine), agent.archived == true ? "Archived" : nil,
        ].compactMap { $0 }.joined(separator: " · ")
        return MessageSearch.Match(machine: client.machine, place: place, agent: agent)
      }
    }
    let isIndexing = answers.values.contains { $0.indexing != nil }
    let status = isIndexing ? "Indexing messages…" : answers.count < clients.count ? "Some messages were not searched." : nil
    return MessageSearch(matches: matches, status: status)
  }
}

private struct MessageMatchRow: View {
  let match: MessageSearch.Match
  let open: () -> Void

  var body: some View {
    Button(action: open) {
      VStack(alignment: .leading, spacing: 2) {
        Text(match.agent.title).font(.body.weight(.medium)).lineLimit(1)
        Text(match.place).font(.subheadline).foregroundStyle(.secondary).lineLimit(1)
        if let hit = match.agent.hits.first {
          Text(Self.marked(hit.snippet)).font(.subheadline).lineLimit(2)
        }
      }
      .frame(maxWidth: .infinity, alignment: .leading)
      .contentShape(.rect)
    }
    .buttonStyle(.plain)
  }

  private static func marked(_ snippet: String) -> AttributedString {
    var text = AttributedString()
    let parts = snippet.split(omittingEmptySubsequences: false) { $0 == "\u{E000}" || $0 == "\u{E001}" }
    for (index, part) in parts.enumerated() {
      var run = AttributedString(String(part))
      if !index.isMultiple(of: 2) { run.inlinePresentationIntent = .stronglyEmphasized }
      text += run
    }
    return text
  }
}
