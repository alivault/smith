import SwiftUI

/// Each confirmation page fetches its own preconditions. The server checks
/// them again at write time, including dirty worktrees and protected branches.
struct GHLoad<Value, Content: View>: View {
  let fetch: () async throws -> Value
  @ViewBuilder let content: (Value) -> Content
  @State private var value: Value?
  @State private var error: String?

  var body: some View {
    Group {
      if let value {
        content(value)
      } else if let error {
        ContentUnavailableView {
          Label("GitHub Failed", icon: .warning)
        } description: {
          Text(error)
        } actions: {
          Button("Try Again") { Task { await load() } }
        }
      } else {
        ProgressView()
      }
    }.task { if value == nil { await load() } }
  }
  private func load() async {
    error = nil
    do { value = try await fetch() } catch { if !Task.isCancelled { self.error = error.localizedDescription } }
  }
}

struct GHCheckout: View {
  let hub: GitHubRuns
  let item: GHItem
  @State private var action = GHAction()
  @State private var mode: String?
  @State private var result: GHWork.Checkout?
  @State private var uncertain = false
  private struct Info: Decodable { let info: GHCheckoutInfo }

  var body: some View {
    GHLoad(fetch: { () async throws -> Info in try await hub.work.get("pr/checkout-info", item.number) }) { response in
      let info = response.info
      Form {
        if uncertain {
          Text("Could not confirm checkout. Check the branch, worktrees and agents before retrying.")
          Button("Done") { hub.page = nil }
        } else if let result {
          Text("Checked out \(result.branch).")
          if let note = result.note { Text(note) }
          if let agent = result.agentId, let open = hub.openAgent {
            Button("Open Agent") {
              hub.page = nil
              open(agent)
            }
          } else {
            Button("Done") { hub.page = nil }
          }
        } else {
          Section("Main Checkout") {
            Text(info.root).font(.caption.monospaced())
            LabeledContent("Current", value: info.current.isEmpty ? "Detached HEAD" : info.current)
            LabeledContent("Pull request", value: info.branch)
            if !info.worktree.isEmpty { Text("Already checked out in \(info.worktree).").foregroundStyle(.orange) }
            if info.dirty { Text("Commit or stash changes before switching.").foregroundStyle(.orange) }
          }
          Button("Switch Project Branch") { mode = "switch" }
            .disabled(info.dirty || !info.worktree.isEmpty || info.current == info.branch)
          Button("New Worktree and Agent") { mode = "worktree" }.disabled(!info.worktree.isEmpty)
        }
      }
      .confirmationDialog(
        "Check out \(info.branch)?", isPresented: Binding(get: { mode != nil }, set: { if !$0 { mode = nil } }),
        titleVisibility: .visible, presenting: mode
      ) { choice in
        Button(choice == "switch" ? "Switch Project" : "Create Worktree and Agent") {
          action.run {
            result = try await hub.work.checkout(item.number, mode: choice, branch: info.branch)
            uncertain = result == nil
            hub.revision += 1
          }
        }
      }
    }.ghAction(action).navigationTitle("Check Out #\(item.number)")
  }
}

struct GHMerge: View {
  let hub: GitHubRuns
  let item: GHItem
  @State private var method = ""
  @State private var subject = ""
  @State private var message = ""
  @State private var admin = false
  @State private var confirm = false
  @State private var result: GHWork.Merge?
  @State private var action = GHAction()
  private struct Info: Decodable { let info: GHMergeInfo }

  var body: some View {
    if let result {
      if result.merged {
        GHCleanUp(hub: hub, item: item)
      } else {
        ContentUnavailableView(
          "Merge Not Confirmed", icon: .github,
          description: Text(
            "GitHub reports: \(result.state.isEmpty ? "pending" : result.state.ghTitle). Check the pull request before retrying."
          ))
      }
    } else {
      GHLoad(fetch: { () async throws -> Info in try await hub.work.get("pr/merge-info", item.number) }) { response in
        form(response.info)
      }.ghAction(action).navigationTitle("Merge #\(item.number)")
    }
  }

  private func form(_ info: GHMergeInfo) -> some View {
    let blocked = info.mergeStateStatus == "BLOCKED"
    let conflicts = info.mergeStateStatus == "DIRTY" || info.mergeable == "CONFLICTING"
    return Form {
      Section(item.reference) {
        Text(item.branches).monospaced()
        LabeledContent("Status", value: info.mergeStateStatus.ghTitle)
        if info.isDraft { Text("Mark this draft ready for review first.").foregroundStyle(.orange) }
        if info.state != "OPEN" { Text("The pull request is no longer open.").foregroundStyle(.orange) }
        if conflicts { Text("Resolve conflicts before merging.").foregroundStyle(.orange) }
        if blocked { Text("Repository rules block this merge.").foregroundStyle(.orange) }
        Picker("Method", selection: $method) {
          ForEach(info.allowed, id: \.self) { Text($0.capitalized).tag($0) }
        }
        if method == "squash" {
          TextField("Subject", text: $subject, axis: .vertical)
          TextField("Message", text: $message, axis: .vertical).lineLimit(4...12)
        }
        if blocked && info.canAdmin { Toggle("Override rules as admin", isOn: $admin) }
      }
      Button(admin ? "Merge with Admin Override" : "Merge Pull Request") { confirm = true }
        .disabled(
          info.isDraft || info.state != "OPEN" || !info.allowed.contains(method) || conflicts || (blocked && !admin)
        )
        .confirmationDialog(
          "\(method.capitalized) #\(item.number) into \(item.baseRefName ?? "base")?", isPresented: $confirm,
          titleVisibility: .visible
        ) {
          Button(admin ? "Override Rules and Merge" : "Merge", role: .destructive) {
            action.run {
              var fields: [String: JSONValue] = ["method": .string(method), "admin": .bool(admin)]
              if method == "squash" {
                fields["subject"] = .string(subject)
                fields["body"] = .string(message)
              }
              result = try await hub.work.merge(item.number, fields: fields)
              hub.revision += 1
            }
          }
        } message: {
          Text(admin ? "This bypasses branch protections." : item.title)
        }
    }.onAppear {
      method = info.defaultMethod
      subject = info.squashTitle
      message = info.squashBody
    }
  }
}

struct GHCleanUp: View {
  let hub: GitHubRuns
  let item: GHItem
  @State private var remote = false
  @State private var local = false
  @State private var archive = Set<String>()
  @State private var confirm = false
  @State private var action = GHAction()
  @State private var steps: [Step]?
  private struct Result: Decodable { let steps: [Step] }
  private struct Step: Decodable {
    let target, message: String
    let ok: Bool
  }

  var body: some View {
    GHLoad(fetch: { () async throws -> GHCleanup in try await hub.work.get("pr/cleanup-info", item.number) }) { data in
      Form {
        if let steps {
          if steps.isEmpty { Text("Nothing to clean up.") }
          ForEach(Array(steps.enumerated()), id: \.offset) { _, step in
            VStack(alignment: .leading) {
              Text(step.target).font(.headline)
              Label(step.message, icon: step.ok ? .done : .warning)
            }
          }
          Button("Done") { hub.page = nil }
        } else {
          options(data)
        }
      }
    }.ghAction(action).navigationTitle("Clean Up #\(item.number)")
  }

  @ViewBuilder private func options(_ data: GHCleanup) -> some View {
    let info = data.info
    let kept = !data.keepBranchReason.isEmpty
    Section("Merged · \(info.branch)") {
      if kept { Text(data.keepBranchReason).foregroundStyle(.orange) }
      Toggle("Delete remote branch", isOn: $remote)
        .disabled(kept || !info.remoteBranch.exists || !info.remoteBranch.matchesPr)
      if info.remoteBranch.exists && !info.remoteBranch.matchesPr {
        Text("The remote branch has changed.").foregroundStyle(.orange)
      }
      Toggle("Remove worktrees and local branch", isOn: $local)
        .disabled(kept || !info.localBranch.exists || !data.keepLocalReason.isEmpty)
      if !data.keepLocalReason.isEmpty { Text(data.keepLocalReason).foregroundStyle(.orange) }
      ForEach(info.worktrees, id: \.path) { tree in
        Text(tree.path + (tree.main ? " · Main checkout" : "") + (tree.dirty ? " · Uncommitted changes" : ""))
          .font(.caption.monospaced())
      }
    }
    if !data.agents.isEmpty {
      Section("Archive Agents") {
        ForEach(data.agents) { agent in
          Toggle(agent.title + (agent.busy == true ? " · Working" : ""), isOn: $archive.ghContains(agent.id))
            .disabled(agent.busy == true)
        }
      }
    }
    Button("Clean Up", role: .destructive) { confirm = true }
      .disabled(!remote && !local && archive.isEmpty)
      .confirmationDialog("Clean up \(info.branch)?", isPresented: $confirm, titleVisibility: .visible) {
        Button("Clean Up", role: .destructive) {
          action.run {
            steps = try await hub.work.post(
              "pr/cleanup", item.number,
              [
                "deleteRemoteBranch": .bool(remote),
                "removeWorktree": .bool(local), "archiveAgents": .ghStrings(archive),
              ], as: Result.self
            ).steps
            hub.revision += 1
          }
        }
      } message: {
        Text(
          [
            remote ? "Delete remote branch." : "", local ? "Remove worktrees and local branch." : "",
            archive.isEmpty ? "" : "Archive \(archive.count) agents.",
          ].filter { !$0.isEmpty }.joined(separator: " "))
      }
  }
}
