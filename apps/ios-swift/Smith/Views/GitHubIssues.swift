import SwiftUI

enum GHPage: Hashable, Identifiable {
  case create(pr: Bool)
  case detail(pr: Bool, number: Int)
  var id: Self { self }
  var pr: Bool {
    switch self {
    case .create(let pr), .detail(let pr, _): pr
    }
  }
}

/// Keep the form and its text on screen if a write fails. Never replay a
/// write automatically (especially after a network timeout).
@Observable @MainActor
final class GHAction {
  var busy = false
  var error: String?

  func run(_ operation: @escaping @MainActor () async throws -> Void) {
    guard !busy else { return }
    busy = true
    Task {
      defer { busy = false }
      do { try await operation() } catch { self.error = error.localizedDescription }
    }
  }
}

extension View {
  func ghAction(_ action: GHAction) -> some View {
    disabled(action.busy)
      .interactiveDismissDisabled(action.busy)
      .overlay { if action.busy { ProgressView().padding().background(.regularMaterial, in: .capsule) } }
      .alert(
        "GitHub Failed", isPresented: Binding(get: { action.error != nil }, set: { if !$0 { action.error = nil } })
      ) {
        Button("OK") {}
      } message: {
        Text(action.error ?? "")
      }
  }
}

extension String {
  var ghTrim: String { trimmingCharacters(in: .whitespacesAndNewlines) }
  var ghTitle: String { replacingOccurrences(of: "_", with: " ").capitalized }
  var ghAge: String { Format.relative(try? Date(self, strategy: .iso8601)) }
}

struct GHLink: View {
  let title: String
  let url: String
  init(_ title: String, _ url: String) {
    self.title = title
    self.url = url
  }
  var body: some View {
    if let destination = URL(string: url), ["https", "http"].contains(destination.scheme) {
      Link(destination: destination) { Label(title, icon: .externalLink) }
    }
  }
}

struct GHList: View {
  let hub: GitHubRuns
  let pr: Bool
  let visible: Bool
  @AppStorage("smith.github.prFilter") private var prFilter = "open"
  @State private var state = "open"
  @State private var label = ""
  @State private var labels: [GHLabel] = []
  @State private var labelError: String?
  @State private var search = ""
  @State private var items: [GHItem]?
  @State private var error: String?
  @State private var request = UUID()
  @State private var action = GHAction()

  private var filter: String { pr ? prFilter : state }
  private var title: String { pr ? "Pull Requests" : "Issues" }
  private var listURL: String { (hub.repo?.url ?? "") + (pr ? "/pulls" : "/issues") }

  var body: some View {
    List {
      Section {
        HStack {
          Image(systemName: "magnifyingglass").foregroundStyle(.secondary)
          TextField("Search \(title)", text: $search).autocorrectionDisabled().textInputAutocapitalization(.never)
          if !search.isEmpty {
            Button("Clear", systemImage: "xmark.circle.fill") { search = "" }.labelStyle(.iconOnly)
          }
        }
        .buttonStyle(.borderless)
        if let number = Int(search.ghTrim.trimmingCharacters(in: CharacterSet(charactersIn: "#"))), number > 0 {
          Button("Open #\(number)") { hub.page = .detail(pr: pr, number: number) }
        }
        if pr {
          Picker("Pull Requests", selection: $prFilter) {
            Text("Open").tag("open")
            Text("Mine").tag("mine")
            Text("For Review").tag("review")
          }.pickerStyle(.segmented)
        } else {
          Picker("State", selection: $state) {
            ForEach(["open", "closed", "all"], id: \.self) { Text($0.capitalized).tag($0) }
          }.pickerStyle(.segmented)
          Picker("Label", selection: $label) {
            Text("Any Label").tag("")
            ForEach(labels) { GHLabelName(label: $0).tag($0.name) }
          }
          if let labelError { Text(labelError).foregroundStyle(.orange) }
        }
        Button(pr ? "New Pull Request" : "New Issue", systemImage: "plus") { hub.page = .create(pr: pr) }
      }
      if let error {
        Label(error, icon: .warning).foregroundStyle(.orange)
        Button("Try Again") { Task { await load() } }
      }
      if let items {
        Section("\(hub.repo?.nameWithOwner ?? title) · \(items.count)") {
          if items.isEmpty { Text("No matching \(title.lowercased()).").foregroundStyle(.secondary) }
          ForEach(items) { item in
            Button {
              hub.page = .detail(pr: pr, number: item.number)
            } label: {
              GHHeader(item: item).contentShape(.rect)
            }
            .foregroundStyle(.primary)
            .contextMenu { GHReferences(hub: hub, item: item, action: action) }
            .swipeActions {
              if !pr, hub.newAgentDraft != nil {
                Button("Agent", systemImage: "person.badge.plus") { hub.startIssue(item, action) }.tint(.indigo)
              }
              Button("Copy Link", systemImage: "link") { UIPasteboard.general.string = item.url }.tint(.blue)
            }
          }
        }
      } else if error == nil {
        ProgressView().frame(maxWidth: .infinity)
      }
      GHLink("Open on GitHub", listURL)
    }
    .scrollDismissesKeyboard(.interactively)
    .ghAction(action)
    .refreshable {
      await load()
      await loadLabels()
      await hub.loadRepo()
    }
    .task(id: visible) { if visible { await loadLabels() } }
    .task(id: [String(visible), filter, label, search, String(hub.revision)]) {
      guard visible else { return }
      if !search.isEmpty {
        try? await Task.sleep(for: .milliseconds(300))
        guard !Task.isCancelled else { return }
      }
      await load()
      while !Task.isCancelled {
        try? await Task.sleep(for: .seconds(60))
        guard !Task.isCancelled else { return }
        if hub.page == nil { await load() }
      }
    }
  }

  private func loadLabels() async {
    guard !pr else { return }
    do {
      labels = try await hub.work.labels()
      labelError = nil
    } catch { if !Task.isCancelled { labelError = error.localizedDescription } }
  }

  private func load() async {
    let token = UUID()
    request = token
    do {
      let value = try await hub.work.items(pr: pr, filter: filter, label: label, search: search.ghTrim)
      guard !Task.isCancelled, request == token else { return }
      items = value
      error = nil
    } catch {
      if !Task.isCancelled, request == token { self.error = error.localizedDescription }
    }
  }
}

struct GHLabelName: View {
  let label: GHLabel
  var body: some View {
    HStack(spacing: 5) {
      if let rgb = Int(label.color, radix: 16) {
        Circle().fill(
          Color(
            red: Double(rgb >> 16) / 255, green: Double(rgb >> 8 & 255) / 255,
            blue: Double(rgb & 255) / 255)
        ).frame(width: 10, height: 10)
      }
      Text(label.name)
    }
  }
}

struct GHHeader: View {
  let item: GHItem
  var body: some View {
    VStack(alignment: .leading, spacing: 5) {
      Text(item.title).font(.headline)
      Text(
        "#\(item.number) · \(item.status) · @\(item.author) · \(item.updatedAt.ghAge) · \(item.commentCount) \(item.commentCount == 1 ? "comment" : "comments")"
      )
      .foregroundStyle(.secondary)
      if item.pr {
        Text(item.branches).monospaced()
        if let checks = item.checks, checks.state != "none" {
          Text(checks.summary).foregroundStyle(checks.failed > 0 ? Color.red : checks.pending > 0 ? .orange : .green)
        }
        if item.mergeable == "CONFLICTING" { Text("Conflicts").foregroundStyle(.red) }
        if let decision = item.reviewDecision, !decision.isEmpty { Text(decision.ghTitle) }
      }
      ForEach(item.labels) { GHLabelName(label: $0) }
    }.font(.caption).accessibilityElement(children: .combine)
  }
}

extension GitHubRuns {
  func startIssue(_ item: GHItem, _ action: GHAction) {
    action.run {
      let issue = try await self.work.item(pr: false, number: item.number)
      let count = issue.comments?.count ?? 0
      let text = [
        "Work on GitHub issue \(self.repo?.nameWithOwner ?? "")#\(issue.number): \(issue.title)", issue.url,
        issue.body?.ghTrim ?? "",
        count > 0 ? "Read the discussion with `gh issue view \(issue.number) --comments`." : "",
      ]
      .filter { !$0.isEmpty }.joined(separator: "\n\n")
      self.page = nil
      self.newAgentDraft?(text)
    }
  }
}

struct GHReferences: View {
  let hub: GitHubRuns
  let item: GHItem
  let action: GHAction
  private var reference: String { "\(hub.repo?.nameWithOwner ?? "")#\(item.number)" }
  var body: some View {
    if !item.pr {
      if hub.newAgentDraft != nil {
        Button("Start Agent", systemImage: "person.badge.plus") { hub.startIssue(item, action) }
      }
      if let insert = hub.insertPrompt {
        Button("Add to Prompt", systemImage: "text.insert") {
          hub.page = nil
          insert("GitHub issue \(reference): \(item.title) (\(item.url))")
        }
      }
    }
    GHLink("Open on GitHub", item.url)
    Button("Copy Link", systemImage: "link") { UIPasteboard.general.string = item.url }
    Button("Copy \(reference)", systemImage: "doc.on.doc") { UIPasteboard.general.string = reference }
    if let branch = item.headRefName {
      Button("Copy Branch Name", systemImage: "doc.on.doc") { UIPasteboard.general.string = branch }
    }
  }
}

struct GHLabelPicker: View {
  let work: GHWork
  @Binding var selected: Set<String>
  @State private var labels: [GHLabel]?
  @State private var error: String?
  @State private var search = ""
  var body: some View {
    List {
      if let error {
        Text(error).foregroundStyle(.orange)
        Button("Retry") { Task { await load() } }
      } else if let labels {
        if labels.isEmpty { Text("No labels.") }
        ForEach(labels.filter { search.isEmpty || $0.name.localizedCaseInsensitiveContains(search) }) { label in
          Toggle(isOn: $selected.ghContains(label.name)) {
            GHLabelName(label: label)
            if let info = label.description { Text(info) }
          }
        }
      } else {
        ProgressView()
      }
    }.navigationTitle("Labels").searchable(text: $search).task { await load() }
  }
  private func load() async {
    do {
      labels = try await work.labels()
      error = nil
    } catch { self.error = error.localizedDescription }
  }
}

extension Set where Element == String {
  mutating func ghSet(_ name: String, _ value: Bool) {
    if value { insert(name) } else { remove(name) }
  }
}

extension Binding where Value == Set<String> {
  func ghContains(_ name: String) -> Binding<Bool> {
    Binding<Bool>(get: { wrappedValue.contains(name) }, set: { wrappedValue.ghSet(name, $0) })
  }
}

struct GHCreate: View {
  let hub: GitHubRuns
  let pr: Bool
  @State private var title = ""
  @State private var text = ""
  @State private var labels = Set<String>()
  @State private var base = ""
  @State private var draft = false
  @State private var info: GHCreateInfo?
  @State private var error: String?
  @State private var fallback: String?
  @State private var replace = false
  @State private var confirm = false
  @State private var action = GHAction()

  var body: some View {
    Form {
      if pr {
        if let info {
          Section("From \(info.branch)") {
            if let existing = info.openPr { Button("Open #\(existing)") { hub.showPR(existing) } }
            if !info.reason.isEmpty {
              Text(info.reason).foregroundStyle(.orange)
            } else {
              Picker("Base", selection: $base) { ForEach(info.bases, id: \.self) { Text($0).tag($0) } }
              Toggle("Draft", isOn: $draft)
              Button("Generate Title and Description", systemImage: "sparkles") {
                if title.isEmpty && text.isEmpty { generate() } else { replace = true }
              }
              .disabled(base.isEmpty)
              .confirmationDialog(
                "Replace your title and description?", isPresented: $replace, titleVisibility: .visible
              ) {
                Button("Generate and Replace", role: .destructive) { generate() }
              }
              if let fallback { Text(fallback).font(.footnote) }
            }
          }
        } else if let error {
          Text(error).foregroundStyle(.orange)
          Button("Retry") { Task { await load() } }
        } else {
          ProgressView()
        }
      }
      if !pr || info?.reason.isEmpty == true {
        TextField("Title", text: $title, axis: .vertical)
        TextField("Description (Markdown)", text: $text, axis: .vertical).lineLimit(5...20)
        if !pr && hub.repo?.viewerCanWrite == true {
          NavigationLink("Labels · \(labels.count)") { GHLabelPicker(work: hub.work, selected: $labels) }
        }
        Button(pr ? "Create Pull Request" : "Create Issue") { confirm = true }
          .disabled(title.ghTrim.isEmpty || (pr && base.isEmpty))
          .confirmationDialog(
            "Publish to \(hub.repo?.nameWithOwner ?? "GitHub")?", isPresented: $confirm, titleVisibility: .visible
          ) {
            Button(pr ? "Create Pull Request" : "Create Issue") { create() }
          }
      }
    }
    .ghAction(action)
    .navigationTitle(pr ? "New Pull Request" : "New Issue")
    .task { if pr, info == nil { await load() } }
  }

  private func load() async {
    struct Result: Decodable { let info: GHCreateInfo }
    do {
      let result: Result = try await hub.work.get("pr/create-info")
      info = result.info
      base = result.info.defaultBranch.isEmpty ? result.info.bases.first ?? "" : result.info.defaultBranch
      error = nil
    } catch { self.error = error.localizedDescription }
  }

  private func generate() {
    struct Result: Decodable {
      let title, body, source: String
      let reason: String?
    }
    action.run {
      let result = try await hub.work.post("pr/text", nil, ["base": .string(base)], as: Result.self)
      title = result.title
      text = result.body
      fallback = result.source == "heuristic" ? "Used commit messages. \(result.reason ?? "")" : nil
    }
  }

  private func create() {
    action.run {
      var fields: [String: JSONValue] = ["title": .string(title.ghTrim), "body": .string(text)]
      let number: Int
      if pr {
        struct Result: Decodable { let number: Int }
        fields["base"] = .string(base)
        fields["draft"] = .bool(draft)
        number = try await hub.work.post("pr/create", nil, fields, as: Result.self).number
      } else {
        struct Result: Decodable { let issue: GHItem }
        fields["labels"] = .ghStrings(labels)
        number = try await hub.work.post("issue/create", nil, fields, as: Result.self).issue.number
      }
      hub.revision += 1
      hub.page = number > 0 ? .detail(pr: pr, number: number) : nil
    }
  }
}
