import SwiftUI
import WebKit

/// Use the hub's existing job. The password goes through the terminal, never the setup form.
struct SetupTerminal: View {
  let session: TerminalSession
  let close: () -> Void
  @Environment(\.scenePhase) private var phase
  @State private var confirm = false

  var body: some View {
    NavigationStack {
      VStack(spacing: 8) {
        HStack {
          if !session.connected && !session.failed && !session.exited { ProgressView() }
          Text(session.status).foregroundStyle(session.failed ? Color.red : .secondary)
          if session.failed { Button("Retry") { session.retry() } }
        }.font(.callout)
        TerminalScreen(session: session).id(session.screenID)
        if !session.exited {
          HStack {
            Button("Ctrl-C") { session.input("\u{3}") }
            Button("Tab") { session.input("\t") }
            Button("Return") { session.input("\r") }
            Button("Keyboard", systemImage: "keyboard") {
              Task { _ = try? await session.web?.callAsyncJavaScript("window.pty.focus()", in: nil, contentWorld: .defaultClient) }
            }.labelStyle(.iconOnly)
          }.buttonStyle(.bordered).disabled(!session.connected)
        }
      }
      .padding(.horizontal, 6)
      .navigationTitle(session.title)
      .navigationBarTitleDisplayMode(.inline)
      .toolbar {
        Button(session.exited ? "Done" : "Close") {
          if session.exited { close() } else { confirm = true }
        }
        .confirmationDialog(
          "Leave setup running on the hub?", isPresented: $confirm, titleVisibility: .visible
        ) {
          Button("Leave Terminal", role: .destructive, action: close)
        } message: {
          Text("To cancel the command first, use Ctrl-C.")
        }
      }
    }
    .interactiveDismissDisabled()
    .onChange(of: phase, initial: true) { _, next in session.setActive(next == .active) }
    .onDisappear { session.setActive(false) }
  }
}

private nonisolated struct ForwardedPorts: Decodable {
  struct Reverse: Decodable, Identifiable {
    let clientId, clientLabel, targetLabel: String
    let port, connections: Int
    let project: String?
    let lastUsedAt: Double
    var id: String { "\(clientId):\(port)" }
  }
  struct Helper: Decodable {
    let machineLabel: String
    let port, open: Int
    let project, remote: String?
  }
  let reverse: [Reverse]
  let helper: [Helper]
}

struct ForwardedPortsView: View {
  let hub: SmithClient
  @Environment(MachinesStore.self) private var machines
  @State private var ports: ForwardedPorts?
  @State private var failure: String?
  @State private var closing: String?
  @State private var generation = 0
  private let path = "/api/preview/forwards"

  var body: some View {
    List {
      if let failure {
        Text(failure).foregroundStyle(.red)
        Button("Retry") { Task { await load() } }
      }
      if let ports {
        if ports.reverse.isEmpty && ports.helper.isEmpty {
          Text("No forwarded ports").foregroundStyle(.secondary)
        }
        ForEach(ports.reverse) { row in
          ForwardedPortRow(row: row, closing: closing == row.id) {
            closing = row.id
            Task {
              defer { closing = nil }
              do {
                _ = try await hub.delete(
                  path, ["clientId": .string(row.clientId), "port": .number(Double(row.port))],
                  as: SmithClient.OK.self)
                await load()
              } catch { failure = error.localizedDescription }
            }
          }.disabled(closing != nil)
        }
        if !ports.helper.isEmpty {
          Section {
            ForEach(ports.helper.indices, id: \.self) { index in
              let row = ports.helper[index]
              VStack(alignment: .leading) {
                Text("\(String(row.port)) · \(row.remote ?? "smith forward") ← \(row.machineLabel)")
                if let project = row.project { Text(project).font(.callout) }
                Text("Open tunnels: \(row.open)").font(.caption).foregroundStyle(.secondary)
              }
            }
          } header: {
            Text("Tunnels")
          } footer: {
            Text("Close the preview or stop smith forward on the client to close these tunnels.")
          }
        }
      } else if failure == nil {
        ProgressView("Loading forwarded ports…")
      }
    }
    .navigationTitle("Forwarded Ports")
    .task(id: machines.forwardsRevision) { await load() }
    .refreshable { await load() }
  }

  private func load() async {
    generation += 1
    let request = generation
    do {
      let result: ForwardedPorts = try await hub.get(path)
      guard request == generation else { return }
      ports = result
      failure = nil
    } catch {
      if request == generation && !Task.isCancelled { failure = error.localizedDescription }
    }
  }
}

private struct ForwardedPortRow: View {
  let row: ForwardedPorts.Reverse
  let closing: Bool
  let stop: () -> Void
  @State private var confirm = false

  var body: some View {
    VStack(alignment: .leading, spacing: 5) {
      Text("\(String(row.port)) · \(row.clientLabel) ← \(row.targetLabel)")
      if let project = row.project { Text(project).font(.callout) }
      Text(
        "Connections: \(row.connections) · Last used \(Date(timeIntervalSince1970: row.lastUsedAt / 1000), style: .relative) ago"
      )
      .font(.caption).foregroundStyle(.secondary)
      if closing {
        ProgressView()
      } else {
        Button("Stop Forwarding", role: .destructive) { confirm = true }
          .buttonStyle(.borderless)
          .confirmationDialog(
            "Close port \(String(row.port)) on \(row.clientLabel)?", isPresented: $confirm,
            titleVisibility: .visible
          ) {
            Button("Stop Forwarding", role: .destructive, action: stop)
          } message: {
            Text("This disconnects anyone using the port. The dev server keeps running.")
          }
      }
    }
  }
}
