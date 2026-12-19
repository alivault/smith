import SwiftUI
import UniformTypeIdentifiers

/// Put this in the machine environment once, above the tabs. Only send changes:
/// another client may have set the browser's appearance in the meantime.
struct BrowserColorSchemeSync: View {
  @Environment(MachinesStore.self) private var machines
  @Environment(\.colorScheme) private var appearance
  @Environment(\.scenePhase) private var phase
  @State private var sent: [SmithClient: String] = [:]

  var body: some View {
    let scheme = appearance == .dark ? "dark" : "light"
    let targets = machines.reachable.filter {
      $0.isLocal || $0.features?.contains("browser-color-scheme") == true
    }.map { machines.hub.on($0.id) }
    Color.clear.frame(width: 0, height: 0)
      .task(
        id: [scheme, String(phase == .active)]
          + targets.map { $0.url("/api/browser/color-scheme").absoluteString }
      ) {
        guard phase == .active, !DemoServer.isDemo(machines.hub) else { return }
        do { try await Task.sleep(for: .milliseconds(400)) } catch { return }
        sent = sent.filter { targets.contains($0.key) }
        await withTaskGroup(of: SmithClient?.self) { group in
          for client in targets where sent[client] != scheme {
            group.addTask {
              do {
                try await client.post("/api/browser/color-scheme", ["scheme": .string(scheme)])
                return client
              } catch { return nil }
            }
          }
          for await result in group {
            if let result, !Task.isCancelled { sent[result] = scheme }
          }
        }
      }
  }
}

struct CookieOffer: View {
  let client: SmithClient
  let start: () -> Void
  @State private var show = false
  private static var deferred = Set<SmithClient>()
  private var key: String { "cookie-offer:\(client.base.absoluteString):\(client.machine)" }

  var body: some View {
    VStack {
      if show {
        VStack(alignment: .leading, spacing: 6) {
          Text("Stay signed in to your sites").bold()
          Text(
            "Choose which sites to share with all agents on this machine. Passwords aren’t imported."
          )
          ViewThatFits(in: .horizontal) {
            HStack { actions }
            VStack(alignment: .leading) { actions }
          }
        }
        .font(.footnote).padding(12).glassEffect(in: .rect(cornerRadius: 12))
      }
    }
    .task(id: client) {
      guard !Self.deferred.contains(client), !AppDefaults.for(client).bool(forKey: key),
        let status: BrowserCookies = try? await client.get(BrowserCookies.path)
      else { return }
      show = !status.imported
    }
  }

  @ViewBuilder private var actions: some View {
    Button("Import Cookies") {
      hide()
      start()
    }.buttonStyle(.borderedProminent)
    Button("Not Now") { hide() }
    Button("Don’t Show Again") {
      AppDefaults.for(client).set(true, forKey: key)
      hide()
    }
  }

  private func hide() {
    Self.deferred.insert(client)
    show = false
  }
}

struct BrowserFileChooser: View {
  let session: BrowserSession
  let multiple: Bool
  @State private var picking = false
  @State private var page: BrowserTab?
  @State private var sending = false
  @State private var failure: String?

  var body: some View {
    VStack {
      if sending {
        ProgressView("Sending…")
      } else {
        HStack {
          Button(multiple ? "Choose Files" : "Choose File") {
            page = session.state?.activeTab
            picking = true
          }.buttonStyle(
            .borderedProminent)
          Button("Cancel") { session.send(["type": "cancel_files"]) }.buttonStyle(.bordered)
        }.disabled(!session.connected)
      }
      if let failure { Text(failure).font(.footnote).foregroundStyle(.red) }
    }
    .padding(10).glassEffect(in: .rect(cornerRadius: 12))
    .fileImporter(
      isPresented: $picking, allowedContentTypes: [.data], allowsMultipleSelection: multiple
    ) { result in
      Task {
        sending = true
        failure = nil
        defer { sending = false }
        do {
          let urls = try result.get()
          let files = try await Task.detached(priority: .userInitiated) { try Self.encode(urls) }
            .value
          try await session.sendFiles(files, to: page)
        } catch { failure = error.localizedDescription }
      }
    }
  }

  // Base64 and JSON must fit in the server's 64 MiB socket message.
  private nonisolated static func encode(_ urls: [URL]) throws -> [[String: String]] {
    var remaining = 47 * 1024 * 1024
    return try urls.map { url in
      let scoped = url.startAccessingSecurityScopedResource()
      defer { if scoped { url.stopAccessingSecurityScopedResource() } }
      let info = try url.resourceValues(forKeys: [.contentTypeKey, .fileSizeKey])
      let tooLarge = APIError(status: 413, message: "Choose files smaller than 47 MB in total.")
      guard (info.fileSize ?? 0) <= remaining else { throw tooLarge }
      let data = try Data(contentsOf: url, options: .mappedIfSafe)
      remaining -= data.count
      guard remaining >= 0 else { throw tooLarge }
      return [
        "name": url.lastPathComponent,
        "mimeType": info.contentType?.preferredMIMEType ?? "application/octet-stream",
        "data": data.base64EncodedString(),
      ]
    }
  }
}
