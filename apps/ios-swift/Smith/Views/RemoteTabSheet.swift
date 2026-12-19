import SwiftUI

struct RemoteTabSheet: View {
  let api: RemoteTabs
  @Environment(\.dismiss) private var dismiss
  @State private var browsers: [RemoteTabs.Browser] = []
  @State private var browser: RemoteTabs.Browser?
  @State private var code = ""
  @State private var paired: Bool?
  @State private var forgetting = false
  @State private var listing: RemoteTabs.Listing?
  @State private var selection: RemoteTabs.Listing.Tab?
  @State private var busy = false
  @State private var failure: String?

  var body: some View {
    NavigationStack {
      List {
        if busy { ProgressView("Contacting Smith…") }
        if let failure { Text(failure).foregroundStyle(.red) }
        if let browser {
          if let listing, let selection {
            review(browser, listing, selection)
          } else {
            picker(browser)
          }
        } else {
          extensions
          Section("Share Manually") {
            Text("In Chrome on your computer, open the tab, click the Smith toolbar icon and choose this agent. The agent can use the tab with your logins until you stop sharing.")
            NavigationLink("Browser Extension Settings") { BrowserExtensionSettingsView(client: api.client) }
          }
        }
      }
      .disabled(busy)
      .navigationTitle(selection == nil ? "Remote tab sharing" : "Review Access")
      .navigationBarTitleDisplayMode(.inline)
      .toolbar {
        ToolbarItem(placement: .cancellationAction) { Button("Close") { dismiss() } }
        if selection == nil {
          ToolbarItem(placement: .primaryAction) {
            Button("Refresh", systemImage: "arrow.clockwise") { Task { await refresh() } }
              .disabled(busy)
          }
        }
      }
      .task { await refresh() }
    }
  }

  private var extensions: some View {
    Section {
      ForEach(browsers) { item in
        Button {
          browser = item
          Task { await refresh() }
        } label: {
          VStack(alignment: .leading) {
            Text(item.name)
            Text(!item.connected ? "Offline" : item.available ? "Available" : "Remote tab sharing is off")
              .font(.footnote).foregroundStyle(.secondary)
          }
        }
      }
      if !busy && browsers.isEmpty && failure == nil { Text("No paired Chrome extensions.") }
    } header: {
      Text("Choose a Chrome Extension")
    } footer: {
      Text("On your computer, open Options in the Smith Chrome extension. Turn on Remote tab sharing, generate a pairing code, then refresh here.")
    }
  }

  @ViewBuilder private func picker(_ item: RemoteTabs.Browser) -> some View {
    Section(item.name) {
      Button("Choose Another Extension") {
        browser = nil
        listing = nil
        paired = nil
        code = ""
        Task { await refresh() }
      }
      if !item.available {
        Text("Connect the extension, turn on Remote tab sharing in Options and refresh.")
      } else if paired == false {
        Text("Generate a pairing code in the Smith Chrome extension’s Options. Pair once per device and extension.")
        SecureField("8-digit pairing code", text: $code)
          .keyboardType(.numberPad)
          .textContentType(.oneTimeCode)
        Button("Pair This Device") {
          let submitted = code
          code = ""
          Task {
            await perform {
              try await api.pair(item.id, code: submitted)
              paired = true
              listing = try await api.list(item.id)
            }
          }
        }.disabled(code.count != 8 || !code.utf8.allSatisfy { (48...57).contains($0) })
      }
      if paired == true {
        Button("Forget This Device", role: .destructive) { forgetting = true }
          .confirmationDialog("Forget this device locally?", isPresented: $forgetting, titleVisibility: .visible) {
            Button("Forget", role: .destructive) {
              Task {
                await perform {
                  try api.forget(item.id)
                  paired = false
                  listing = nil
                }
              }
            }
          } message: {
            Text("This removes the pairing from this device only. To revoke access, turn off Remote tab sharing in Chrome.")
          }
      }
    }
    if let listing {
      Section("Choose a Tab") {
        if listing.tabs.isEmpty { Text("No eligible tabs. Open a regular website in Chrome and refresh.") }
        ForEach(listing.tabs) { tab in
          Button { selection = tab } label: { tabLabel(tab) }
        }
      }
    }
  }

  private func tabLabel(_ tab: RemoteTabs.Listing.Tab) -> some View {
    VStack(alignment: .leading, spacing: 4) {
      Text(verbatim: tab.displayTitle)
      Text(verbatim: tab.origin).font(.callout).foregroundStyle(.secondary)
    }
  }

  private func review(_ item: RemoteTabs.Browser, _ list: RemoteTabs.Listing, _ tab: RemoteTabs.Listing.Tab) -> some View {
    Group {
      Section("Tab in \(item.name)") { tabLabel(tab) }
      Section("Requesting Agent") {
        Text(verbatim: list.request.title)
        Text("\(list.request.agentId) on \(list.request.machineId)").foregroundStyle(.secondary)
        if !list.request.reason.isEmpty { Text(verbatim: list.request.reason) }
      }
      Section {
        Text("This agent can read and control the tab with your logins until you stop sharing in the Smith Chrome extension.")
        Button("Share") {
          Task {
            await perform {
              try await api.share(item.id, listing: list, tab: tab)
              dismiss()
            }
            selection = nil
            listing = nil
          }
        }
        Button("Cancel", role: .cancel) { selection = nil }
      }
    }
  }

  private func refresh() async {
    await perform {
      listing = nil
      guard !DemoServer.isDemo(api.client), !api.agentId.isEmpty else {
        throw APIError(status: 0, message: "Remote tab sharing requires a connected Smith agent.")
      }
      if let id = browser?.id { paired = try api.paired(id) }
      browsers = try await api.browsers()
      if let id = browser?.id {
        browser = browsers.first { $0.id == id }
        if browser == nil {
          code = ""
          paired = nil
          throw APIError(status: 0, message: "This extension is no longer paired with Smith.")
        }
        if paired == true && browser?.available == true { listing = try await api.list(id) }
      }
    }
  }

  private func perform(_ action: () async throws -> Void) async {
    guard !busy else { return }
    busy = true
    defer { busy = false }
    failure = nil
    do { try await action() } catch { failure = error.localizedDescription }
  }
}
