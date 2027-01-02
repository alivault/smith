import Foundation

nonisolated struct APIError: LocalizedError, Sendable, Equatable {
  var status: Int
  var message: String
  var errorDescription: String? { message }
}

nonisolated struct SmithClient: Sendable, Hashable {
  static let localMachine = "local"
  static let hubPaths = ["/api/highlight", "/api/push/", "/api/machines", "/api/preview/", "/api/browser/extensions"]

  let base: URL
  let machine: String

  init(base: URL, machine: String = SmithClient.localMachine) {
    self.base = base
    self.machine = machine
  }

  var isRemote: Bool { machine != Self.localMachine }

  func on(_ machine: String) -> SmithClient { SmithClient(base: base, machine: machine) }

  func routed(_ path: String, encoded: Bool = true) -> String {
    let isServerPath = path.hasPrefix("/api/") || path == "/events" || path.hasPrefix("/events?")
    guard isRemote, isServerPath, !Self.hubPaths.contains(where: { path.hasPrefix($0) }) else { return path }
    let id = encoded ? (machine.addingPercentEncoding(withAllowedCharacters: .urlPathAllowed) ?? machine) : machine
    return "/m/\(id)" + path
  }

  static func normalize(_ input: String) -> URL? {
    var value = input.trimmingCharacters(in: .whitespacesAndNewlines)
    guard !value.isEmpty else { return nil }
    if value.range(of: "^https?://", options: [.regularExpression, .caseInsensitive]) == nil {
      let local =
        value.range(
          of: "^(localhost|127\\.|10\\.|192\\.168\\.|\\[?::1)", options: [.regularExpression, .caseInsensitive])
        != nil
      value = (local ? "http://" : "https://") + value
    }
    while value.hasSuffix("/") { value.removeLast() }
    guard let url = URL(string: value), url.host() != nil else { return nil }
    return url
  }

  func url(_ path: String, _ query: [(String, String)] = []) -> URL {
    var components = URLComponents(url: base, resolvingAgainstBaseURL: false)!
    components.path =
      (components.path.hasSuffix("/") ? String(components.path.dropLast()) : components.path)
      + routed(path, encoded: false)
    if !query.isEmpty {
      components.queryItems = query.map { URLQueryItem(name: $0.0, value: $0.1) }
      components.percentEncodedQuery = components.percentEncodedQuery?.replacingOccurrences(of: "+", with: "%2B")
    }
    return components.url!
  }

  private static let session: URLSession = {
    let configuration = URLSessionConfiguration.default
    configuration.timeoutIntervalForRequest = 20
    configuration.requestCachePolicy = .reloadIgnoringLocalCacheData
    configuration.protocolClasses = [DemoServer.self] + (configuration.protocolClasses ?? [])
    return URLSession(configuration: configuration)
  }()

  private func send<T: Decodable>(_ request: URLRequest, file: URL? = nil, as: T.Type) async throws -> T {
    let data: Data
    let response: URLResponse
    do {
      if let file {
        (data, response) = try await Self.session.upload(for: request, fromFile: file)
      } else {
        (data, response) = try await Self.session.data(for: request)
      }
    } catch let error as URLError where error.code == .timedOut {
      throw APIError(status: 0, message: "The server did not answer in time.")
    } catch {
      throw APIError(status: 0, message: error.localizedDescription)
    }
    let status = (response as? HTTPURLResponse)?.statusCode ?? 0
    let failure = try? JSONDecoder().decode(Failure.self, from: data)
    if !(200..<300).contains(status) || failure?.ok == false {
      throw APIError(status: status, message: failure?.error ?? "HTTP \(status)")
    }
    do {
      return try JSONDecoder().decode(T.self, from: data)
    } catch {
      if failure == nil {
        throw APIError(status: status, message: "The server did not answer with JSON. Is this a Smith server?")
      }
      throw APIError(status: status, message: "Unexpected answer: \(error.localizedDescription)")
    }
  }

  func get<T: Decodable>(_ path: String, _ query: [(String, String)] = [], timeout: TimeInterval? = nil)
    async throws -> T
  {
    var request = URLRequest(url: url(path, query))
    request.setValue("application/json", forHTTPHeaderField: "Accept")
    if let timeout { request.timeoutInterval = timeout }
    return try await send(request, as: T.self)
  }

  func post(_ path: String, _ body: [String: JSONValue] = [:], query: [(String, String)] = []) async throws {
    _ = try await post(path, body, query: query, as: OK.self)
  }

  func post<T: Decodable>(
    _ path: String, _ body: [String: JSONValue] = [:], query: [(String, String)] = [], timeout: TimeInterval? = nil,
    as: T.Type
  ) async throws -> T {
    var request = URLRequest(url: url(path, query))
    request.httpMethod = "POST"
    request.setValue("application/json", forHTTPHeaderField: "Accept")
    request.setValue("application/json", forHTTPHeaderField: "Content-Type")
    if let timeout { request.timeoutInterval = timeout }
    request.httpBody = try JSONEncoder().encode(body)
    return try await send(request, as: T.self)
  }

  func delete<T: Decodable>(
    _ path: String, _ body: [String: JSONValue]? = nil, query: [(String, String)] = [], as: T.Type
  ) async throws -> T {
    var request = URLRequest(url: url(path, query))
    request.httpMethod = "DELETE"
    request.setValue("application/json", forHTTPHeaderField: "Accept")
    if let body {
      request.setValue("application/json", forHTTPHeaderField: "Content-Type")
      request.httpBody = try JSONEncoder().encode(body)
    }
    return try await send(request, as: T.self)
  }

  func deleteScratch(agent: String, context: String, id: String?) async throws {
    let target = id.map { ("id", $0) } ?? ("all", "1")
    _ = try await delete("/api/agent/scratch", query: [("context", context), ("agent", agent), target], as: OK.self)
  }

  func upload(_ file: URL, context: String) async throws -> String {
    struct Result: Decodable { let path: String }
    var request = URLRequest(url: url("/api/upload", [("context", context), ("name", file.lastPathComponent)]))
    request.httpMethod = "POST"
    request.setValue("application/octet-stream", forHTTPHeaderField: "Content-Type")
    request.timeoutInterval = 300
    return try await send(request, file: file, as: Result.self).path
  }

  private struct Failure: Decodable {
    var ok: Bool?
    var error: String?
  }

  nonisolated struct Manifest: Decodable, Sendable {
    var capabilities: Capabilities?
    nonisolated struct Capabilities: Decodable, Sendable {
      var features: [String]?
    }
  }

  nonisolated struct OK: Decodable, Sendable {}

  func health(timeout: TimeInterval = 8) async throws -> Health {
    try await get("/api/system/health", timeout: timeout)
  }

  func tailnetDevices() async -> TailnetDevices? {
    #if DEBUG
      if UserDefaults.standard.string(forKey: "fakeDevices") == "empty" {
        let json = """
          {"ok":true,"available":true,"self":{"name":"macbook-pro","dnsName":"macbook-pro.tail9da215.ts.net.","os":"macOS","ips":[],"smith":{"url":"\(base.absoluteString)","version":"3.2.3"}},"devices":[
          {"id":"3","name":"asahi","dnsName":"asahi.tail9da215.ts.net.","os":"linux","online":true,"ips":[],"smith":null},
          {"id":"4","name":"server","dnsName":"server.tail9da215.ts.net.","os":"linux","online":true,"smith":null},
          {"id":"5","name":"iphone","dnsName":"iphone.tail9da215.ts.net.","os":"iOS","online":true,"smith":null}
          ]}
          """
        return try? JSONDecoder().decode(TailnetDevices.self, from: Data(json.utf8))
      }
      if UserDefaults.standard.bool(forKey: "fakeDevices") {
        let json = """
          {"ok":true,"available":true,"devices":[
          {"id":"1","name":"studio","dnsName":"studio.tail9da215.ts.net","os":"macOS","online":true,"ips":[],"smith":{"url":"https://studio.tail9da215.ts.net","version":"3.2.3"}},
          {"id":"2","name":"mini","dnsName":"mini.tail9da215.ts.net","os":"macOS","online":true,"ips":[],"smith":{"url":"https://mini.tail9da215.ts.net"}},
          {"id":"3","name":"iphone","dnsName":"iphone.tail9da215.ts.net","os":"iOS","online":true,"ips":[],"smith":null},
          {"id":"4","name":"nas","dnsName":"nas.tail9da215.ts.net","os":"linux","online":true,"smith":null},
          {"id":"5","name":"old-laptop","dnsName":"old-laptop.tail9da215.ts.net","online":false,"smith":null},
          {"broken":true}
          ]}
          """
        return try? JSONDecoder().decode(TailnetDevices.self, from: Data(json.utf8))
      }
    #endif
    guard let manifest: Manifest = try? await get("/api/client/manifest", timeout: 8),
      manifest.capabilities?.features?.contains("tailscale-devices") == true,
      let devices: TailnetDevices = try? await get("/api/tailscale/devices", timeout: 15),
      devices.available == true
    else { return nil }
    return devices
  }

  func sidebarState() async throws -> SidebarState {
    try await get("/api/sidebar-state")
  }

  func projectIndexes(_ projects: [String]) async throws -> [String: ProjectIndex] {
    struct Result: Decodable { var projectIndexes: [String: ProjectIndex] }
    let result: Result = try await get("/api/project-agents-indexes", projects.map { ("project", $0) })
    return result.projectIndexes
  }

  func archivedAgents() async throws -> [AgentSummary] {
    struct Result: Decodable { var agents: [AgentSummary] }
    let result: Result = try await get("/api/agents/archived")
    return result.agents
  }

  func eventsURL(context: String, agent: String? = nil) -> URL {
    var query = [("context", context)]
    if let agent { query.append((agent.hasPrefix("draft:") ? "agentKey" : "agent", agent)) }
    return url("/events", query)
  }

  func resource(_ path: String) -> URL? {
    if path.hasPrefix("http://") || path.hasPrefix("https://") || path.hasPrefix("data:") {
      return URL(string: path)
    }
    var root = base.absoluteString
    while root.hasSuffix("/") { root.removeLast() }
    return URL(string: root + routed(path))
  }
}

nonisolated struct PromptImage: Sendable, Hashable, Identifiable {
  let id = UUID()
  var mimeType: String
  var data: Data
}

nonisolated struct AgentAPI: Sendable {
  let client: SmithClient
  let context: String
  let agentPath: String

  var isDraft: Bool { agentPath.hasPrefix("draft:") }

  private var query: [(String, String)] {
    [("context", context), (isDraft ? "agentKey" : "agent", agentPath)]
  }

  enum StreamingBehavior: String, Sendable { case steer, followUp }

  @discardableResult
  func prompt(
    _ message: String, images: [PromptImage] = [], behavior: StreamingBehavior? = nil, thinkingLevel: String? = nil,
    requestId: String = UUID().uuidString.lowercased()
  ) async throws -> String? {
    var body: [String: JSONValue] = [
      "message": .string(message),
      "images": .array(
        images.map {
          .object(["mimeType": .string($0.mimeType), "data": .string($0.data.base64EncodedString())])
        }),
      "clientRequestId": .string(requestId),
    ]
    if let behavior { body["streamingBehavior"] = .string(behavior.rawValue) }
    if isDraft { body["draftCwd"] = .string(String(agentPath.dropFirst("draft:".count))) }
    if let thinkingLevel { body["thinkingLevel"] = .string(thinkingLevel) }
    struct Result: Decodable { var agentPath: String? }
    return try await client.post("/api/prompt", body, query: query, as: Result.self).agentPath
  }

  func abort() async throws { try await client.post("/api/abort", query: query) }

  func composerMatches(_ token: ComposerQuery) async throws -> [ComposerMatch] {
    struct Result: Decodable { let items: [ComposerMatch] }
    let reference = token.kind == .reference
    return try await client.post(
      reference ? "/api/file-completions" : "/api/path-completions",
      reference ? ["query": .string(token.prefix), "isQuotedPrefix": .bool(token.quoted)] : ["prefix": .string(token.prefix)],
      query: query, as: Result.self
    ).items.filter { !$0.value.isEmpty }
  }

  func compactConversation() async throws -> Bool {
    struct Result: Decodable { let compacted: Bool }
    return try await client.post(
      "/api/slash-command", ["name": .string("compact"), "args": .string("")], query: query, timeout: 600,
      as: Result.self
    ).compacted
  }

  struct EditResult: Decodable, Sendable {
    var agentId: String?
    var editorImages: [EditorImage]?
  }

  func editFrom(entryId: String) async throws -> EditResult {
    try await client.post(
      "/api/agent/tree", ["targetId": .string(entryId), "clientEditor": .bool(true)],
      query: query, as: EditResult.self)
  }

  @discardableResult
  func setModel(_ model: ModelOption) async throws -> (level: String?, levels: [String]?) {
    struct Result: Decodable {
      var thinkingLevel: String?
      var availableThinkingLevels: [String]?
    }
    let result = try await client.post(
      "/api/model", ["provider": .string(model.provider ?? ""), "modelId": .string(model.id)], query: query,
      as: Result.self)
    return (result.thinkingLevel, result.availableThinkingLevels)
  }

  func setThinking(_ level: String) async throws {
    try await client.post("/api/thinking", ["level": .string(level)], query: query)
  }

  func removePending(_ pendingId: String) async throws {
    try await client.post("/api/pending-message/remove", ["pendingId": .string(pendingId)], query: query)
  }

  func answerWithPending(_ pendingId: String, questionId: String) async throws {
    try await client.post(
      "/api/pending-message/answer", ["pendingId": .string(pendingId), "questionId": .string(questionId)],
      query: query)
  }

  func startQueue() async throws { try await client.post("/api/pending-messages/start", query: query) }

  func holdQueue() async throws -> Bool {
    struct Result: Decodable { var wasPaused: Bool? }
    return try await client.post("/api/pending-messages/hold", query: query, as: Result.self).wasPaused ?? false
  }

  func reorderQueue(_ messages: [JSONValue], removed: [String] = [], resume: Bool) async throws {
    try await client.post(
      "/api/pending-messages/reorder",
      [
        "pendingMessages": .array(messages), "removedPendingIds": .array(removed.map { .string($0) }),
        "resume": .bool(resume),
      ], query: query)
  }

  func answer(questionId: String, value: JSONValue, images: [PromptImage] = []) async throws {
    let attachments = images.map {
      JSONValue.object(["mimeType": .string($0.mimeType), "data": .string($0.data.base64EncodedString())])
    }
    try await client.post(
      "/api/agent/answer", ["questionId": .string(questionId), "value": value, "images": .array(attachments)],
      query: query)
  }

  nonisolated struct HistoryPage: Decodable, Sendable {
    var offset: Int
    var totalCount: Int?
    var hasMoreBefore: Bool?
    var items: [ConversationItem]
  }

  func searchHistory(_ text: String, offset: Int) async throws -> ConversationMatches {
    try await client.get(
      "/api/agent/search", query + [("q", text), ("offset", String(offset)), ("limit", "50")])
  }

  func history(after: Int, limit: Int) async throws -> HistoryPage {
    try await client.get(
      "/api/agent/history", query + [("after", String(after)), ("limit", String(limit))])
  }

  func history(before: Int, limit: Int) async throws -> HistoryPage {
    try await client.get(
      "/api/agent/history", query + [("before", String(before)), ("limit", String(limit))])
  }

  func waitingQuestion() async throws -> ToolBlock? {
    let result: JSONValue = try await client.get("/api/agent/extensions", query)
    for question in result["state"]?["questions"]?.array ?? [] {
      guard var args = question.object, let id = args["id"]?.string, let prompt = args["prompt"]?.string,
        let kind = args["kind"]?.string, Question.Kind(rawValue: kind) != nil else { continue }
      args["question"] = .string(prompt)
      args["allow_other"] = args["allowOther"] ?? args["allow_other"]
      return ToolBlock(callId: id, name: "ask_user", args: .object(args), output: "", isError: false, running: true)
    }
    return nil
  }

  func extensions() async throws -> AgentPanelState {
    struct Result: Decodable { var state: AgentPanelState }
    let result: Result = try await client.get("/api/agent/extensions", query)
    return result.state
  }

  func jobLog(_ jobId: String, tail: Int = 2000) async throws -> String {
    struct Result: Decodable { var text: String? }
    let result: Result = try await client.get(
      "/api/agent/job/log", query + [("jobId", jobId), ("tail", String(tail))])
    return result.text ?? ""
  }

  func jobTerminal(_ jobId: String) async throws -> String {
    struct Result: Decodable { var id: String }
    return try await client.post(
      "/api/terminal", ["clientKey": .string("job:\(jobId)")], query: query, as: Result.self
    ).id
  }

  func terminalInput(_ terminalId: String, data: String) async throws {
    let path = "/api/terminal/\(terminalId.addingPercentEncoding(withAllowedCharacters: .urlPathAllowed) ?? terminalId)/input"
    try await client.post(path, ["data": .string(data)], query: query)
  }

  func stopJob(_ jobId: String) async throws {
    try await client.post("/api/agent/job/stop", ["jobId": .string(jobId)], query: query)
  }

  func todo(_ change: TodoChange) async throws -> [TodoItem] {
    struct Result: Decodable { var items: [TodoItem] }
    return try await client.post("/api/agent/todo", change.body, query: query, as: Result.self).items
  }

  func cancelTimer(_ id: String) async throws {
    try await client.post("/api/agent/timer/cancel", ["id": .string(id)], query: query)
  }

  func rename(_ name: String) async throws {
    try await client.post("/api/agent/rename", ["path": .string(agentPath), "name": .string(name)], query: query)
  }
}
