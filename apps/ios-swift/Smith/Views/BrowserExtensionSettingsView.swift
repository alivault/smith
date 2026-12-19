import Combine
import SwiftUI

private nonisolated struct ExtensionStatus: Decodable {
  struct Pair: Decodable, Identifiable {
    let id, name: String
    let createdAt: Double
    let lastSeenAt: Double?
    let connected: Bool

    var status: String {
      if connected { return "Connected" }
      guard let lastSeenAt else { return "Not connected yet" }
      return "Last seen \(Date(timeIntervalSince1970: lastSeenAt / 1000).formatted())"
    }
  }
  struct Share: Decodable {
    struct Tab: Decodable { let title, url: String }
    struct Agent: Decodable { let machineLabel, title: String }
    let extensionName: String
    let tab: Tab
    let agent: Agent?
  }
  struct Request: Decodable { let machineLabel, title, reason: String }
  let extensions: [Pair]
  let shares: [Share]
  let requests: [Request]
}

private nonisolated struct ExtensionCode: Decodable {
  let code: String
  let expiresAt: Double
  var expiry: Date { Date(timeIntervalSince1970: expiresAt / 1000) }
}

struct BrowserExtensionSettingsView: View {
  let client: SmithClient
  @Environment(\.scenePhase) private var phase
  @State private var status: ExtensionStatus?
  @State private var code: ExtensionCode?
  @State private var busy = false
  @State private var refreshing = false
  @State private var generation = 0
  @State private var failure: String?
  @State private var actionError: String?
  @State private var copied: String?
  private let path = "/api/browser/extensions"
  private let timer = Timer.publish(every: 3, on: .main, in: .common).autoconnect()

  var body: some View {
    List {
      if let failure { Text(failure).foregroundStyle(.red) }
      if let actionError { Text(actionError).foregroundStyle(.red) }
      pairing
      if let status {
        Section("Paired Extensions") {
          if status.extensions.isEmpty { Text("No paired extensions").foregroundStyle(.secondary) }
          ForEach(status.extensions) { pair in
            ExtensionPairRow(pair: pair) { Task { await remove(pair) } }
          }
        }.disabled(busy)
        Section("Shared Tabs") {
          ForEach(status.shares.indices, id: \.self) { index in
            let share = status.shares[index]
            VStack(alignment: .leading) {
              Text(share.tab.title.isEmpty ? share.tab.url : share.tab.title)
              Text(share.extensionName).font(.caption)
              Text(
                share.agent.map { "\($0.title) on \($0.machineLabel)" } ?? "Waiting for an agent"
              )
              .font(.footnote).foregroundStyle(.secondary)
            }
          }
        }
        Section("Agents Asking for a Tab") {
          ForEach(status.requests.indices, id: \.self) { index in
            let request = status.requests[index]
            VStack(alignment: .leading) {
              Text("\(request.title) · \(request.machineLabel)")
              Text(request.reason).font(.footnote).foregroundStyle(.secondary)
            }
          }
        }
      } else if failure == nil {
        ProgressView("Loading extensions…")
      }
      Section("Install on Your Computer") {
        Text(
          "In the Smith checkout, run `pnpm --filter @smith/chrome-extension build`. In `chrome://extensions`, enable Developer mode, choose Load unpacked, then select `apps/chrome-extension/dist`."
        )
        Text(
          "Open the extension’s options and enter the hub URL and code. To share a tab with your logins, open it in Chrome and choose the agent from the Smith toolbar icon."
        )
      }.font(.footnote).textSelection(.enabled)
    }
    .navigationTitle("Browser Extension")
    .task(id: phase) { if phase == .active { await refresh() } }
    .refreshable { await refresh() }
    .onReceive(timer) { _ in
      if phase == .active && !refreshing { Task { await refresh() } }
    }
  }

  private var pairing: some View {
    Section {
      Button {
        UIPasteboard.general.string = client.base.absoluteString
        copied = "Hub URL copied"
      } label: {
        Label(client.base.absoluteString, systemImage: "doc.on.doc")
      }.accessibilityHint("Copies the hub URL")
      if let code {
        TimelineView(.explicit([Date.now, code.expiry])) { context in
          if context.date < code.expiry {
            VStack(alignment: .leading) {
              Button {
                guard code.expiry > .now else { return }
                UIPasteboard.general.setItems(
                  [["public.utf8-plain-text": code.code]], options: [.expirationDate: code.expiry])
                copied = "Code copied"
              } label: {
                Label(code.code, systemImage: "doc.on.doc").font(.title2.monospaced())
                  .privacySensitive()
              }.accessibilityHint("Copies the code")
              Text("One use. Expires at \(code.expiry, style: .time).")
                .font(.footnote).foregroundStyle(.secondary)
            }
          } else {
            Text("Pairing code expired").foregroundStyle(.secondary)
          }
        }
      }
      Button(code == nil ? "Pair a New Extension" : "New Pairing Code") { Task { await pair() } }
        .disabled(busy || status == nil)
      if busy { ProgressView() }
    } header: {
      Text("Pair")
    } footer: {
      if let copied { Text(copied) }
    }
  }

  private func refresh() async {
    guard !refreshing, !busy else { return }
    refreshing = true
    defer { refreshing = false }
    let request = generation
    do {
      let next: ExtensionStatus = try await client.get(path)
      guard request == generation else { return }
      if let status,
        next.extensions.contains(where: { entry in !status.extensions.contains { $0.id == entry.id }
          })
      {
        code = nil
        copied = nil
      }
      status = next
      failure = nil
    } catch {
      if !Task.isCancelled && request == generation { failure = error.localizedDescription }
    }
  }

  private func pair() async {
    busy = true
    actionError = nil
    copied = nil
    defer { busy = false }
    do { code = try await client.post(path + "/code", as: ExtensionCode.self) } catch {
      actionError = error.localizedDescription
    }
  }

  private func remove(_ entry: ExtensionStatus.Pair) async {
    busy = true
    generation += 1
    actionError = nil
    defer { busy = false }
    do { status = try await client.delete(path + "/" + entry.id, as: ExtensionStatus.self) } catch {
      actionError = error.localizedDescription
    }
  }
}

private struct ExtensionPairRow: View {
  let pair: ExtensionStatus.Pair
  let remove: () -> Void
  @State private var confirm = false

  var body: some View {
    VStack(alignment: .leading, spacing: 5) {
      Text(pair.name)
      Text(
        "\(pair.status) · Paired \(Date(timeIntervalSince1970: pair.createdAt / 1000), style: .date)"
      )
      .font(.footnote).foregroundStyle(.secondary)
      Button("Remove", role: .destructive) { confirm = true }.buttonStyle(.borderless)
        .confirmationDialog(
          "Remove \(pair.name)?", isPresented: $confirm, titleVisibility: .visible
        ) {
          Button("Remove Extension", role: .destructive, action: remove)
        } message: {
          Text("It must pair again to connect.")
        }
    }
  }
}
