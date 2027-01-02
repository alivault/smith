import SwiftUI

struct ProjectPicker: View {
  @Environment(MachinesStore.self) private var machines
  @Environment(\.dismiss) private var dismiss
  var onlyMachine: String?
  let selected: ProjectRef?
  let choose: (ProjectRef) async throws -> Void
  @State private var query = ""
  @State private var folders: [FoundFolder] = []
  @State private var checks: [String: PathCheck] = [:]
  @State private var searching = false
  @State private var busy = false
  @State private var error: String?
  @FocusState private var searchFocused: Bool

  private var adds: Bool { onlyMachine == nil }

  private var folderMachines: [FolderMachine] {
    let first = onlyMachine ?? selected?.machine ?? SmithClient.localMachine
    let shown = machines.machines.filter { ($0.isLocal || $0.enabled) && (adds || $0.id == onlyMachine) }
    return (shown.filter { $0.id == first } + shown.filter { $0.id != first }).map { machine in
      let store = machines.store(machine.id)
      return FolderMachine(
        id: machine.id, name: machine.name, online: machine.reachable, projects: store.projectsByLastUse,
        otherFolders: store.unlistedProjects)
    }
  }

  var body: some View {
    let found = ProjectSearch(machines: folderMachines, query: query)
    let typed = found.typedFolders(checks)
    List {
      if !typed.isEmpty {
        Section { ForEach(typed) { typedRow($0, path: found.query) } }
      }
      ForEach(found.machines) { machine in
        let projects = found.projects(of: machine)
        if !projects.isEmpty {
          Section {
            ForEach(projects, id: \.self) { project in
              projectRow(ProjectRef(machine.id, project), machine: machine)
            }
          } header: {
            if machines.multiple { heading(machine) }
          }
        }
      }
      ForEach(found.machines) { machine in
        let listed = Set(found.projects(of: machine).map(ProjectSearch.shown))
        let own = folders.filter {
          $0.ref.machine == machine.id && !listed.contains(ProjectSearch.shown($0.ref.project ?? ""))
        }
        if !own.isEmpty {
          Section(machines.multiple ? "Folders on \(machine.name)" : "Folders") {
            ForEach(own) { folder in folderRow(folder.ref) }
          }
        }
      }
      if searching && folders.isEmpty {
        ProgressView().frame(maxWidth: .infinity).listRowBackground(Color.clear)
      }
    }
    .overlay {
      if isEmpty(found) && !searching {
        if query.isEmpty {
          ContentUnavailableView("No Projects", icon: .folder, description: Text("Search for a folder, or paste a path."))
        } else {
          ContentUnavailableView.search(text: query)
        }
      }
    }
    .disabled(busy)
    .searchable(text: $query, placement: .navigationBarDrawer(displayMode: .always), prompt: "Search or Paste a Path")
    .searchFocused($searchFocused)
    .textInputAutocapitalization(.never)
    .autocorrectionDisabled()
    .navigationTitle(adds ? "Project" : "Move Agent")
    .navigationBarTitleDisplayMode(.inline)
    .toolbar {
      if adds {
        ToolbarItem(placement: .primaryAction) {
          Button("Add Project", icon: .add) { searchFocused = true }
        }
      }
    }
    .task(id: query) { await search() }
    .alert("Could Not Use This Folder", isPresented: Binding(get: { error != nil }, set: { if !$0 { error = nil } })) {
      Button("OK", role: .cancel) {}
    } message: {
      Text(error ?? "")
    }
  }

  private func isEmpty(_ found: ProjectSearch) -> Bool {
    folders.isEmpty && found.typedFolders(checks).isEmpty && found.machines.allSatisfy { found.projects(of: $0).isEmpty }
  }

  private func heading(_ machine: FolderMachine) -> some View {
    HStack {
      Text(machine.name)
      if !machine.online {
        Spacer()
        Text("Offline")
      }
    }
  }

  private func projectRow(_ ref: ProjectRef, machine: FolderMachine) -> some View {
    let isListed = machine.projects.contains(ref.project ?? "")
    return Button {
      if isListed { finish { ref } } else { use(ref, create: false) }
    } label: {
      HStack {
        ProjectLabel(project: ref.project ?? "")
        if ref == selected {
          Image(icon: .check).foregroundStyle(.tint).accessibilityLabel("Selected")
        }
      }
      .contentShape(.rect)
    }
    .tint(.primary)
    .environment(machines.store(ref.machine))
    .disabled(!machine.online)
    .swipeActions {
      if adds && isListed && ref != selected && machine.online && machines.store(ref.machine).canChangeProjects {
        Button("Remove", role: .destructive) {
          withAnimation { machines.store(ref.machine).removeProject(ref.project ?? "") }
        }
      }
    }
    .accessibilityIdentifier("project-row")
  }

  private func folderRow(_ ref: ProjectRef) -> some View {
    Button {
      use(ref, create: false)
    } label: {
      ProjectLabel(project: ref.project ?? "").contentShape(.rect)
    }
    .tint(.primary)
    .environment(machines.store(ref.machine))
  }

  private func typedRow(_ folder: TypedFolder, path: String) -> some View {
    Button {
      use(ProjectRef(folder.machine.id, path), create: folder.state == .create)
    } label: {
      Label {
        VStack(alignment: .leading, spacing: 2) {
          Text("\(folder.state == .create ? "Create" : adds ? "Add" : "Move to") \(Format.shortPath(path))")
            .lineLimit(1)
            .truncationMode(.middle)
          if let note = note(folder) {
            Text(note).font(.subheadline).foregroundStyle(.secondary)
          }
        }
      } icon: {
        Image(icon: .add)
      }
    }
    .disabled(folder.state != .add && folder.state != .create)
  }

  private func note(_ folder: TypedFolder) -> String? {
    if case .blocked(let reason) = folder.state { return reason }
    return machines.multiple ? folder.machine.name : nil
  }

  private func use(_ ref: ProjectRef, create: Bool) {
    finish {
      let store = machines.store(ref.machine)
      let path = try await store.client.resolveFolder(ref.project ?? "", create: create)
      if adds { try await store.addProject(path) }
      return ProjectRef(ref.machine, path)
    }
  }

  private func finish(_ find: @escaping () async throws -> ProjectRef) {
    guard !busy else { return }
    busy = true
    Task {
      defer { busy = false }
      do {
        try await choose(try await find())
        dismiss()
      } catch { self.error = error.localizedDescription }
    }
  }

  private func search() async {
    let found = ProjectSearch(machines: folderMachines, query: query)
    folders = []
    checks = [:]
    searching = false
    guard !found.query.isEmpty else { return }
    try? await Task.sleep(for: .milliseconds(150))
    guard !Task.isCancelled else { return }
    searching = true
    await withTaskGroup(of: (String, [FoundFolder], PathCheck?).self) { group in
      for id in found.isPath ? found.machinesWithPath : found.machinesToSearch {
        let client = machines.store(id).client
        group.addTask {
          async let folders = client.folders(matching: found)
          async let check = found.isPath ? client.checkFolder(found.query) : nil
          return (id, await folders, await check)
        }
      }
      for await (id, more, check) in group where !Task.isCancelled {
        folders += more
        checks[id] = check
      }
    }
    if !Task.isCancelled { searching = false }
  }
}

struct ProjectLabel: View {
  let project: String
  var detail: String?

  var body: some View {
    HStack(spacing: 12) {
      ProjectIcon(project: project)
      VStack(alignment: .leading, spacing: 2) {
        Text(Format.projectName(project))
          .lineLimit(1)
        Text(detail ?? Format.shortPath(project))
          .font(.subheadline)
          .foregroundStyle(.secondary)
          .lineLimit(1)
          .truncationMode(.middle)
      }
      .frame(maxWidth: .infinity, alignment: .leading)
    }
    .accessibilityElement(children: .combine)
  }
}
