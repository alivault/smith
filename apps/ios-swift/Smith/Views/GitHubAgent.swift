import SwiftUI

struct GHWakeForm: View {
  let hub: GitHubRuns
  let number: Int
  let id: String
  @Environment(ConversationStore.self) private var store
  @Environment(\.scenePhase) private var phase
  @State private var events = GHWake.Events()
  @State private var seen: Int?
  @State private var edited = false
  @State private var changedElsewhere = false
  @State private var reload = 0
  @State private var action = GHAction()
  @Environment(\.dismiss) private var dismiss
  private struct Result: Decodable { let wake: GHWake? }

  private func toggle(_ key: WritableKeyPath<GHWake.Events, Bool>) -> Binding<Bool> {
    Binding(get: { events[keyPath: key] }, set: {
      events[keyPath: key] = $0
      edited = true
    })
  }

  var body: some View {
    GHLoad(fetch: { () async throws -> Result in try await hub.work.get("wake", query: [("agentId", id)]) }) { result in
      Form {
        if changedElsewhere {
          Text("Wake settings changed elsewhere. Saving replaces those changes.").foregroundStyle(.orange)
          Button("Discard Edits and Reload") {
            edited = false
            changedElsewhere = false
            reload += 1
          }
        }
        Section("Wake this agent on #\(number)") {
          Toggle("CI failures", isOn: toggle(\.ci))
          Toggle("New comments", isOn: toggle(\.comments))
          Toggle("State changes", isOn: toggle(\.state))
        }
        if let wake = result.wake, wake.number != number {
          Text("Saving replaces this agent’s subscription to #\(wake.number).").foregroundStyle(.orange)
        }
        Button("Save") {
          action.run {
            try await hub.work.write(
              "wake", number,
              [
                "agentId": .string(id),
                "events": .object([
                  "ci": .bool(events.ci), "comments": .bool(events.comments), "state": .bool(events.state),
                ]),
              ])
            dismiss()
          }
        }
      }.onAppear {
        if !edited { events = result.wake?.number == number ? result.wake?.events ?? GHWake.Events() : GHWake.Events() }
      }
    }
    .id(reload)
    .task(id: phase == .active ? store.githubWakeChange : nil) {
      guard phase == .active else { return }
      let change = store.githubWakeChange
      if seen == nil { seen = change }
      guard seen != change else { return }
      try? await Task.sleep(for: .milliseconds(400))
      guard !Task.isCancelled, !action.busy else { return }
      seen = change
      if edited { changedElsewhere = true } else { reload += 1 }
    }
    .navigationTitle("Wake Agent").ghAction(action)
  }
}

struct GHHandOff: View {
  let hub: GitHubRuns
  let item: GHItem
  @State private var kind = "Review"
  @State private var question = ""
  @State private var target = ""
  @State private var confirm = false
  @State private var action = GHAction()
  @State private var sent: Result?
  private struct Result: Decodable {
    let agentId: String
    let note: String?
  }
  private var wake: Bool { kind == "Fix CI" || kind == "Address Comments" }

  var body: some View {
    GHLoad(fetch: { try await hub.work.agents(item) }) { agents in
      Form {
        if let sent {
          Text("Sent to agent.")
          if let note = sent.note { Text(note) }
          Button("Open Agent") {
            hub.page = nil
            hub.openAgent?(sent.agentId)
          }
        } else {
          if agents.isEmpty {
            Text("Starts a new agent in a worktree for this pull request.")
            if wake { Text("The new agent will wake on CI failures, comments and state changes.") }
          } else {
            Picker("Branch agent", selection: $target) {
              ForEach(agents) { Text($0.title).tag($0.id) }
            }.onAppear { target = agents.first?.id ?? "" }
            Button("Open Agent") {
              hub.page = nil
              hub.openAgent?(target)
            }.disabled(target.isEmpty)
          }
          Picker("Task", selection: $kind) {
            ForEach(["Review", "Ask", "Fix CI", "Address Comments"], id: \.self) { Text($0).tag($0) }
          }
          switch kind {
          case "Ask": TextField("Question", text: $question, axis: .vertical).lineLimit(3...10)
          case "Fix CI":
            Text("Send \(item.failed.count) failed checks with up to five logs. Ask the agent to fix, commit and push.")
          case "Address Comments":
            Text(
              "Send \(item.unresolved.count) unresolved threads. Ask the agent to address them, commit and push without replying on GitHub."
            )
          default: Text("Ask for a review and proposed line comments without changing code or posting to GitHub.")
          }
          Button("Send", systemImage: "paperplane") { confirm = true }
            .disabled(
              (kind == "Ask" && question.ghTrim.isEmpty) || (kind == "Fix CI" && item.failed.isEmpty)
                || (kind == "Address Comments" && item.unresolved.isEmpty)
            )
            .confirmationDialog("Send \(kind) for #\(item.number)?", isPresented: $confirm, titleVisibility: .visible) {
              Button("Send to Agent") { send() }
            }
        }
      }
    }.navigationTitle("Hand Off").ghAction(action)
  }

  private func send() {
    action.run {
      let text = await prompt()
      var fields: [String: JSONValue] = ["message": .string(text), "wake": .bool(wake)]
      if !target.isEmpty { fields["agentId"] = .string(target) }
      sent = try await hub.work.post("pr/hand-off", item.number, fields, as: Result.self)
      hub.revision += 1
    }
  }

  private func prompt() async -> String {
    let header = "GitHub pull request #\(item.number): \(item.title)\n\(item.url)\nBranch: \(item.branches)"
    let read = "Read it with `gh pr view \(item.number)` and `gh pr diff \(item.number)`."
    switch kind {
    case "Ask": return "About \(header)\n\(read)\n\n\(question.ghTrim)"
    case "Fix CI":
      var parts = ["Fix the failing CI of \(header)"]
      for (index, check) in item.failed.enumerated() {
        parts.append("### \(check.name) (\(check.workflow))\n\(check.link)")
        if index < 5, let log = try? await hub.work.log(item.number, check: check), let text = log.log {
          parts.append("```\n\(text)\n```")
        }
      }
      parts.append(
        "Find the cause, fix it, and run the same checks here if you can. Then commit and push to the branch, and tell me what you changed."
      )
      return parts.joined(separator: "\n\n")
    case "Address Comments":
      let threads = item.unresolved.map { thread in
        let hunk = thread.diffHunk.split(separator: "\n").suffix(12).joined(separator: "\n")
        let comments = thread.comments.map { "@\($0.author): \($0.body)" }.joined(separator: "\n")
        return "### \(thread.location)\n```diff\n\(hunk)\n```\n\(comments)"
      }.joined(separator: "\n\n")
      return
        "Address the unresolved review comments of \(header)\n\n\(threads)\n\nFor each thread, change the code, or tell me why not. Commit and push to the branch. Do not resolve the threads or reply on GitHub; tell me what you did for each thread."
    default:
      return
        "Review \(header)\n\(read)\nWrite your findings, most important first: bugs, risks, missing tests, then smaller points. Propose line comments as `path:line` and comment text. Do not post anything to GitHub and do not change the code."
    }
  }
}
