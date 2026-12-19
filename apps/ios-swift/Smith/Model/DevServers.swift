import Foundation

/// A dev server that an agent's job or browser announced on a machine of
/// the hub (`GET /api/preview/forward`, the list of `smith forward`;
/// `ForwardableServer` in `server/src/services/preview-tunnel.ts`).
nonisolated struct DevServer: Decodable, Hashable, Identifiable, Sendable {
  var port: Int
  var path: String
  /// The project folder of the agent that announced it.
  var cwd: String
  var agentId: String?
  /// The job name, or "Agent browser".
  var label: String?
  /// Milliseconds since 1970: when it was last announced.
  var seenAt: Double
  var listening: Bool
  var machineId: String
  var machineLabel: String
  /// The project folder's name.
  var project: String
  /// Only a port entered by the user may request an unlisted tunnel.
  var explicit = false

  var id: String { "\(machineId):\(port)" }

  enum CodingKeys: String, CodingKey {
    case port, path, cwd, agentId, label, seenAt, listening, machineId, machineLabel, project
  }

  init(from decoder: any Decoder) throws {
    let c = try decoder.container(keyedBy: CodingKeys.self)
    port = try c.decode(Int.self, forKey: .port)
    path = (try? c.decode(String.self, forKey: .path)) ?? "/"
    cwd = (try? c.decode(String.self, forKey: .cwd)) ?? ""
    agentId = try? c.decode(String.self, forKey: .agentId)
    label = try? c.decode(String.self, forKey: .label)
    seenAt = (try? c.decode(Double.self, forKey: .seenAt)) ?? 0
    listening = (try? c.decode(Bool.self, forKey: .listening)) ?? false
    machineId = (try? c.decode(String.self, forKey: .machineId)) ?? SmithClient.localMachine
    machineLabel = (try? c.decode(String.self, forKey: .machineLabel)) ?? ""
    project = (try? c.decode(String.self, forKey: .project)) ?? ""
  }

  init(
    port: Int, path: String = "/", cwd: String = "", agentId: String? = nil, label: String? = nil,
    seenAt: Double = 0, listening: Bool = true, machineId: String = SmithClient.localMachine,
    machineLabel: String = "", project: String = "", explicit: Bool = false
  ) {
    self.port = port
    self.path = path
    self.cwd = cwd
    self.agentId = agentId
    self.label = label
    self.seenAt = seenAt
    self.listening = listening
    self.machineId = machineId
    self.machineLabel = machineLabel
    self.project = project
    self.explicit = explicit
  }

  /// "MacBook-Pro:3000 (tiny-next)": where the server runs.
  /// Like parsePreviewAddress on the web: never forward an arbitrary host.
  static func local(_ text: String, machine: String, label: String) -> DevServer? {
    let value = text.trimmingCharacters(in: .whitespacesAndNewlines)
    if value.count <= 5, value.allSatisfy(\.isNumber), let port = Int(value), (1...65535).contains(port) {
      return DevServer(port: port, machineId: machine, machineLabel: label, explicit: true)
    }
    let input = value.contains("://") ? value : "http://" + value
    guard let url = URLComponents(string: input), let scheme = url.scheme?.lowercased(),
      ["http", "https"].contains(scheme), url.user == nil, url.password == nil,
      ["localhost", "127.0.0.1", "0.0.0.0", "[::1]", "[::]", "::1", "::"].contains(url.host?.lowercased() ?? "")
    else { return nil }
    let port = url.port ?? (scheme == "https" ? 443 : 80)
    guard (1...65535).contains(port) else { return nil }
    let path = (url.percentEncodedPath.isEmpty ? "/" : url.percentEncodedPath)
      + (url.percentEncodedQuery.map { "?" + $0 } ?? "")
      + (url.percentEncodedFragment.map { "#" + $0 } ?? "")
    return DevServer(port: port, path: path, machineId: machine, machineLabel: label, explicit: true)
  }

  var remoteText: String {
    let machine = machineLabel.isEmpty ? machineId : machineLabel
    return "\(machine):\(port)" + (project.isEmpty ? "" : " (\(project))")
  }
}

nonisolated struct DevServerList: Decodable, Sendable {
  var servers: [DevServer]
}

extension SmithClient {
  func listening(port: Int) async throws -> Bool {
    struct Ports: Decodable { let listening: [Int] }
    let ports: Ports = try await get("/api/listening-ports", [("ports", String(port))])
    return ports.listening.contains(port)
  }

  /// The dev servers of all machines (a hub route).
  func devServers() async throws -> [DevServer] {
    let list: DevServerList = try await get("/api/preview/forward", timeout: 15)
    return list.servers
  }

  /// The URL of a dev server through the hub's preview listener, as the
  /// web's `previewUrl`: the hub opens a listener for the server
  /// (`POST /api/preview/open`). Over Tailscale Serve, the hub answers its
  /// HTTPS origin; else it is the hub's host on the listener's port.
  func previewURL(_ server: DevServer) async throws -> URL {
    struct Opened: Decodable {
      var port: Int
      var url: String?
    }
    let opened = try await post(
      "/api/preview/open", ["machineId": .string(server.machineId), "port": .number(Double(server.port))],
      as: Opened.self)
    let origin: String
    if let url = opened.url, !url.isEmpty {
      origin = url.hasSuffix("/") ? String(url.dropLast()) : url
    } else {
      var parts = URLComponents()
      parts.scheme = base.scheme ?? "http"
      parts.host = base.host()
      parts.port = opened.port
      origin = parts.string ?? ""
    }
    guard let url = URL(string: origin + (server.path.hasPrefix("/") ? server.path : "/" + server.path)) else {
      throw URLError(.badURL)
    }
    return url
  }

  /// The WebSocket of a tunnel to a dev server
  /// (`/api/preview/tunnel?machine=<id>&port=<p>`, a hub route).
  func tunnelURL(machine: String, port: Int, explicit: Bool = false) -> URL? {
    guard var parts = URLComponents(url: base, resolvingAgainstBaseURL: false) else { return nil }
    parts.scheme = parts.scheme == "https" ? "wss" : "ws"
    let prefix = parts.path.hasSuffix("/") ? String(parts.path.dropLast()) : parts.path
    parts.path = prefix + "/api/preview/tunnel"
    parts.queryItems = [URLQueryItem(name: "machine", value: machine), URLQueryItem(name: "port", value: String(port))]
    if explicit { parts.queryItems?.append(URLQueryItem(name: "explicit", value: "1")) }
    return parts.url
  }
}
