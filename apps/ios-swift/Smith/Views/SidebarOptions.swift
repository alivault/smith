import SwiftUI

enum SidebarGrouping: String, CaseIterable {
  case project = "Project"
  case status = "Status"
}

enum SidebarStatus: String, CaseIterable {
  case waiting = "Needs Input"
  case working = "Working"
  case pending = "Waiting"
  case done = "Unread"
  case idle = "Idle"
  case live = "Live Jobs"
  func matches(_ agent: AgentSummary) -> Bool {
    switch self {
    case .waiting: AgentStatus(agent) == .waiting
    case .working: AgentStatus(agent) == .working
    case .pending: AgentStatus(agent) == .pending
    case .done: AgentStatus(agent) == .done
    case .idle: AgentStatus(agent) == .idle
    case .live: agent.jobs?.contains { $0.state != "failed" } == true
    }
  }
}

struct SidebarOptions: View {
  @Bindable var agents: AgentsStore
  var group = "machine"

  var body: some View {
    if group == "machine" {
      Picker("Group by", selection: $agents.grouping) {
        ForEach(SidebarGrouping.allCases, id: \.self) { Text($0.rawValue) }
      }
      Toggle("Flat Agent List", isOn: $agents.flat).disabled(agents.grouping == .status)
      if agents.grouping == .project {
        let groups = agents.orderedProjects + ["pinned"]
        Button("Collapse All") { agents.setCollapsed(groups, true) }
        Button("Expand All") { agents.setCollapsed(groups, false) }
      }
    }
    Menu("Filter by Status", systemImage: "line.3.horizontal.decrease.circle") {
      ForEach(SidebarStatus.allCases, id: \.self) { state in
        Toggle(
          state.rawValue,
          isOn: Binding(
            get: { agents.filters[group]?.contains(state) == true },
            set: { value in
              if value {
                agents.filters[group, default: []].insert(state)
              } else {
                agents.filters[group]?.remove(state)
              }
              if group != "machine" { agents.setCollapsed(group, false) }
            }))
      }
      Button("Clear Filters") { agents.filters[group] = nil }
    }
    Button(agents.markingRead ? "Marking as Read…" : "Mark All as Read", icon: .markRead) {
      Task { await agents.markRead(group) }
    }.disabled(agents.markingRead)
  }
}

struct SidebarMessageSearch: View {
  let agents: AgentsStore
  let machineName: String
  let search: String
  let project: String?
  let hasTitles: Bool
  @Binding var selection: AgentRef?
  @State private var result: Response?
  @State private var error: String?

  private struct Response: Decodable {
    struct Match: Decodable {
      struct Hit: Decodable {
        let snippet: String
        let kind: String
      }
      let agentId, title, project: String
      let archived: Bool?
      let hits: [Hit]
    }
    let agents: [Match]
    let indexing: JSONValue?
  }

  var body: some View {
    Section {
      if let error {
        Text(error).font(.footnote).foregroundStyle(.secondary)
        Button("Retry") { Task { await load() } }
      } else if let result {
        ForEach(result.agents, id: \.agentId) { agent in
          Button {
            selection = AgentRef(agents.machine, "smith:\(agent.agentId)")
          } label: {
            VStack(alignment: .leading, spacing: 4) {
              Text(agent.title).font(.headline).lineLimit(1)
              Text(Format.projectName(agent.project) + (agent.archived == true ? " · Archived" : ""))
                .font(.caption).foregroundStyle(.secondary)
              ForEach(Array(agent.hits.enumerated()), id: \.offset) { _, hit in
                Text(snippet(hit.snippet)).font(.subheadline).lineLimit(3)
              }
            }
          }.buttonStyle(.plain)
        }
        if result.indexing != nil {
          Text("Indexing messages…").foregroundStyle(.secondary)
        } else if !hasTitles && result.agents.isEmpty {
          Text("No matches").foregroundStyle(.secondary)
        }
      } else {
        ProgressView("Searching messages…")
      }
    } header: {
      if result?.agents.isEmpty != true || !hasTitles || result?.indexing != nil { Text("Messages · \(machineName)") }
    }
    .task(id: search) { await load() }
  }

  private func snippet(_ text: String) -> AttributedString {
    var value = AttributedString()
    var bold = false
    for part in text.split(omittingEmptySubsequences: false, whereSeparator: { $0 == "\u{E000}" || $0 == "\u{E001}" }) {
      var run = AttributedString(String(part))
      if bold { run.inlinePresentationIntent = .stronglyEmphasized }
      value += run
      bold.toggle()
    }
    return value
  }

  private func load() async {
    result = nil
    error = nil
    do {
      try await Task.sleep(for: .milliseconds(250))
      var query = [("q", search.trimmingCharacters(in: .whitespacesAndNewlines)), ("limit", "8"), ("prefix", "1")]
      if let project { query.append(("project", project)) }
      let matches: Response = try await agents.client.get("/api/machine/agent/search", query)
      try Task.checkCancellation()
      result = matches
    } catch {
      guard !Task.isCancelled else { return }
      self.error = "Message search unavailable: \(error.localizedDescription)"
    }
  }
}
