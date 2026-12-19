import SwiftUI

struct GHDetail: View {
  let hub: GitHubRuns
  let branch: String?
  let pr: Bool
  let number: Int
  @State private var item: GHItem?
  @State private var error: String?
  @State private var request = UUID()
  @State private var comment = ""
  @State private var action = GHAction()
  @State private var pending: Mutation?
  @State private var draft = GHReviewDraft()
  @State private var restored = false
  @State private var rebase = false
  @State private var rerun: Rerun?
  private var key: String { hub.work.draftPrefix + String(number) }
  private var writable: Bool { hub.repo?.viewerCanWrite == true }

  private struct Mutation {
    let title, route: String
    let fields: [String: JSONValue]
  }
  private struct Rerun: Decodable {
    let rerun, errors: [String]
    let links: [External]
    struct External: Decodable { let name, link: String }
  }

  var body: some View {
    List {
      if let error {
        Label(error, icon: .warning).foregroundStyle(.orange)
        Button("Retry") { Task { await load() } }
      }
      if let item {
        Section {
          GHHeader(item: item)
          if let text = item.body, !text.isEmpty { MarkdownView(text: text) }
          if let names = item.assignees, !names.isEmpty {
            LabeledContent("Assignees", value: names.joined(separator: ", "))
          }
          if let names = item.reviewRequests, !names.isEmpty {
            LabeledContent("Reviewers", value: names.joined(separator: ", "))
          }
          if item.pr {
            LabeledContent("Merge status", value: (item.mergeStateStatus ?? "unknown").ghTitle)
            if item.isCrossRepository == true {
              Text("From \(item.headRepositoryOwner ?? "")/\(item.headRepository ?? "")")
            }
          }
          Menu("Actions", systemImage: "ellipsis.circle") {
            GHReferences(hub: hub, item: item, action: action)
            if item.pr { mutations(item) }
          }
          if writable, item.state != "MERGED" {
            NavigationLink("Edit Labels") { GHEdit(hub: hub, item: item, field: "Labels") }
          }
        }
        if item.pr {
          pullRequest(item)
        } else if writable {
          Section("Issue State") { mutations(item) }
        }
        Section("Comments") {
          ForEach(item.comments ?? []) { GHCommentRow(comment: $0) }
          TextField("Add a comment…", text: $comment, axis: .vertical).lineLimit(2...10)
          Button("Post Comment", systemImage: "paperplane") {
            action.run {
              try await hub.work.write(pr ? "pr/comment" : "issue/comment", number, ["body": .string(comment)])
              comment = ""
              hub.revision += 1
            }
          }.disabled(comment.ghTrim.isEmpty)
        }
      } else if error == nil {
        ProgressView().frame(maxWidth: .infinity)
      }
    }
    .navigationTitle("\(pr ? "Pull Request" : "Issue") #\(number)")
    .ghAction(action)
    .refreshable { await load() }
    .confirmationDialog(
      pending?.title ?? "Confirm", isPresented: Binding(get: { pending != nil }, set: { if !$0 { pending = nil } }),
      titleVisibility: .visible, presenting: pending
    ) { mutation in
      Button(mutation.title, role: .destructive) {
        action.run {
          try await hub.work.write(mutation.route, number, mutation.fields)
          hub.revision += 1
        }
      }
    } message: { _ in
      Text(item?.reference ?? "")
    }
    .task(id: hub.revision) {
      if pr && !restored {
        if let data = UserDefaults.standard.data(forKey: key),
          let value = try? JSONDecoder().decode(GHReviewDraft.self, from: data)
        {
          draft = value
        }
        restored = true
      }
      await load()
      while !Task.isCancelled {
        try? await Task.sleep(for: .seconds(item?.checks?.pending ?? 0 > 0 ? 12 : 60))
        guard !Task.isCancelled else { return }
        await load()
      }
    }
    .task {
      if pr && writable {
        struct Result: Decodable { let info: GHMergeInfo }
        let result: Result? = try? await hub.work.get("pr/merge-info", number)
        rebase = result?.info.allowed.contains("rebase") == true
      }
    }
  }

  // A binding setter also runs while the detail is below the top of the
  // navigation stack. A view's onChange alone can miss those edits.
  private var review: Binding<GHReviewDraft> {
    Binding(
      get: { draft },
      set: { value in
        draft = value
        if value == GHReviewDraft() {
          UserDefaults.standard.removeObject(forKey: key)
        } else {
          UserDefaults.standard.set(try? JSONEncoder().encode(value), forKey: key)
        }
      })
  }

  @ViewBuilder private func mutations(_ item: GHItem) -> some View {
    if !item.pr && writable {
      if !item.open { change("Reopen", "issue/state", ["state": .string("open")]) }
      if item.status != "Completed" {
        change("Close as Completed", "issue/state", ["state": .string("closed"), "reason": .string("completed")])
      }
      if item.status != "Not planned" {
        change("Close as Not Planned", "issue/state", ["state": .string("closed"), "reason": .string("not planned")])
      }
    } else if item.pr && item.state != "MERGED" {
      if item.open && writable {
        change(
          item.isDraft == true ? "Mark Ready for Review" : "Convert to Draft", "pr/draft",
          ["draft": .bool(item.isDraft != true)])
        change("Update Branch", "pr/update-branch", ["rebase": .bool(false)])
        if rebase { change("Update with Rebase", "pr/update-branch", ["rebase": .bool(true)]) }
      }
      change(item.open ? "Close Pull Request" : "Reopen", "pr/state", ["open": .bool(!item.open)])
    }
  }

  private func change(_ title: String, _ route: String, _ fields: [String: JSONValue]) -> some View {
    Button(title) { pending = Mutation(title: title, route: route, fields: fields) }
  }

  @ViewBuilder private func pullRequest(_ item: GHItem) -> some View {
    Section("Pull Request") {
      if writable && item.state != "MERGED" {
        NavigationLink("Assignees") { GHEdit(hub: hub, item: item, field: "Assignees") }
        if item.open { NavigationLink("Request Reviewers") { GHEdit(hub: hub, item: item, field: "Reviewers") } }
      }
      if item.state != "MERGED" {
        NavigationLink("Check Out Branch") { GHCheckout(hub: hub, item: item) }
      }
      if hub.openAgent != nil {
        NavigationLink("Hand Off to Agent") { GHHandOff(hub: hub, item: item) }
      }
      if let id = hub.agentId, let head = item.headRefName, branch == head || branch == "pr-\(number)-\(head)" {
        NavigationLink("Wake Agent") { GHWakeForm(hub: hub, number: number, id: id) }
      }
      if writable && item.open { NavigationLink("Merge…") { GHMerge(hub: hub, item: item) } }
      if writable && item.state == "MERGED" { NavigationLink("Clean Up…") { GHCleanUp(hub: hub, item: item) } }
    }
    checks(item)
    Section("Review") {
      NavigationLink {
        GHFiles(hub: hub, item: item, draft: review)
      } label: {
        LabeledContent("Files · \(item.changedFiles ?? 0)", value: "+\(item.additions ?? 0) −\(item.deletions ?? 0)")
      }
      if item.open {
        NavigationLink("Review Changes · \(draft.comments.count) draft comments") {
          GHReviewForm(hub: hub, item: item, draft: review)
        }
      }
      ForEach(item.reviews ?? []) { review in
        VStack(alignment: .leading, spacing: 6) {
          Text("@\(review.author) · \(review.state.ghTitle) · \(review.submittedAt.ghAge)").font(.subheadline.bold())
          if !review.body.isEmpty { MarkdownView(text: review.body) }
        }
      }
    }
    if let threads = item.threads, !threads.isEmpty {
      Section("Threads · \(item.unresolved.count) unresolved") {
        ForEach(threads) { thread in
          NavigationLink {
            GHThreadPage(hub: hub, thread: thread)
          } label: {
            VStack(alignment: .leading, spacing: 4) {
              Text(thread.location).font(.caption.monospaced())
              Text(thread.comments.first?.body ?? "").lineLimit(3)
              Text((thread.isResolved ? "Resolved" : "Unresolved") + (thread.isOutdated ? " · Outdated" : ""))
                .font(.caption).foregroundStyle(.secondary)
            }
          }
        }
      }
    }
  }

  private func checks(_ item: GHItem) -> some View {
    Section("Checks") {
      if item.checkRuns?.isEmpty != false { Text("No checks.").foregroundStyle(.secondary) }
      ForEach(Array((item.checkRuns ?? []).enumerated()), id: \.offset) { _, check in
        NavigationLink {
          GHCheckPage(hub: hub, number: number, check: check)
        } label: {
          VStack(alignment: .leading) {
            Text(check.name)
            Text(
              [check.state.ghTitle, check.workflow, RunState.duration(check.startedAt, check.completedAt)]
                .filter { !$0.isEmpty }.joined(separator: " · ")
            ).font(.caption)
              .foregroundStyle(check.failed ? Color.red : .secondary)
          }
        }
      }
      if writable && item.open && !item.failed.isEmpty {
        Button("Rerun Failed Checks", icon: .rerun) {
          action.run {
            rerun = try await hub.work.post("pr/rerun-failed", number, as: Rerun.self)
            hub.revision += 1
          }
        }
      }
      if let rerun {
        Text("Restarted \(rerun.rerun.count) runs.")
        ForEach(rerun.errors, id: \.self) { Text($0).foregroundStyle(.orange) }
        ForEach(rerun.links, id: \.link) { GHLink($0.name, $0.link) }
      }
    }
  }

  private func load() async {
    let token = UUID()
    request = token
    do {
      let item = try await hub.work.item(pr: pr, number: number)
      guard !Task.isCancelled, request == token else { return }
      self.item = item
      error = nil
    } catch { if !Task.isCancelled, request == token { self.error = error.localizedDescription } }
  }
}

struct GHCommentRow: View {
  let comment: GHComment
  var body: some View {
    VStack(alignment: .leading, spacing: 6) {
      Text("@\(comment.author) · \(comment.createdAt.ghAge)").font(.subheadline.bold())
      MarkdownView(text: comment.body)
      GHLink("Open Comment", comment.url).font(.caption).buttonStyle(.borderless)
    }
  }
}

private struct GHEdit: View {
  let hub: GitHubRuns
  let item: GHItem
  let field: String
  @Environment(\.dismiss) private var dismiss
  @State private var selected = Set<String>()
  @State private var people: GHPeople?
  @State private var error: String?
  @State private var search = ""
  @State private var action = GHAction()
  @State private var initialized = false
  private var original: Set<String> {
    switch field {
    case "Labels": Set(item.labels.map(\.name))
    case "Assignees": Set(item.assignees ?? [])
    default: Set(item.reviewRequests ?? [])
    }
  }
  var body: some View {
    Group {
      if field == "Labels" { GHLabelPicker(work: hub.work, selected: $selected) } else { users }
    }
    .navigationTitle(field)
    .ghAction(action)
    .toolbar {
      Button("Save") {
        action.run {
          try await hub.work.write(
            item.pr ? "pr/edit" : "issue/labels", item.number,
            [
              "add\(field)": .ghStrings(selected.subtracting(original)),
              "remove\(field)": .ghStrings(original.subtracting(selected)),
            ])
          hub.revision += 1
          dismiss()
        }
      }.disabled(!initialized || selected == original || action.busy)
    }
    .task {
      guard !initialized else { return }
      selected = original
      initialized = true
      if field != "Labels" { await load() }
    }
  }

  private var users: some View {
    List {
      if let error {
        Text(error).foregroundStyle(.orange)
        Button("Retry") { Task { await load() } }
      }
      if let people {
        if field == "Assignees", !people.viewer.isEmpty {
          Toggle("Assign Me", isOn: $selected.ghContains(people.viewer))
        }
        let choices = (field == "Reviewers" ? people.suggested : []) + people.assignable
        let logins = Set(choices.map(\.login)).union(original).union(selected).subtracting(
          field == "Assignees" ? [people.viewer] : [])
        let name = search.ghTrim.trimmingCharacters(in: CharacterSet(charactersIn: "@"))
        if !name.isEmpty && !logins.contains(name) {
          Button("Add \(name)") {
            selected.insert(name)
            search = ""
          }
        }
        ForEach(logins.sorted(), id: \.self) { login in
          let title = choices.first { $0.login == login }?.name ?? ""
          if name.isEmpty || login.localizedCaseInsensitiveContains(name)
            || title.localizedCaseInsensitiveContains(name)
          {
            Toggle(isOn: $selected.ghContains(login)) {
              Text("@\(login)")
              if !title.isEmpty { Text(title) }
              if field == "Reviewers", people.suggested.contains(where: { $0.login == login }) { Text("Suggested") }
            }
          }
        }
      } else if error == nil {
        ProgressView()
      }
    }.searchable(text: $search, prompt: field == "Reviewers" ? "Login or org/team" : "Login")
  }

  private func load() async {
    struct Result: Decodable { let people: GHPeople }
    do {
      let result: Result = try await hub.work.get("pr/people", item.number)
      people = result.people
      error = nil
    } catch { self.error = error.localizedDescription }
  }
}
