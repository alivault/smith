import SwiftUI

struct DevServersView: View {
  let client: SmithClient
  @State private var preview: DevServer?

  var body: some View {
    DevServerPicker(client: client) { preview = $0 }
      .sheet(item: $preview) { server in
        DevServerPreview(server: server, hub: client.on(SmithClient.localMachine))
      }
  }
}

struct DevServerPicker: View {
  let client: SmithClient
  var current: DevServer?
  let open: (DevServer) -> Void
  @Environment(MachinesStore.self) private var machines
  @State private var servers: [DevServer] = []
  @State private var loading = false
  @State private var failure: String?
  @State private var machine: String
  @State private var address: String
  @State private var checking = false
  @State private var problem: String?

  init(client: SmithClient, current: DevServer? = nil, open: @escaping (DevServer) -> Void) {
    self.client = client
    self.current = current
    self.open = open
    _machine = State(initialValue: current?.machineId ?? client.machine)
    _address = State(initialValue: current.map { "localhost:\($0.port)\($0.path)" } ?? "")
  }

  var body: some View {
    List {
      Section {
        if machines.multiple {
          Picker("Machine", selection: $machine) {
            ForEach(machines.machines) { machine in Text(machine.name).tag(machine.id) }
          }
        }
        TextField("Port or localhost address", text: $address)
          .textInputAutocapitalization(.never).autocorrectionDisabled().keyboardType(.URL)
          .submitLabel(.go).onSubmit { check() }
        if let problem { Text(problem).foregroundStyle(.red) }
        if checking {
          ProgressView("Checking port…")
        } else {
          Button("Open Preview") { check() }.disabled(
            address.isEmpty || machines.machine(machine)?.reachable == false)
        }
      } footer: {
        Text("Enter a port like 5173 or a local address like localhost:5173/settings.")
      }
      .disabled(checking)
      .onChange(of: machine) { problem = nil }
      .onChange(of: address) { problem = nil }
      if loading { ProgressView("Looking for dev servers…") }
      if let failure {
        Text(failure).foregroundStyle(.red)
        Button("Retry") { Task { await load() } }
      } else if servers.isEmpty && !loading {
        Text("No dev servers found.").foregroundStyle(.secondary)
      }
      serverRows(servers.filter(\.listening), title: "Running")
      serverRows(servers.filter { !$0.listening }, title: "Stopped · Tap to Check Again")
      Section { NavigationLink("Forwarded Ports") { ForwardedPortsView(hub: machines.hub) } }
    }
    .navigationTitle("Dev Servers")
    .navigationBarTitleDisplayMode(.inline)
    .task { await load() }
    .refreshable { await load() }
  }

  private func serverRows(_ rows: [DevServer], title: String) -> some View {
    Section(title) {
      ForEach(rows) { server in
        Button {
          if server.listening {
            open(server)
          } else {
            address = "localhost:\(server.port)\(server.path)"
            machine = server.machineId
            check()
          }
        } label: {
          HStack {
            VStack(alignment: .leading) {
              Text(server.remoteText)
              if let label = server.label {
                Text(label).font(.footnote).foregroundStyle(.secondary)
              }
              if server.path != "/" { Text(server.path).font(.caption).foregroundStyle(.secondary) }
            }
            Spacer()
            if server.id == current?.id { Image(systemName: "checkmark") }
          }
        }.disabled(checking || machines.machine(server.machineId)?.reachable == false)
      }
    }
  }

  private func load() async {
    guard !loading else { return }
    loading = true
    defer { loading = false }
    do {
      servers = try await machines.hub.devServers()
      failure = nil
    } catch { if !Task.isCancelled { failure = error.localizedDescription } }
  }

  private func check() {
    guard !checking else { return }
    guard
      let server = DevServer.local(
        address, machine: machine, label: machines.machine(machine)?.name ?? machine)
    else {
      problem = "Enter a port from 1 to 65535 or a localhost address."
      return
    }
    checking = true
    problem = nil
    Task {
      defer { checking = false }
      do {
        if try await client.on(server.machineId).listening(port: server.port) {
          open(server)
        } else {
          problem = "Nothing is listening on \(server.remoteText)."
        }
      } catch { problem = error.localizedDescription }
    }
  }
}
