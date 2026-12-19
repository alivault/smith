import SwiftUI
import WebKit

/// The app remembers tabs for this launch. Only the visible tab has a web
/// view or subscribes to output. Switching tabs never kills a PTY.
@MainActor @Observable private final class TerminalTabs {
  private struct Scope: Hashable {
    let client: SmithClient
    let context: String
    let agent: String
  }
  private static var open: [Scope: TerminalTabs] = [:]
  private let scope: Scope
  private let api: AgentAPI
  var tabs: [TerminalSession] = []
  var selected: TerminalSession?
  private var nextNumber = 1

  private init(api: AgentAPI, scope: Scope) {
    self.api = api
    self.scope = scope
  }

  static func forAgent(_ api: AgentAPI) -> TerminalTabs {
    let scope = Scope(client: api.client, context: api.context, agent: api.agentPath)
    return open[scope] ?? TerminalTabs(api: api, scope: scope)
  }

  func add(job: String? = nil, name: String? = nil) {
    if let job, let existing = tabs.first(where: { $0.job == job }) {
      selected = existing
      return
    }
    let tab = TerminalSession(api: api, job: job, title: name ?? "Terminal \(nextNumber)")
    if job == nil { nextNumber += 1 }
    tabs.append(tab)
    selected = tab
    Self.open[scope] = self
  }

  func close(_ tab: TerminalSession) async throws {
    try await tab.close()
    guard let index = tabs.firstIndex(where: { $0 === tab }) else { return }
    tabs.remove(at: index)
    if selected === tab { selected = tabs.isEmpty ? nil : tabs[min(index, tabs.count - 1)] }
    if tabs.isEmpty { Self.open[scope] = nil }
  }
}

struct TerminalPane: View {
  let store: ConversationStore
  @Binding var requestedJob: String?
  @State private var model: TerminalTabs
  @State private var showJobs = false
  @State private var rename: TerminalSession?
  @State private var name = ""
  @State private var closing: TerminalSession?
  @State private var error: String?
  @State private var transcript: String?
  @Environment(\.scenePhase) private var phase

  init(store: ConversationStore, requestedJob: Binding<String?>) {
    self.store = store
    _requestedJob = requestedJob
    _model = State(initialValue: TerminalTabs.forAgent(store.api))
  }

  var body: some View {
    if DemoServer.isDemo(store.client) {
      ContentUnavailableView("Terminal unavailable in demo", systemImage: "terminal",
                             description: Text("Connect to a Smith server to run commands."))
    } else {
      pane
        .onAppear {
          store.refreshPanel()
          if let requestedJob { reveal(requestedJob) }
          else if model.tabs.isEmpty { model.add() }
        }
        .onChange(of: requestedJob) { _, id in if let id { reveal(id) } }
        .sheet(isPresented: $showJobs) { TerminalJobs(store: store, model: model) }
        .sheet(isPresented: present($transcript)) { copySheet }
        .alert("Rename tab", isPresented: present($rename), presenting: rename) { tab in
          TextField("Name", text: $name)
          Button("Save") { tab.title = name.trimmingCharacters(in: .whitespacesAndNewlines) }
            .disabled(name.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty)
          Button("Cancel", role: .cancel) {}
        }
        .alert("Close terminal?", isPresented: present($closing), presenting: closing) { tab in
          Button("Close", role: .destructive) { close(tab) }
          Button("Cancel", role: .cancel) {}
        } message: { tab in Text("This ends the shell and its running commands in \(tab.title).") }
        .alert("Terminal", isPresented: present($error)) { Button("OK") {} } message: { Text(error ?? "") }
    }
  }

  private func present<T>(_ value: Binding<T?>) -> Binding<Bool> {
    Binding(get: { value.wrappedValue != nil }, set: { if !$0 { value.wrappedValue = nil } })
  }

  private func reveal(_ id: String) {
    model.add(job: id, name: store.job(id)?.name ?? "Job \(id)")
    requestedJob = nil
  }

  private func close(_ tab: TerminalSession) {
    Task {
      do { try await model.close(tab) }
      catch { self.error = error.localizedDescription }
    }
  }

  private var pane: some View {
    VStack(spacing: 0) {
      HStack(spacing: 0) {
        Menu {
          ForEach(model.tabs) { tab in
            Button { model.selected = tab } label: {
              Label(tab.title, systemImage: model.selected === tab ? "checkmark" : tab.job == nil ? "terminal" : "gearshape")
            }
          }
        } label: {
          HStack {
            Text(model.selected?.title ?? "Terminal").font(.headline).lineLimit(1)
            Image(systemName: "chevron.down").font(.caption)
          }.frame(maxWidth: .infinity, minHeight: 44, alignment: .leading).contentShape(Rectangle())
        }.disabled(model.tabs.isEmpty)
        Button { showJobs = true } label: { icon("list.bullet.rectangle", "Open job") }
        Button { model.add() } label: { icon("plus", "New terminal") }
        if let tab = model.selected {
          Menu {
            Button("Rename", systemImage: "pencil") { name = tab.title; rename = tab }
            Button("Copy output…", systemImage: "doc.on.doc") { copy(tab) }.disabled(!tab.hasOutput)
            if !tab.exited { Button("Reconnect", systemImage: "arrow.clockwise") { tab.retry() } }
            Button("Close tab", systemImage: "xmark", role: .destructive) {
              if tab.job == nil && !tab.exited { closing = tab } else { close(tab) }
            }
          } label: { icon("ellipsis.circle", "Terminal actions") }
        }
      }.padding(.leading, 14).padding(.trailing, 4)
      Divider()
      if let tab = model.selected {
        display(tab).id(tab.id)
      } else {
        ContentUnavailableView {
          Label("No open terminals", systemImage: "terminal")
        } actions: { Button("New terminal") { model.add() } }
      }
    }
  }

  private func icon(_ symbol: String, _ label: String) -> some View {
    Image(systemName: symbol).frame(width: 44, height: 44).contentShape(Rectangle()).accessibilityLabel(label)
  }

  private func display(_ tab: TerminalSession) -> some View {
    let job = store.panel?.jobs.first { $0.id == tab.job }
    let autoClose = tab.job != nil && tab.exited && (tab.succeeded || job?.status == .stopped)
      && phase == .active && transcript == nil && !showJobs && rename == nil
    return VStack(spacing: 0) {
      HStack {
        if !tab.connected && !tab.failed && !tab.exited { ProgressView().controlSize(.small) }
        Text(tab.status).foregroundStyle(tab.failed ? Color.red : .secondary).lineLimit(3)
        Spacer()
        if tab.connected && !tab.hasOutput && tab.job != nil { Text("No output yet").foregroundStyle(.secondary) }
        if tab.failed { Button("Retry") { tab.retry() } }
        if tab.exited { Button("Close tab") { close(tab) } }
      }.font(.caption).padding(.horizontal, 12).padding(.vertical, 5)
      if let job, job.isRunning,
        let prompt = job.focus?.prompt ?? job.waiting?.prompt ?? (job.waiting?.secret == true ? "Password required" : nil) {
        Text(prompt).font(.callout).lineLimit(3).padding(6).frame(maxWidth: .infinity).background(.thinMaterial)
      }
      TerminalScreen(session: tab).id(tab.screenID).padding(.horizontal, 5)
      if !tab.exited {
        Divider()
        accessory(tab)
      }
    }
    .onAppear { tab.setActive(phase == .active) }
    .onChange(of: phase) { _, phase in tab.setActive(phase == .active) }
    .onDisappear { tab.setActive(false) }
    .task(id: autoClose) {
      guard autoClose else { return }
      // Match the web panel: keep failed and unseen jobs, dismiss a successful
      // job five seconds after the user sees its exit.
      do { try await Task.sleep(for: .seconds(5)) } catch { return }
      if model.selected === tab { close(tab) }
    }
  }

  private func accessory(_ tab: TerminalSession) -> some View {
    HStack(spacing: 0) {
      ScrollView(.horizontal) {
        HStack(spacing: 2) {
          Button("Ctrl") { tab.control.toggle() }
            .frame(width: 48, height: 44)
            .background(tab.control ? Color.accentColor.opacity(0.2) : .clear, in: RoundedRectangle(cornerRadius: 8))
            .accessibilityValue(tab.control ? "On" : "Off")
          key(tab, "Esc", "\u{1b}")
          key(tab, "Tab", "\t")
          ForEach(["↑", "↓", "←", "→"], id: \.self) { arrow in
            key(tab, arrow, "\u{1b}[" + (["↑": "A", "↓": "B", "←": "D", "→": "C"][arrow] ?? ""))
          }
          key(tab, "^C", "\u{03}")
          key(tab, "^D", "\u{04}")
          key(tab, "^Z", "\u{1a}")
          key(tab, "Home", "\u{1b}[H")
          key(tab, "End", "\u{1b}[F")
          key(tab, "PgUp", "\u{1b}[5~")
          key(tab, "PgDn", "\u{1b}[6~")
        }.disabled(!tab.connected)
      }.scrollIndicators(.hidden)
      Button { copy(tab) } label: { icon("doc.on.doc", "Copy output") }.disabled(!tab.hasOutput)
      Button { tab.web?.endEditing(true) } label: { icon("keyboard.chevron.compact.down", "Hide keyboard") }
    }.font(.subheadline.monospaced()).background(.bar)
  }

  private func key(_ tab: TerminalSession, _ label: String, _ data: String) -> some View {
    Button { tab.input(data) } label: { Text(label).frame(minWidth: 44, minHeight: 44).contentShape(Rectangle()) }
  }

  private func copy(_ tab: TerminalSession) {
    Task {
      do { transcript = try await tab.transcript() }
      catch { self.error = error.localizedDescription }
    }
  }

  private var copySheet: some View {
    NavigationStack {
      TerminalTranscript(text: transcript ?? "")
      .navigationTitle("Terminal output").navigationBarTitleDisplayMode(.inline)
      .toolbar {
        ToolbarItem(placement: .cancellationAction) { Button("Done") { transcript = nil } }
        ToolbarItem(placement: .confirmationAction) {
          Button("Copy all") { UIPasteboard.general.string = transcript; transcript = nil }
        }
      }
    }
  }
}

/// UITextView supports range selection on phones, not just Copy All.
private struct TerminalTranscript: UIViewRepresentable {
  let text: String
  func makeUIView(context: Context) -> UITextView {
    let view = UITextView()
    view.isEditable = false
    view.isSelectable = true
    view.font = .monospacedSystemFont(ofSize: 13, weight: .regular)
    view.textContainerInset = UIEdgeInsets(top: 8, left: 10, bottom: 8, right: 10)
    view.text = text
    view.selectedRange = NSRange(location: (text as NSString).length, length: 0)
    view.scrollRangeToVisible(view.selectedRange)
    return view
  }
  func updateUIView(_ view: UITextView, context: Context) {}
}

private struct TerminalJobs: View {
  struct Job: Decodable, Identifiable {
    let id: String
    let name, agentId, agentTitle, project: String?
  }
  let store: ConversationStore
  let model: TerminalTabs
  @Environment(\.dismiss) private var dismiss
  @State private var jobs: [Job] = []
  @State private var loading = true
  @State private var error: String?

  var body: some View {
    NavigationStack {
      List {
        if let own = store.panel?.jobs, !own.isEmpty {
          Section("This agent") {
            ForEach(own) { job in row(job.id, job.name, job.stateText) }
          }
        }
        if !jobs.isEmpty {
          Section("Running in this project") {
            ForEach(jobs) { job in row(job.id, job.name ?? job.id, job.agentTitle ?? "Running") }
          }
        }
        if loading { ProgressView() }
        else if let error {
          Text(error)
          Button("Retry") { Task { await load() } }
        } else if jobs.isEmpty && store.panel?.jobs.isEmpty != false { Text("No jobs in this project.") }
      }
      .navigationTitle("Jobs").navigationBarTitleDisplayMode(.inline)
      .toolbar { Button("Done") { dismiss() } }
      .task { await load() }
      .refreshable { await load() }
    }
  }

  private func row(_ id: String, _ name: String, _ subtitle: String) -> some View {
    Button { model.add(job: id, name: name); dismiss() } label: {
      VStack(alignment: .leading) { Text(name); Text(subtitle).font(.caption).foregroundStyle(.secondary) }
    }
  }

  private func load() async {
    struct Resources: Decodable { let jobs: [Job] }
    loading = true
    defer { loading = false }
    error = nil
    store.refreshPanel()
    do {
      let resources: Resources = try await store.client.get("/api/resources", [("context", store.api.context)])
      let project = store.state.project ?? store.state.cwd
      jobs = resources.jobs.filter { job in
        (job.agentId == store.state.agentId && job.agentId != nil || (project != nil && job.project == project))
          && store.panel?.jobs.contains(where: { $0.id == job.id }) != true
      }
    } catch { if !Task.isCancelled { self.error = error.localizedDescription } }
  }
}
