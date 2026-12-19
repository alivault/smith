import SwiftUI

nonisolated struct ScratchOutput: Identifiable, Equatable, Decodable, Sendable {
  let id, name: String
  let bytes, lines: Int
  let source: String?
  let createdAt: Double
}

struct ScratchSection: View {
  let store: ConversationStore
  let outputs: [ScratchOutput]
  @State private var selected: ScratchOutput?
  @State private var removing: String?
  @State private var confirm = false
  @State private var deleting = false
  @State private var error: String?
  @State private var sections = AgentSections.shared

  var body: some View {
    Section {
      if let error { Text(error).foregroundStyle(.red) }
      if sections.isOpen("scratch") {
        ForEach(outputs) { item in
          Button {
            selected = item
          } label: {
            VStack(alignment: .leading, spacing: 4) {
              Text(item.name).lineLimit(2)
              Text(
                "\(item.id) · \(item.lines) lines · \(ByteCountFormatter.string(fromByteCount: Int64(item.bytes), countStyle: .file))"
              )
              .font(.footnote).foregroundStyle(.secondary)
              if let source = item.source { Text(source).font(.caption.monospaced()).lineLimit(2) }
            }
            .frame(maxWidth: .infinity, alignment: .leading)
            .contentShape(.rect)
          }
          .buttonStyle(.plain)
          .swipeActions(allowsFullSwipe: false) {
            Button("Delete", role: .destructive) { removing = item.id }
          }
          .contextMenu {
            Button("Copy ID", icon: .copy) { UIPasteboard.general.string = item.id }
            Button("Delete", role: .destructive) { removing = item.id }
          }
          .sheet(
            isPresented: Binding(
              get: { selected?.id == item.id }, set: { if !$0 { selected = nil } })
          ) {
            NavigationStack {
              AgentTextView(
                title: item.name,
                subtitle: Date(timeIntervalSince1970: item.createdAt / 1000).formatted()
              ) {
                try await store.client.get(
                  "/api/agent/scratch", store.api.panelQuery + [("id", item.id)])
              }.toolbar { Button("Done") { selected = nil } }
            }
          }
          .confirmationDialog(
            "Delete \(item.name)?",
            isPresented: Binding(get: { removing == item.id }, set: { if !$0 { removing = nil } }),
            titleVisibility: .visible
          ) {
            Button("Delete", role: .destructive) { Task { await remove(item.id) } }
          } message: {
            Text("The agent will no longer be able to read this output.")
          }
        }
        Button("Clear Scratchpad", role: .destructive) { confirm = true }
          .confirmationDialog(
            "Clear all \(outputs.count) saved outputs?", isPresented: $confirm,
            titleVisibility: .visible
          ) {
            Button("Delete", role: .destructive) { Task { await remove(nil) } }
          } message: {
            Text("The agent will no longer be able to read these outputs.")
          }
      }
      if deleting { ProgressView() }
    } header: {
      Button {
        sections.setOpen("scratch", !sections.isOpen("scratch"))
      } label: {
        HStack {
          Text("Scratchpad (\(outputs.count))")
          Spacer()
          Image(icon: .chevronDown).rotationEffect(.degrees(sections.isOpen("scratch") ? 0 : -90))
        }
      }.buttonStyle(.plain)
    }
    .disabled(deleting)
  }

  private func remove(_ id: String?) async {
    deleting = true
    error = nil
    defer { deleting = false }
    do {
      try await store.client.deleteScratch(
        agent: store.api.agentPath, context: store.api.context, id: id)
      store.refreshPanel()
    } catch { self.error = error.localizedDescription }
  }
}

private struct AgentTextView: View {
  struct Content: Decodable { let text: String }
  let title: String
  var subtitle: String? = nil
  let fetch: () async throws -> Content
  @State private var request = SettingsRequest<Content>()

  var body: some View {
    ScrollView {
      VStack(alignment: .leading, spacing: 12) {
        request.status(retry: load)
        if let subtitle { Text(subtitle).font(.footnote).foregroundStyle(.secondary) }
        if let text = request.value?.text {
          Text(verbatim: text.isEmpty ? "Empty" : text).font(.callout.monospaced()).textSelection(
            .enabled)
        }
      }.frame(maxWidth: .infinity, alignment: .leading).padding()
    }
    .navigationTitle(title).navigationBarTitleDisplayMode(.inline)
    .task { await load() }
    .toolbar {
      if let text = request.value?.text {
        Button("Copy", icon: .copy) { UIPasteboard.general.string = text }
        ShareLink(item: text)
      }
    }
  }
  private func load() async { await request.run(fetch) }
}

private struct PromptData: Decodable {
  struct Part: Decodable, Identifiable {
    struct File: Decodable { let path, scope: String }
    let id, title, text: String
    let source: String?
    let files: [File]?
  }
  let cwd, text: String
  let sent: Bool
  let updates: Int
  let sections: [Part]
  var tokens: PromptCounts?
}

private struct PromptCounts: Decodable {
  struct Count: Decodable {
    let name: String?
    let tokens: Int
    let exact: Bool
    var label: String { (exact ? "" : "~") + tokens.formatted() }
  }
  struct Tools: Decodable {
    let total: Count
    let overhead: Count?
    let items: [Count]
    let deferred: [String]?
  }
  struct Model: Decodable {
    let provider, id: String
    let contextWindow: Int?
  }
  let model: Model?
  let cacheRead: Double?
  let pending: Bool
  let note: String?
  let parts: [String: Count]
  let prompt, total: Count
  let tools: Tools
}

struct SystemPromptView: View {
  let store: ConversationStore
  let profile: String?
  @State private var request = SettingsRequest<PromptData>()
  @State private var counting = false
  @State private var countError: String?
  private var path: String { "/api/agent/system-prompt" + (store.api.isDraft ? "/preview" : "") }
  private var query: [(String, String)] {
    var result = store.api.panelQuery
    if let cwd = store.api.draftFolder {
      result.append(("cwd", cwd))
      if let profile { result.append(("profile", profile)) }
      if let model = store.chosenModel ?? store.state.model, let provider = model.provider {
        result.append(("model", "\(provider)/\(model.id)"))
      }
    }
    return result
  }

  var body: some View {
    List {
      request.status(retry: load)
      if let prompt = request.value {
        Section {
          NavigationLink("Full System Prompt") {
            AgentTextView(title: "System Prompt") { .init(text: prompt.text) }
          }
          if let counts = prompt.tokens { summary(counts) }
          if counting { ProgressView("Counting tokens…") }
          if let countError { Text(countError).foregroundStyle(.red) }
        } header: {
          Text(Format.shortPath(prompt.cwd))
        } footer: {
          Text(
            store.api.isDraft
              ? "Preview for a new agent."
              : prompt.sent
                ? "Sent · \(prompt.updates) updates"
                : "Not sent yet. The agent gets this with its first message.")
        }
        Section("Prompt Sections") {
          ForEach(prompt.sections) { part in
            if part.id == "project_context", let files = part.files, !files.isEmpty {
              ForEach(["global", "project"], id: \.self) { scope in
                let paths = files.filter { $0.scope == scope }.map(\.path)
                if !paths.isEmpty {
                  let title = scope == "global" ? "Global Instructions" : "Project Instructions"
                  NavigationLink {
                    AgentTextView(title: title) {
                      try await store.client.get(
                        path, query + [("section", part.id), ("scope", scope)])
                    }
                  } label: {
                    row(title, count: prompt.tokens?.parts[part.id + ":" + scope])
                  }
                  ForEach(paths, id: \.self) { file($0) }
                }
              }
            } else {
              NavigationLink {
                AgentTextView(title: part.title, subtitle: part.source) { .init(text: part.text) }
              } label: {
                row(part.title, count: prompt.tokens?.parts[part.id])
              }
            }
          }
        }
        if let counts = prompt.tokens { tools(counts.tools) }
      } else if let paths = store.panel?.instructionPaths, !paths.isEmpty {
        Section("Instructions") { ForEach(paths, id: \.self) { file($0) } }
      }
    }
    .navigationTitle(store.api.isDraft ? "Prompt Preview" : "System Prompt")
    .navigationBarTitleDisplayMode(.inline)
    .task { await load() }
    .refreshable { await load() }
  }

  private func file(_ filename: String) -> some View {
    NavigationLink {
      AgentTextView(title: (filename as NSString).lastPathComponent, subtitle: filename) {
        try await store.client.get("/api/agent/instructions", query + [("path", filename)])
      }
    } label: {
      Text(Format.shortPath(filename)).font(.footnote.monospaced()).foregroundStyle(.secondary)
    }
  }

  @ViewBuilder private func summary(_ counts: PromptCounts) -> some View {
    row("Total Tokens", count: counts.total)
    if let model = counts.model {
      Text("\(model.provider)/\(model.id)").font(.footnote)
      if let window = model.contextWindow, window > 0 {
        let share = Double(counts.total.tokens) / Double(window)
        ProgressView(value: min(share, 1)) {
          Text(
            "\(share.formatted(.percent.precision(.fractionLength(1)))) of \(window) context tokens"
          ).font(.caption)
        }
      }
    }
    row("Prompt", count: counts.prompt)
    row("Tools", count: counts.tools.total)
    if !counts.total.exact {
      Text(counts.note ?? "~ indicates an estimate.").font(.footnote).foregroundStyle(.secondary)
    }
    if let ratio = counts.cacheRead, ratio > 0 && ratio < 1 {
      Text("Cache reads cost \(ratio.formatted(.percent)) of the input price.").font(.footnote)
        .foregroundStyle(.secondary)
    }
  }

  private func row(_ title: String, count: PromptCounts.Count?) -> some View {
    LabeledContent(title, value: count?.label ?? "").monospacedDigit()
  }

  private func tools(_ tools: PromptCounts.Tools) -> some View {
    Section("Tool Definitions") {
      DisclosureGroup("Loaded (\(tools.items.count))") {
        ForEach(tools.items.sorted { $0.tokens > $1.tokens }, id: \.name) {
          row($0.name ?? "Tool", count: $0)
        }
        if let overhead = tools.overhead { row("Overhead", count: overhead) }
      }
      if let deferred = tools.deferred, !deferred.isEmpty {
        DisclosureGroup("Deferred (\(deferred.count))") {
          ForEach(deferred, id: \.self) { Text($0) }
        }
      }
    }
  }

  private func load() async {
    guard !counting && !request.busy else { return }
    countError = nil
    await request.run { try await store.client.get(path, query) }
    guard request.error == nil, request.value?.tokens?.pending == true, !Task.isCancelled else {
      return
    }
    struct Counts: Decodable { let tokens: PromptCounts }
    counting = true
    defer { counting = false }
    do {
      let result: Counts = try await store.client.get(path + "/tokens", query, timeout: 90)
      request.value?.tokens = result.tokens
    } catch { if !Task.isCancelled { countError = error.localizedDescription } }
  }
}
