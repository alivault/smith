import SwiftUI

extension AgentAPI {
  var panelQuery: [(String, String)] {
    [("context", context), (isDraft ? "agentKey" : "agent", agentPath)]
  }

  var draftFolder: String? { isDraft ? String(agentPath.dropFirst("draft:".count)) : nil }

  func chooseProfile(_ profile: String) async throws -> String {
    struct Response: Decodable { var profile: String }
    var body: [String: JSONValue] = ["profile": .string(profile)]
    if let draftFolder { body["cwd"] = .string(draftFolder) }
    return try await client.post("/api/agent/profile", body, query: panelQuery, as: Response.self)
      .profile
  }
}

private struct ToolProfiles: Decodable {
  var current: String?
  var profiles: [[String: JSONValue]]
  var names: [String] { profiles.compactMap { $0["name"]?.string } }
  func description(_ name: String) -> String {
    profiles.first { $0["name"]?.string == name }?["description"]?.string ?? name
  }

  var custom: [String: JSONValue]?

  var editable: String {
    if let custom { return JSONValue.object(custom).pretty }
    // Servers through 3.2.12 only return the effective list.
    var values: [String: JSONValue] = [:]
    for var profile in profiles {
      guard let name = profile.removeValue(forKey: "name")?.string,
        !["full", "builder", "researcher", "reviewer", "read-only"].contains(name)
      else { continue }
      values[name] = .object(profile)
    }
    return JSONValue.object(values).pretty
  }
}

struct ToolProfilesView: View {
  let client: SmithClient
  @State private var request = SettingsRequest<ToolProfiles>()
  @State private var editing = false
  @State private var text = ""
  @State private var confirm = false
  @State private var saveError: String?

  var body: some View {
    List {
      request.status(retry: load)
      if let profiles = request.value {
        Section {
          Button("Edit Your Profiles") {
            text = profiles.editable
            saveError = nil
            editing = true
          }
        } footer: {
          Text(
            "Profiles control which tools an agent can use. Tools that stay enabled still run without approval."
          )
        }
        ForEach(profiles.names, id: \.self) { name in
          DisclosureGroup {
            if let entry = profiles.profiles.first(where: { $0["name"]?.string == name }) {
              Text(JSONValue.object(entry).pretty).font(.caption.monospaced()).textSelection(
                .enabled)
            }
          } label: {
            VStack(alignment: .leading) {
              Text(name)
              Text(profiles.description(name)).font(.footnote).foregroundStyle(.secondary)
            }
          }
        }
      }
    }
    .navigationTitle("Tool Profiles")
    .task { await load() }
    .refreshable { await load() }
    .sheet(isPresented: $editing) {
      NavigationStack {
        Form {
          Section {
            if let saveError { Text(saveError).foregroundStyle(.red) }
            TextEditor(text: $text).font(.callout.monospaced()).autocorrectionDisabled()
              .textInputAutocapitalization(.never).frame(minHeight: 260)
          } footer: {
            Text(
              "Enter a JSON object by profile name. For example: {\"notes\": {\"description\": \"Notes\", \"removeTools\": [\"browser\"]}}. You can also set extensions, instructions and bash (sandbox or sandbox-net)."
            )
            if request.value?.custom == nil {
              Text("This older server does not list overrides of built-in profiles separately. Add any overrides you want to keep before saving.")
            }
          }
        }
        .navigationTitle("Edit Profiles").navigationBarTitleDisplayMode(.inline)
        .toolbar {
          ToolbarItem(placement: .cancellationAction) { Button("Cancel") { editing = false } }
          ToolbarItem(placement: .confirmationAction) { Button("Save") { confirm = true } }
        }
        .disabled(request.busy)
        .interactiveDismissDisabled(request.busy)
        .confirmationDialog(
          "Replace custom profiles and any built-in overrides on this machine?",
          isPresented: $confirm, titleVisibility: .visible
        ) {
          Button("Replace Profiles", role: .destructive) { Task { await save() } }
        }
      }
    }
  }

  private func load() async { await request.run { try await client.get("/api/profiles") } }

  private func save() async {
    guard
      let values = try? JSONDecoder().decode(
        [String: [String: JSONValue]].self, from: Data(text.utf8))
    else {
      saveError =
        "Enter a JSON object containing one object per profile. Use {} to clear all custom profiles."
      return
    }
    await request.run {
      try await client.post(
        "/api/settings/profiles", ["profiles": .object(values.mapValues(JSONValue.object))],
        as: ToolProfiles.self)
    }
    saveError = request.error
    if saveError == nil { editing = false }
  }
}

/// Used both by the Agent tab and the new-agent sheet. A draft owns the
/// profile on the server, in the same viewer context as the first prompt.
struct AgentProfileSection: View {
  let store: ConversationStore
  var body: some View {
    if !DemoServer.isDemo(store.client) {
      ProfileControls(store: store).id(ObjectIdentifier(store))
    }
  }
}

private struct ProfileControls: View {
  let store: ConversationStore
  @State private var request = SettingsRequest<ToolProfiles>()
  @State private var showPrompt = false
  @State private var showMCP = false
  @State private var showProfiles = false

  var body: some View {
    Section("Tools and Instructions") {
      request.status(retry: load)
      if let profiles = request.value, let current = profiles.current {
        Picker("Tool Profile", selection: Binding(get: { current }, set: { select($0) })) {
          ForEach(profiles.names, id: \.self) { name in Text(name).tag(name) }
        }
        .pickerStyle(.menu)
        Text(profiles.description(current)).font(.footnote).foregroundStyle(.secondary)
      }
      Button(store.api.isDraft ? "Preview System Prompt" : "System Prompt and Instructions") {
        showPrompt = true
      }
      // Present on a single row, not the section: List distributes section
      // modifiers to its rows, which can present the same sheet repeatedly.
      .sheet(isPresented: $showPrompt) {
        NavigationStack {
          SystemPromptView(store: store, profile: request.value?.current)
            .toolbar { Button("Done") { showPrompt = false } }
        }
      }
      Button("Manage Tool Profiles") { showProfiles = true }
        .sheet(isPresented: $showProfiles, onDismiss: { Task { await load() } }) {
          NavigationStack {
            ToolProfilesView(client: store.client).toolbar {
              Button("Done") { showProfiles = false }
            }
          }
        }
      if !store.api.isDraft {
        Button("MCP Servers") { showMCP = true }
          .sheet(isPresented: $showMCP) {
            NavigationStack {
              MCPSettingsView(client: store.client).toolbar { Button("Done") { showMCP = false } }
            }
          }
      }
    }
    .disabled(request.busy)
    .task { if request.value == nil && request.error == nil { await load() } }
    .onChange(of: store.panel?.profile) { _, name in if let name { request.value?.current = name } }
  }

  private func load() async {
    await request.run { try await store.client.get("/api/profiles", store.api.panelQuery) }
  }

  private func select(_ name: String) {
    guard var profiles = request.value, name != profiles.current else { return }
    Task {
      await request.run {
        profiles.current = try await store.api.chooseProfile(name)
        if !store.api.isDraft { store.refreshPanel() }
        return profiles
      }
    }
  }
}
