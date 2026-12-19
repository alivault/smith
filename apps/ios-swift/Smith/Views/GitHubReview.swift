import SwiftUI

struct GHCheckPage: View {
  let hub: GitHubRuns
  let number: Int
  let check: GHCheck
  @State private var log: GitHubJobLog?
  @State private var error: String?

  var body: some View {
    List {
      Text(check.name).font(.headline)
      Text([check.workflow, check.state.ghTitle, check.description].filter { !$0.isEmpty }.joined(separator: " · "))
      if let run = check.runId.flatMap(Int.init) {
        NavigationLink("Open Workflow Run") {
          GHLoad(fetch: { try await hub.api.gitHubRun(cwd: hub.cwd, id: run) }) { run in
            RunPage(github: hub, changes: nil, run: run)
          }
        }
      }
      GHLink("Open Check", check.link)
      if check.failed {
        if let log {
          if let text = log.log, !text.isEmpty {
            if log.truncated == true { Text("Only the last lines are shown.").foregroundStyle(.secondary) }
            ScrollView(.horizontal) { Text(text).font(.caption.monospaced()).textSelection(.enabled) }
          } else {
            Text("Open this check to see its log.")
          }
        } else if let error {
          Text(error).foregroundStyle(.orange)
          Button("Retry") { Task { await load() } }
        } else {
          ProgressView()
        }
      }
    }.navigationTitle("Check").task { if check.failed { await load() } }
  }
  private func load() async {
    do { log = try await hub.work.log(number, check: check) } catch { self.error = error.localizedDescription }
  }
}

struct GHThreadPage: View {
  let hub: GitHubRuns
  let thread: GHThread
  @Environment(\.dismiss) private var dismiss
  @State private var reply = ""
  @State private var action = GHAction()

  var body: some View {
    List {
      Text(thread.location).font(.subheadline.monospaced())
      if thread.isOutdated { Text("Outdated").foregroundStyle(.secondary) }
      if !thread.diffHunk.isEmpty {
        ScrollView(.horizontal) { Text(thread.diffHunk).font(.caption.monospaced()).textSelection(.enabled) }
      }
      ForEach(thread.comments) { GHCommentRow(comment: $0) }
      TextField("Reply…", text: $reply, axis: .vertical).lineLimit(3...10)
      Button("Send Reply") { submit("reply", ["body": .string(reply)]) }.disabled(reply.ghTrim.isEmpty)
      Button(thread.isResolved ? "Unresolve Thread" : "Resolve Thread") {
        submit("resolve", ["resolved": .bool(!thread.isResolved)])
      }
    }.navigationTitle("Review Thread").ghAction(action)
  }
  private func submit(_ route: String, _ fields: [String: JSONValue]) {
    action.run {
      var body = fields
      body["threadId"] = .string(thread.id)
      try await hub.work.write("pr/thread-" + route, nil, body)
      hub.revision += 1
      dismiss()
    }
  }
}

struct GHFiles: View {
  let hub: GitHubRuns
  let item: GHItem
  @Binding var draft: GHReviewDraft
  @State private var patches: [String: String]?
  @State private var truncated = false
  @State private var error: String?
  @State private var search = ""

  var body: some View {
    List {
      if let error {
        Text(error).foregroundStyle(.orange)
        Button("Retry") { Task { await load() } }
      } else if let patches {
        if truncated { Text("This diff is truncated. Open GitHub for the rest.").foregroundStyle(.orange) }
        ForEach((item.files ?? []).filter { search.isEmpty || $0.path.localizedCaseInsensitiveContains(search) }) {
          file in
          NavigationLink {
            GHFileDiff(file: file, patch: patches[file.path], canReview: item.open, draft: $draft)
          } label: {
            VStack(alignment: .leading) {
              Text(file.path).font(.subheadline.monospaced())
              Text("\(file.changeType.ghTitle) · +\(file.additions) −\(file.deletions)").font(.caption)
            }
          }
        }
      } else {
        ProgressView()
      }
      GHLink("All Files on GitHub", item.url + "/files")
    }.navigationTitle("Files").searchable(text: $search).task { if patches == nil { await load() } }
  }

  private func load() async {
    struct Result: Decodable {
      let patch: String
      let truncated: Bool
    }
    do {
      let result: Result = try await hub.work.get("pr/diff", item.number)
      patches = GHWork.splitPatch(result.patch)
      truncated = result.truncated
      error = nil
    } catch { self.error = error.localizedDescription }
  }
}

private struct GHFileDiff: View {
  let file: GHItem.File
  let patch: String?
  let canReview: Bool
  @Binding var draft: GHReviewDraft
  @State private var line: GHReviewDraft.Line?
  @State private var rows: [DiffRow] = []

  var body: some View {
    List {
      Text(file.path).font(.caption.monospaced())
      if rows.isEmpty {
        Text("No line diff available.").foregroundStyle(.secondary)
        if let patch { Text(patch).font(.caption.monospaced()) }
      } else {
        if canReview { Text("Tap a line to add a review comment.").font(.footnote).foregroundStyle(.secondary) }
        ForEach(rows) { row in
          switch row {
          case .fold(_, let count, _): Text("… \(count) unchanged lines").font(.caption).foregroundStyle(.secondary)
          case .line(let diff): lineRow(diff)
          }
        }
      }
    }
    .listStyle(.plain)
    .navigationTitle("Diff")
    .task { rows = patch.flatMap { DiffBuilder.rows(patch: $0) } ?? [] }
    .sheet(item: $line) { value in
      GHLineEditor(line: value, rows: rows) { edited in
        if let index = draft.comments.firstIndex(where: { $0.id == edited.id }) {
          draft.comments[index] = edited
        } else {
          draft.comments.append(edited)
        }
      }
    }
  }

  private func lineRow(_ diff: DiffLine) -> some View {
    let side = diff.new == nil ? "LEFT" : "RIGHT"
    let number = diff.new ?? diff.old ?? 0
    let existing = draft.comments.first { $0.path == file.path && $0.line == number && $0.side == side }
    let sign = diff.kind == .removed ? "−" : diff.kind == .added ? "+" : " "
    return Button {
      line = existing ?? GHReviewDraft.Line(path: file.path, side: side, line: number)
    } label: {
      VStack(alignment: .leading) {
        HStack(alignment: .top, spacing: 6) {
          Text("\(number)\(sign)").foregroundStyle(.secondary)
          Text(verbatim: diff.text).frame(maxWidth: .infinity, alignment: .leading)
        }.font(.caption.monospaced())
        if let existing { Label(existing.body, systemImage: "text.bubble").font(.callout).foregroundStyle(.tint) }
      }.contentShape(.rect)
    }
    .allowsHitTesting(canReview)
    .foregroundStyle(.primary)
    .listRowBackground(
      diff.kind == .added ? Color.green.opacity(0.14) : diff.kind == .removed ? Color.red.opacity(0.14) : .clear)
  }
}

private struct GHLineEditor: View {
  @State var line: GHReviewDraft.Line
  let rows: [DiffRow]
  let save: (GHReviewDraft.Line) -> Void

  /// A multi-line review must stay on one side of one hunk.
  private var starts: [Int] {
    var result: [Int] = []
    for row in rows {
      guard case .line(let diff) = row else {
        result.removeAll()
        continue
      }
      guard let number = line.side == "LEFT" ? diff.old : diff.new else { continue }
      if number == line.line { break }
      if number < line.line { result.append(number) }
    }
    return result
  }
  @Environment(\.dismiss) private var dismiss
  var body: some View {
    NavigationStack {
      Form {
        Text(line.location).font(.caption.monospaced())
        if !starts.isEmpty {
          Picker("Start line", selection: $line.startLine) {
            Text("This line only").tag(Int?.none)
            ForEach(starts.reversed(), id: \.self) { Text(String($0)).tag(Optional($0)) }
          }
        }
        TextField("Line comment", text: $line.body, axis: .vertical).lineLimit(4...12)
        Button("Save to Review") {
          save(line)
          dismiss()
        }.disabled(line.body.ghTrim.isEmpty)
      }.navigationTitle("Line Comment").navigationBarTitleDisplayMode(.inline)
        .toolbar { Button("Cancel") { dismiss() } }
    }
  }
}

struct GHReviewForm: View {
  let hub: GitHubRuns
  let item: GHItem
  @Binding var draft: GHReviewDraft
  @State private var event = "COMMENT"
  @State private var action = GHAction()
  @State private var confirm = false
  @State private var discard = false
  @Environment(\.dismiss) private var dismiss

  var body: some View {
    Form {
      Section("Review") {
        Picker("Verdict", selection: $event) {
          Text("Comment").tag("COMMENT")
          if item.author != hub.repo?.viewerLogin {
            Text("Approve").tag("APPROVE")
            Text("Request Changes").tag("REQUEST_CHANGES")
          }
        }
        TextField("Summary", text: $draft.body, axis: .vertical).lineLimit(4...12)
      }
      Section("Line Comments") {
        if draft.comments.isEmpty { Text("Tap a line in Files to add a comment.").foregroundStyle(.secondary) }
        ForEach($draft.comments) { $line in
          VStack(alignment: .leading) {
            Text(line.location).font(.caption.monospaced())
            TextField("Comment", text: $line.body, axis: .vertical)
          }
        }.onDelete { draft.comments.remove(atOffsets: $0) }
      }
      Button("Submit Review") { confirm = true }
        .disabled(
          (event != "APPROVE" && draft.body.ghTrim.isEmpty && draft.comments.isEmpty)
            || draft.comments.contains { $0.body.ghTrim.isEmpty }
        )
        .confirmationDialog("Publish review for #\(item.number)?", isPresented: $confirm, titleVisibility: .visible) {
          Button(event.ghTitle) {
            action.run {
              try await hub.work.write(
                "pr/review", item.number,
                [
                  "event": .string(event), "body": .string(draft.body),
                  "comments": .array(draft.comments.map(\.json)),
                ])
              draft = GHReviewDraft()
              hub.revision += 1
              dismiss()
            }
          }
        }
      if draft != GHReviewDraft() {
        Button("Discard Draft", role: .destructive) { discard = true }
          .confirmationDialog("Discard all review comments?", isPresented: $discard) {
            Button("Discard", role: .destructive) { draft = GHReviewDraft() }
          }
      }
    }.navigationTitle("Review Changes").ghAction(action)
  }
}
