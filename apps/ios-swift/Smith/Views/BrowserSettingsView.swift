import SwiftUI

/// The hub pairs extensions. Cookie access and browser appearance belong to a machine.
struct BrowserSettingsView: View {
  let client: SmithClient
  @Environment(MachinesStore.self) private var machines
  @State private var status: BrowserCookies?
  @State private var failure: String?
  @State private var importing = false
  @State private var removing = false
  @State private var busy = false

  var body: some View {
    let machine = machines.machine(client.machine)
    List {
      Section {
        if let status {
          LabeledContent("Imported cookies", value: String(status.count))
          if let source = status.source {
            Text("\(source.browserName) · \(source.profileName)")
            if let date = status.importedAt,
              let parsed = try? Date.ISO8601FormatStyle(includingFractionalSeconds: true).parse(
                date)
            {
              LabeledContent("Imported", value: parsed.formatted())
            }
          }
          Button("Import Cookies…") { importing = true }
          if status.imported {
            Button("Remove Imported Cookies", role: .destructive) { removing = true }
              .confirmationDialog(
                "Remove imported cookies?", isPresented: $removing, titleVisibility: .visible
              ) {
                Button("Remove Cookies", role: .destructive) { Task { await load(remove: true) } }
              } message: {
                Text("Each session keeps its own cookies.")
              }
          }
        }
        if busy { ProgressView() }
        if let failure {
          Text(failure).foregroundStyle(.red)
          Button("Retry") { Task { await load() } }
        }
      } header: {
        Text(machine?.name ?? client.machine)
      } footer: {
        Text(
          "All agents on this machine can use imported sign-ins. A session’s own cookies take priority. Passwords are not imported."
        )
      }.disabled(busy || machine?.reachable == false)
      Section {
        NavigationLink("Browser Extension") { BrowserExtensionSettingsView(client: client) }
        NavigationLink("Dev Servers") { DevServersView(client: client) }
      }
    }
    .navigationTitle("Browser")
    .task(id: client) { await load() }
    .sheet(isPresented: $importing) {
      CookieImportView(client: client) {
        status = $0
        failure = nil
      }
    }
  }

  private func load(remove: Bool = false) async {
    busy = true
    defer { busy = false }
    do {
      if remove {
        status = try await client.delete(BrowserCookies.path, as: BrowserCookies.self)
      } else {
        status = try await client.get(BrowserCookies.path)
      }
      failure = nil
    } catch { failure = error.localizedDescription }
  }
}

nonisolated struct BrowserCookies: Decodable {
  static let path = "/api/browser/cookies"
  struct Source: Decodable { let browserName, profileName: String }
  let source: Source?
  let importedAt: String?
  let imported: Bool
  let count: Int
}

private nonisolated struct BrowserProfiles: Decodable {
  struct Computer: Decodable { let name, platform: String }
  struct Profile: Decodable, Identifiable { let id, browser, browserName, name: String }
  let computer: Computer?
  let profiles: [Profile]
}

private nonisolated struct BrowserSites: Decodable {
  struct Site: Decodable {
    let domain: String
    let count: Int
    let tag: String?
  }
  let profile: BrowserProfiles.Profile
  let sites: [Site]
  let warning: String?
}

struct CookieImportView: View {
  let client: SmithClient
  let saved: (BrowserCookies) -> Void
  @Environment(\.dismiss) private var dismiss
  @State private var profiles: BrowserProfiles?
  @State private var result: BrowserSites?
  @State private var selected = Set<String>()
  @State private var filter = ""
  @State private var busy = false
  @State private var failure: String?
  @State private var confirm = false

  var body: some View {
    NavigationStack {
      List {
        if let result {
          sites(result)
        } else if let profiles {
          Section {
            if profiles.profiles.isEmpty { Text("No supported browser profiles found.") }
            ForEach(profiles.profiles) { profile in
              Button {
                Task { await read(profile) }
              } label: {
                VStack(alignment: .leading, spacing: 3) {
                  Text("\(profile.browserName) · \(profile.name)")
                  if profile.browser != "firefox", let computer = profiles.computer {
                    if computer.platform == "darwin" || computer.platform == "linux" {
                      Text(
                        "You may have to unlock the \(computer.platform == "darwin" ? "keychain" : "keyring") on \(computer.name), not on this device."
                      )
                      .font(.footnote).foregroundStyle(.secondary)
                    }
                  }
                }
              }
            }
          } header: {
            Text("Choose a profile on \(profiles.computer?.name ?? client.machine)")
          } footer: {
            Text("Choose a browser profile to list sites. Cookie values stay on that machine.")
          }
        }
        if busy { ProgressView(result == nil ? "Reading…" : "Importing…") }
      }
      .disabled(busy)
      .navigationTitle(result == nil ? "Import Cookies" : "Select Sites")
      .navigationBarTitleDisplayMode(.inline)
      .toolbar {
        ToolbarItem(placement: .cancellationAction) {
          Button(result == nil ? "Cancel" : "Back") {
            if result == nil {
              dismiss()
            } else {
              result = nil
              filter = ""
            }
          }.disabled(busy && result != nil)
        }
        if let result {
          ToolbarItem(placement: .confirmationAction) {
            Button("Import") { confirm = true }
              .disabled(busy || selected.isEmpty)
              .confirmationDialog(
                "Import cookies from \(selected.count) sites?", isPresented: $confirm,
                titleVisibility: .visible
              ) {
                Button("Import Cookies") { Task { await save(result) } }
              } message: {
                Text(
                  "Every agent on \(profiles?.computer?.name ?? client.machine) can use your signed-in accounts for these sites."
                )
              }
          }
        }
      }
      .alert(
        "Cookie Import",
        isPresented: Binding(get: { failure != nil }, set: { if !$0 { failure = nil } })
      ) {
        if profiles == nil { Button("Retry") { Task { await load() } } }
        Button("OK", role: .cancel) {}
      } message: {
        Text(failure ?? "")
      }
    }
    .task { await load() }
    .interactiveDismissDisabled(busy && result != nil)
  }

  @ViewBuilder private func sites(_ result: BrowserSites) -> some View {
    let shown = result.sites.filter {
      filter.isEmpty || $0.domain.localizedCaseInsensitiveContains(filter)
        || $0.tag?.localizedCaseInsensitiveContains(filter) == true
    }
    let all = shown.allSatisfy { selected.contains($0.domain) }
    Section {
      if let warning = result.warning { Text(warning).foregroundStyle(.orange) }
      TextField("Filter sites", text: $filter).autocorrectionDisabled().textInputAutocapitalization(
        .never)
      Button(all ? "Deselect Shown" : "Select All Shown") {
        if all {
          selected.subtract(shown.map(\.domain))
        } else {
          selected.formUnion(shown.map(\.domain))
        }
      }.disabled(shown.isEmpty)
    } header: {
      Text("\(result.profile.browserName) · \(result.profile.name)")
    }
    Section("\(selected.count) of \(result.sites.count) selected") {
      if shown.isEmpty { Text(result.sites.isEmpty ? "No cookies found." : "No sites match.") }
      ForEach(shown, id: \.domain) { site in
        Button {
          if selected.contains(site.domain) {
            selected.remove(site.domain)
          } else {
            selected.insert(site.domain)
          }
        } label: {
          HStack {
            Image(systemName: selected.contains(site.domain) ? "checkmark.circle.fill" : "circle")
              .foregroundStyle(.tint)
            VStack(alignment: .leading) {
              Text(site.domain)
              if let tag = site.tag { Text(tag).font(.footnote).foregroundStyle(.orange) }
            }
            Spacer()
            Text(String(site.count)).foregroundStyle(.secondary)
          }
        }.buttonStyle(.plain).accessibilityAddTraits(
          selected.contains(site.domain) ? .isSelected : [])
      }
    }
  }

  private func load() async {
    busy = true
    defer { busy = false }
    do { profiles = try await client.get(BrowserCookies.path + "/profiles") } catch {
      failure = error.localizedDescription
    }
  }

  private func read(_ profile: BrowserProfiles.Profile) async {
    busy = true
    defer { busy = false }
    do {
      let sites = try await client.post(
        BrowserCookies.path + "/sites", ["profileId": .string(profile.id)], timeout: 120,
        as: BrowserSites.self)
      result = sites
      selected = Set(sites.sites.map(\.domain))
    } catch { failure = error.localizedDescription }
  }

  private func save(_ sites: BrowserSites) async {
    busy = true
    defer { busy = false }
    do {
      let domains = sites.sites.map(\.domain).filter { selected.contains($0) }
      let imported = try await client.post(
        BrowserCookies.path + "/import",
        [
          "profileId": .string(sites.profile.id), "domains": .array(domains.map(JSONValue.string)),
        ], timeout: 120, as: BrowserCookies.self)
      saved(imported)
      dismiss()
    } catch { failure = error.localizedDescription }
  }
}
