import SwiftUI

nonisolated struct LinearLink: Decodable, Hashable, Identifiable, Sendable {
  let id, identifier, title, url: String
  var link: URL? {
    guard let value = URL(string: url), ["https", "http"].contains(value.scheme) else { return nil }
    return value
  }
}

private struct LinearIssue: Decodable, Identifiable {
  struct Comment: Decodable, Identifiable { let id, body, author, createdAt, url: String }
  struct Label: Decodable { let name: String }
  let id, identifier, title, url, branchName, priorityLabel, updatedAt: String
  let state, team, project, assignee, delegate: LinearName?
  let labels: [Label]
  let description: String?
  let comments: [Comment]?
  var reference: LinearLink { .init(id: id, identifier: identifier, title: title, url: url) }
}

private struct IssueDetail: Decodable {
  let issue: LinearIssue
  let mapping: LinearMapping?
}
private struct IssueResults: Decodable { let issues: [LinearIssue] }

/// Never route issues to the machine of the selected agent. Only its extension
/// state comes from that machine; the hub owns the workspace and mappings.
struct LinearPane: View {
  let store: ConversationStore
  var onOpen: ((AgentRef) -> Void)? = nil
  @State private var status = SettingsRequest<LinearStatus>()
  @State private var directory = SettingsRequest<LinearDirectory>()
  @State private var selected: LinearLink?
  @State private var settings = false
  @State private var filters = Filters()
  @State private var revision = 0
  private var hub: SmithClient { store.client.on(SmithClient.localMachine) }

  private struct Filters: Hashable {
    var scope = "mine"
    var state = "open"
    var team = ""
    var search = ""
    var query: [(String, String)] {
      [
        ("scope", scope), ("state", state), ("team", team),
        ("q", search.trimmingCharacters(in: .whitespacesAndNewlines)),
      ].filter { !$0.1.isEmpty }
    }
  }

  var body: some View {
    List {
      Section {
        HStack {
          Text(status.value?.workspace?.name ?? "Linear").font(.headline)
          Spacer()
          Button("Linear Settings", systemImage: "gearshape") { settings = true }.labelStyle(
            .iconOnly
          ).buttonStyle(.borderless)
        }
      }
      status.status(retry: load)
      if let data = status.value {
        if data.connected {
          if let issue = store.panel?.linearIssue {
            Section("This Agent") {
              Button("\(issue.identifier) · \(issue.title)") { selected = issue }
            }
          }
          directory.status(retry: loadDirectory)
          controls
          if data.me == nil && filters.scope == "assigned" {
            Button("Set You in Linear") { settings = true }
          } else {
            if data.me == nil && filters.scope == "mine" {
              Button("Choose yourself to include assigned issues") { settings = true }.font(
                .footnote)
            }
            Results(hub: hub, filters: filters, appID: data.appUser?.id, selected: $selected)
              .id(revision)
          }
        } else {
          ContentUnavailableView(
            "Linear Is Not Connected", systemImage: "link",
            description: Text("Connect the hub to your workspace and map a team or project."))
          Button("Set Up Linear") { settings = true }
        }
      }
    }
    .scrollDismissesKeyboard(.immediately)
    .pageMargins()
    .task { await load() }
    .refreshable { await load() }
    .sheet(isPresented: $settings, onDismiss: {
      Task {
        await store.linearReferences?.load(hub)
        await load()
      }
    }) {
      NavigationStack {
        LinearSettingsView(hub: hub).toolbar { Button("Done") { settings = false } }
      }
    }
    .sheet(item: $selected) { issue in
      LinearIssueSheet(hub: hub, reference: issue, onOpen: onOpen)
    }
  }

  private var controls: some View {
    Section {
      TextField("Search Issues", text: $filters.search).autocorrectionDisabled()
        .textInputAutocapitalization(.never)
      Picker("Issues", selection: $filters.scope) {
        Text("My Issues").tag("mine")
        Text("Assigned to Me").tag("assigned")
        Text("Delegated to Smith").tag("delegated")
        Text("All Issues").tag("all")
      }
      Picker("Team", selection: $filters.team) {
        Text("All Teams").tag("")
        ForEach(directory.value?.teams ?? []) { Text($0.name).tag($0.id) }
      }
      Picker("Status", selection: $filters.state) {
        Text("Open").tag("open")
        Text("Any Status").tag("")
        Text("Triage").tag("triage")
        Text("Backlog").tag("backlog")
        Text("Todo").tag("unstarted")
        Text("In Progress").tag("started")
        Text("Done").tag("completed")
        Text("Canceled").tag("canceled")
      }
      if filters != Filters() { Button("Reset Filters") { filters = Filters() } }
    }.pickerStyle(.menu)
  }

  private func load() async {
    let previous = status.value?.workspace?.id
    await status.run { try await hub.get("/api/linear/status") }
    if previous != status.value?.workspace?.id {
      filters = Filters()
      directory.value = nil
    }
    revision += 1
    if status.value?.connected == true { await loadDirectory() }
  }
  private func loadDirectory() async {
    await directory.run { try await hub.get("/api/linear/directory") }
  }

  private struct Results: View {
    let hub: SmithClient
    let filters: Filters
    let appID: String?
    @Binding var selected: LinearLink?
    @State private var result: IssueResults?
    @State private var error: String?
    var body: some View {
      Section {
        if let error {
          Text(error).foregroundStyle(.red)
          Button("Retry") { Task { await load() } }
        } else if let result {
          if result.issues.isEmpty { Text("No matching issues.").foregroundStyle(.secondary) }
          ForEach(result.issues) { issue in
            Button {
              selected = issue.reference
            } label: {
              VStack(alignment: .leading, spacing: 5) {
                Text(
                  [issue.identifier, issue.state?.name, issue.priorityLabel].compactMap { $0 }
                    .filter { !$0.isEmpty }.joined(separator: " · ")
                )
                .font(.footnote).foregroundStyle(.secondary)
                Text(issue.title).fontWeight(.medium)
                if let appID, issue.delegate?.id == appID {
                  Text("Delegated to Smith").font(.caption).foregroundStyle(.tint)
                }
                if let project = issue.project?.name {
                  Text(project).font(.caption).foregroundStyle(.secondary)
                }
              }.frame(maxWidth: .infinity, alignment: .leading).contentShape(.rect)
            }.buttonStyle(.plain).contextMenu { IssueActions(reference: issue.reference) }
          }
        } else {
          ProgressView().frame(maxWidth: .infinity)
        }
      } header: {
        Text("Issues").task(id: filters) { await load() }
      }
    }
    private func load() async {
      result = nil
      error = nil
      do {
        if !filters.search.isEmpty { try await Task.sleep(for: .milliseconds(300)) }
        let value: IssueResults = try await hub.get("/api/linear/issues", filters.query)
        try Task.checkCancellation()
        result = value
      } catch { if !Task.isCancelled { self.error = error.localizedDescription } }
    }
  }
}

private struct IssueActions: View {
  let reference: LinearLink
  var body: some View {
    if let url = reference.link {
      Link("Open in Linear", destination: url)
      Button("Copy Link", icon: .copy) { UIPasteboard.general.url = url }
    }
    Button("Copy Identifier", icon: .copy) { UIPasteboard.general.string = reference.identifier }
  }
}

struct LinearSessionRow: View {
  let issue: LinearLink
  let hub: SmithClient
  let onOpen: (AgentRef) -> Void
  @State private var showing = false
  var body: some View {
    Button("\(issue.identifier) · \(issue.title)") { showing = true }
      .contextMenu { IssueActions(reference: issue) }
      .sheet(isPresented: $showing) { LinearIssueSheet(hub: hub, reference: issue, onOpen: onOpen) }
  }
}

struct LinearIssueSheet: View {
  let hub: SmithClient
  let reference: LinearLink
  var onOpen: ((AgentRef) -> Void)? = nil
  @Environment(\.dismiss) private var dismiss
  @State private var request = SettingsRequest<IssueDetail>()
  @State private var prompt = ""
  @State private var confirm = false
  @State private var starting = false
  @State private var error: String?
  @State private var started: String?
  @State private var settings = false

  var body: some View {
    NavigationStack {
      List {
        request.status(retry: load)
        if let detail = request.value {
          let issue = detail.issue
          Section {
            Text(issue.title).font(.title3.bold()).textSelection(.enabled)
            if let state = issue.state { LabeledContent("Status", value: state.name) }
            if !issue.priorityLabel.isEmpty {
              LabeledContent("Priority", value: issue.priorityLabel)
            }
            if let team = issue.team { LabeledContent("Team", value: team.name) }
            if let project = issue.project { LabeledContent("Project", value: project.name) }
            LabeledContent("Assignee", value: issue.assignee?.name ?? "Unassigned")
            if let delegate = issue.delegate { LabeledContent("Delegate", value: delegate.name) }
            if let date = SmithDate.parse(issue.updatedAt) {
              LabeledContent("Updated", value: date.formatted())
            }
            if !issue.labels.isEmpty {
              LabeledContent("Labels", value: issue.labels.map(\.name).joined(separator: ", "))
            }
            if !issue.branchName.isEmpty {
              Button("Copy Branch Name", icon: .copy) {
                UIPasteboard.general.string = issue.branchName
              }
              Text(issue.branchName).font(.caption.monospaced()).textSelection(.enabled)
            }
          }
          startSection(detail)
          if let text = issue.description, !text.isEmpty {
            Section("Description") { MarkdownView(text: text).textSelection(.enabled) }
          }
          Section("Comments") {
            if issue.comments?.isEmpty != false { Text("No comments.").foregroundStyle(.secondary) }
            ForEach(issue.comments ?? []) { comment in
              VStack(alignment: .leading, spacing: 8) {
                Text(comment.author.isEmpty ? "Unknown Author" : comment.author).font(.headline)
                let date = SmithDate.parse(comment.createdAt)?.formatted() ?? comment.createdAt
                if let url = URL(string: comment.url), ["http", "https"].contains(url.scheme) {
                  Link(date, destination: url).font(.caption)
                } else {
                  Text(date).font(.caption).foregroundStyle(.secondary)
                }
                MarkdownView(text: comment.body).textSelection(.enabled)
              }
            }
          }
        }
      }
      .task { await load() }
      .refreshable { await load() }
      .navigationTitle(reference.identifier).navigationBarTitleDisplayMode(.inline)
      .toolbar {
        ToolbarItem(placement: .cancellationAction) {
          Button("Done") { dismiss() }.disabled(starting)
        }
        ToolbarItem(placement: .primaryAction) {
          Menu("Issue Actions", systemImage: "ellipsis") { IssueActions(reference: reference) }
        }
      }
      // The toolbar's Open in Linear must not open this preview again.
      .environment(\.openURL, OpenURLAction { _ in .systemAction })
      .interactiveDismissDisabled(starting)
      .sheet(isPresented: $settings, onDismiss: { Task { await load() } }) {
        NavigationStack {
          LinearSettingsView(hub: hub).toolbar { Button("Done") { settings = false } }
        }
      }
    }
  }

  private func startSection(_ detail: IssueDetail) -> some View {
    Section("Smith") {
      if let started {
        Text("Started \(started)")
      } else if let mapping = detail.mapping {
        Text("\(mapping.machineId) · \(Format.shortPath(mapping.cwd))").font(.footnote.monospaced())
        TextField("Additional instructions (optional)", text: $prompt, axis: .vertical).lineLimit(
          2...6)
        if let error { Text(error).foregroundStyle(.red) }
        if starting {
          ProgressView("Starting…")
        } else {
          Button("Start Agent") { confirm = true }
            .confirmationDialog(
              "Start an agent for \(reference.identifier)?", isPresented: $confirm,
              titleVisibility: .visible
            ) {
              Button("Start Agent") { Task { await start() } }
            } message: {
              Text(
                "Smith will send the issue and your instructions to a new agent in a worktree of \(mapping.cwd) on \(mapping.machineId)."
              )
            }
        }
      } else {
        Button("Map a Team or Project in Linear Settings") { settings = true }
      }
    }
  }
  private func load() async {
    await request.run { try await hub.get("/api/linear/issue", [("id", reference.identifier)]) }
  }
  private func start() async {
    struct Response: Decodable { let machineId, agentId: String }
    guard !starting else { return }
    starting = true
    error = nil
    defer { starting = false }
    do {
      let run = try await hub.post(
        "/api/linear/start", ["id": .string(reference.identifier), "prompt": .string(prompt)],
        timeout: 90, as: Response.self)
      started = "\(run.agentId) on \(run.machineId)"
      if let onOpen {
        dismiss()
        onOpen(AgentRef(run.machineId, "smith:" + run.agentId))
      }
    } catch { self.error = error.localizedDescription }
  }
}
