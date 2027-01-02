import Foundation
import UIKit

final class DemoServer: URLProtocol, @unchecked Sendable {
  static let base = URL(string: "https://demo.smith.invalid")!

  static func isDemo(_ client: SmithClient?) -> Bool { client?.base.host() == base.host() }

  override class func canInit(with request: URLRequest) -> Bool {
    request.url?.host() == base.host()
  }

  override class func canonicalRequest(for request: URLRequest) -> URLRequest { request }

  private var subscription: UUID?

  override func startLoading() {
    guard let url = request.url else { return }
    var query: [String: [String]] = [:]
    for item in URLComponents(url: url, resolvingAgainstBaseURL: false)?.queryItems ?? [] {
      query[item.name, default: []].append(item.value ?? "")
    }
    let path = url.path(percentEncoded: false)
    if path == "/events" {
      let response = HTTPURLResponse(
        url: url, statusCode: 200, httpVersion: "HTTP/1.1", headerFields: ["Content-Type": "text/event-stream"])!
      client?.urlProtocol(self, didReceive: response, cacheStoragePolicy: .notAllowed)
      let agent = query["agent"]?.first ?? query["agentKey"]?.first
      subscription = DemoWorld.shared.subscribe(agent: agent) { [weak self] data in
        guard let self else { return }
        self.client?.urlProtocol(self, didLoad: data)
      }
      return
    }
    let answer = DemoWorld.shared.handle(
      method: request.httpMethod ?? "GET", path: path, query: query, body: Self.body(of: request))
    let response = HTTPURLResponse(
      url: url, statusCode: answer.status, httpVersion: "HTTP/1.1", headerFields: ["Content-Type": answer.type])!
    client?.urlProtocol(self, didReceive: response, cacheStoragePolicy: .notAllowed)
    client?.urlProtocol(self, didLoad: answer.data)
    client?.urlProtocolDidFinishLoading(self)
  }

  override func stopLoading() {
    if let subscription { DemoWorld.shared.unsubscribe(subscription) }
  }

  private static func body(of request: URLRequest) -> [String: Any] {
    var data = request.httpBody ?? Data()
    if data.isEmpty, let stream = request.httpBodyStream {
      stream.open()
      var buffer = [UInt8](repeating: 0, count: 16_384)
      while stream.hasBytesAvailable {
        let count = stream.read(&buffer, maxLength: buffer.count)
        if count <= 0 { break }
        data.append(buffer, count: count)
      }
      stream.close()
    }
    return (try? JSONSerialization.jsonObject(with: data)) as? [String: Any] ?? [:]
  }
}

final class DemoWorld: @unchecked Sendable {
  static var shared: DemoWorld { sharedLock.withLock { current } }
  nonisolated(unsafe) private static var current = DemoWorld()
  private static let sharedLock = NSLock()

  static func reset() {
    let fresh = DemoWorld()
    sharedLock.withLock { current = fresh }
    AppDefaults.resetDemo()
  }

  struct Answer {
    var status: Int
    var data: Data
    var type = "application/json"
  }

  private struct Agent {
    var data: DemoContent.Agent
    var lastUserAt: Date
    var lastAt: Date
    var archived = false
    var turn = 0
    var model = DemoContent.model
    var thinking = "medium"
  }

  private struct Subscriber {
    var agent: String?
    var send: @Sendable (Data) -> Void
  }

  private let queue = DispatchQueue(label: "net.aliabbas.smith.demo")
  private var agents: [String: Agent] = [:]
  var projects: [String: DemoContent.Project] = [:]
  private var revisions: [String: Int] = [:]
  private var sidebarProjects = DemoContent.projects
  private var pinned = ["path:smith:d1"]
  private var pinOrder: [String] = []
  private var sidebarRevision = 1
  private var subscribers: [UUID: Subscriber] = [:]
  private var nextKey = 100
  private var nextAgent = 1
  private var keepAlive: DispatchSourceTimer?
  private let started = Date()

  private init() {
    let now = Date()
    for agent in DemoContent.agents(now: now) {
      let at = now.addingTimeInterval(-agent.minutesAgo * 60)
      agents[agent.id] = Agent(data: agent, lastUserAt: at.addingTimeInterval(-60), lastAt: at)
    }
    for project in DemoContent.projects {
      projects[project] = DemoContent.project(project)
      revisions[project] = 1
    }
    let timer = DispatchSource.makeTimerSource(queue: queue)
    timer.schedule(deadline: .now() + 15, repeating: 15)
    timer.setEventHandler { [weak self] in
      guard let self else { return }
      for subscriber in self.subscribers.values { subscriber.send(Data(": keepalive\n\n".utf8)) }
    }
    timer.resume()
    keepAlive = timer
    if let last = agents["d2"]?.data.items.last, let key = (last["itemKey"] as? String)?.split(separator: ":").last,
      let itemKey = Int(key)
    {
      let words = DemoContent.flakyReply.split(separator: " ", omittingEmptySubsequences: false).map(String.init)
      let start = (last["startedAt"] as? Double) ?? nowMS
      let first = DemoContent.flakyShown
      replaceLast(
        "d2",
        with: DemoContent.assistant(
          itemKey, [DemoContent.text(itemKey, words.prefix(first).joined(separator: " "))], start: start, end: nil))
      queue.asyncAfter(deadline: .now() + 0.5) { [self] in
        step("d2", turn: 0, itemKey: itemKey, start: start, words: words, count: first + 1, by: 1, every: 0.22)
      }
    }
  }

  deinit { keepAlive?.cancel() }

  func subscribe(agent: String?, send: @escaping @Sendable (Data) -> Void) -> UUID {
    let id = UUID()
    queue.async {
      self.subscribers[id] = Subscriber(agent: agent, send: send)
      if let agent {
        send(self.event(self.stateSync(agent)))
      } else {
        send(self.event(self.draftSync("draft:default", cwd: DemoContent.home)))
        send(self.event(self.agentsEvent()))
      }
    }
    return id
  }

  func unsubscribe(_ id: UUID) {
    queue.async { self.subscribers[id] = nil }
  }

  private func event(_ object: [String: Any]) -> Data {
    let json = (try? JSONSerialization.data(withJSONObject: object)) ?? Data("{}".utf8)
    return Data("data: ".utf8) + json + Data("\n\n".utf8)
  }

  private func broadcast(_ id: String, list: Bool) {
    let path = "smith:" + id
    if list, let project = agents[id]?.data.project { revisions[project, default: 1] += 1 }
    let sync = event(stateSync(path))
    let agentsData = list ? event(agentsEvent()) : nil
    for subscriber in subscribers.values {
      if subscriber.agent == path {
        subscriber.send(sync)
      } else if subscriber.agent == nil, let agentsData {
        subscriber.send(agentsData)
      }
    }
  }

  private func agentsEvent() -> [String: Any] {
    [
      "type": "agents", "projects": DemoContent.projects,
      "projectStates": DemoContent.projects.map { project in
        [
          "path": project, "totalCount": visible(in: project).count, "revision": "r\(revisions[project] ?? 1)",
        ] as [String: Any]
      }, "projectIndexes": [String: Any](),
    ]
  }

  private func visible(in project: String) -> [Agent] {
    agents.values.filter { $0.data.project == project && !$0.archived }.sorted { $0.lastAt > $1.lastAt }
  }

  private func stateSync(_ key: String) -> [String: Any] {
    if key.hasPrefix("draft:") {
      return draftSync(key, cwd: String(key.dropFirst("draft:".count)))
    }
    let id = key.replacingOccurrences(of: "smith:", with: "")
    guard let agent = agents[id] else { return draftSync(key, cwd: DemoContent.home) }
    var uiState: [String: Any] = ["statuses": [String: Any]()]
    if agent.data.streaming { uiState["workingMessage"] = agent.data.workingMessage ?? "Working…" }
    let percent = agent.data.contextPercent
    return [
      "type": "state_sync", "agentKey": "session:\(id)", "agentId": id, "agentFile": key,
      "agentName": agent.data.title, "firstMessage": firstMessage(agent), "cwd": agent.data.project,
      "project": agent.data.project, "draft": false, "archived": agent.archived, "streaming": agent.data.streaming,
      "compacting": false, "pendingUserMessages": [Any](), "items": agent.data.items, "historyOffset": 0,
      "historyTotalCount": agent.data.items.count, "hideThinkingBlock": false, "model": agent.model,
      "thinkingLevel": agent.thinking, "availableThinkingLevels": DemoContent.thinkingLevels,
      "availableModels": DemoContent.models,
      "contextUsage": [
        "tokens": percent * 2000, "contextWindow": 200_000, "percent": percent, "compactAt": 180_000,
        "compactions": 0,
      ], "uiState": uiState,
    ]
  }

  private func draftSync(_ key: String, cwd: String) -> [String: Any] {
    [
      "type": "state_sync", "agentKey": key, "cwd": cwd, "draft": true, "streaming": false, "compacting": false,
      "pendingUserMessages": [Any](), "items": [Any](), "historyOffset": 0, "historyTotalCount": 0,
      "hideThinkingBlock": false, "model": DemoContent.model, "thinkingLevel": "medium",
      "availableThinkingLevels": DemoContent.thinkingLevels, "availableModels": DemoContent.models,
      "firstMessage": "", "uiState": ["statuses": [String: Any]()],
    ]
  }

  private func firstMessage(_ agent: Agent) -> String {
    agent.data.items.first { $0["kind"] as? String == "user" }?["text"] as? String ?? ""
  }

  func handle(method: String, path: String, query: [String: [String]], body: [String: Any]) -> Answer {
    queue.sync { route(method: method, path: path, query: query, body: body) }
  }

  func json(_ object: [String: Any], status: Int = 200) -> Answer {
    var object = object
    if object["ok"] == nil { object["ok"] = status < 300 }
    return Answer(status: status, data: (try? JSONSerialization.data(withJSONObject: object)) ?? Data())
  }

  func missing(_ message: String = "This is not part of the demo.") -> Answer {
    json(["error": message], status: 404)
  }

  private func route(method: String, path: String, query: [String: [String]], body: [String: Any]) -> Answer {
    let q = { (name: String) in query[name]?.first }
    let agentKey = q("agent") ?? q("agentKey")
    let agentID = agentKey.map { $0.replacingOccurrences(of: "smith:", with: "") }
    if let answer = gitRoute(method: method, path: path, q: q, body: body) { return answer }
    switch (method, path) {
    case ("GET", "/api/system/health"):
      return json([
        "runtime": "node", "version": "3.2.8", "phase": "serving", "serverProtocolVersion": 3,
        "apiContractVersion": 2,
      ])
    case ("GET", "/api/client/manifest"):
      return json([
        "name": "@alivault/smith", "version": "3.2.8", "displayName": "Smith (Demo)",
        "capabilities": [
          "features": [
            "agent-index", "conversation", "paginated-conversation-history", "state-sync", "prompt", "prompt-queue",
            "model-selection", "thinking-selection", "project-files", "git-status", "git-history", "git-commit-body",
            "agent-panel", "todo", "ask-user", "provider-usage",
          ]
        ],
      ])
    case ("GET", "/api/sidebar-state"):
      return json(sidebarState())
    case ("POST", "/api/sidebar-state"):
      if let value = body["projects"] as? [String] { sidebarProjects = value }
      if let value = body["pinnedAgentKeys"] as? [String] { pinned = value }
      if let value = body["pinOrder"] as? [String] { pinOrder = value }
      sidebarRevision += 1
      return json(sidebarState())
    case ("GET", "/api/project-agents-indexes"):
      let wanted = query["project"] ?? DemoContent.projects
      var indexes: [String: Any] = [:]
      for project in wanted where projects[project] != nil {
        let list = visible(in: project)
        indexes[project] = [
          "project": project, "totalCount": list.count, "revision": "r\(revisions[project] ?? 1)",
          "agents": list.map(summary),
        ]
      }
      return json(["projects": wanted, "projectIndexes": indexes])
    case ("GET", "/api/agents/archived"):
      return json([
        "agents": agents.values.filter(\.archived).map { agent in
          var value = summary(agent)
          value["project"] = agent.data.project
          value["archivedAt"] = iso(agent.lastAt)
          return value
        }
      ])
    case ("GET", "/api/agent/search"):
      guard let id = agentID, let agent = agents[id], let query = q("q") else { return missing() }
      var hits: [[String: Any]] = []
      for (index, item) in agent.data.items.enumerated().reversed() {
        guard let key = item["itemKey"] as? String else { continue }
        let blocks = item["blocks"] as? [[String: Any]] ?? [item]
        for block in blocks where block["type"] as? String != "thinking" {
          let values = ["output", "name", "summary", "text"].compactMap { block[$0] as? String }
          guard let text = values.first(where: { $0.localizedCaseInsensitiveContains(query) }),
            let match = text.range(of: query, options: .caseInsensitive) else { continue }
          let role = item["kind"] as? String == "user" ? "user" : block["type"] as? String == "tool" ? "tool" : "assistant"
          let snippet = text[..<match.lowerBound].suffix(80) + text[match] + text[match.upperBound...].prefix(80)
          hits.append(["id": key, "index": index, "role": role, "snippet": String(snippet)])
          break
        }
      }
      let page = hits.dropFirst(Int(q("offset") ?? "") ?? 0).prefix(Int(q("limit") ?? "") ?? 50)
      return json(["items": Array(page), "total": hits.count])
    case ("GET", "/api/agent/history"):
      guard let id = agentID, let agent = agents[id] else { return missing() }
      let items = agent.data.items
      let limit = Int(q("limit") ?? "") ?? 50
      let start: Int
      if let before = Int(q("before") ?? "") { start = max(0, before - limit) } else { start = Int(q("after") ?? "") ?? 0 }
      let end = min(items.count, start + limit)
      return json([
        "offset": start, "totalCount": items.count, "hasMoreBefore": start > 0,
        "items": start < end ? Array(items[start..<end]) : [],
      ])
    case ("GET", "/api/agent/extensions"):
      let todo = agentID.flatMap { agents[$0]?.data.todo } ?? []
      return json([
        "agentId": agentID ?? "",
        "state": [
          "profile": "full", "todo": ["items": todo], "jobs": [Any](), "timers": [Any](),
          "subagents": subagents(of: agentID ?? ""),
        ],
      ])
    case ("GET", "/api/provider-usage"):
      return json([
        "windows": [
          ["label": "5h", "usedPercent": 23, "resetsIn": "2h 40m", "elapsedPercent": 47],
          ["label": "Week", "usedPercent": 41, "resetsIn": "3d 6h", "elapsedPercent": 52],
        ]
      ])
    case ("GET", "/api/resources"):
      return json(["jobs": [Any](), "machine": ["total": 34_359_738_368, "free": 9_000_000_000]])
    case ("GET", "/api/settings/agent"), ("POST", "/api/settings/agent"):
      return json(["notifyTurnDone": true, "notifyNeedsInput": true, "compactAtTokens": 0])
    case ("POST", "/api/agent/new"):
      let cwd = body["cwd"] as? String ?? DemoContent.storefront
      return json(["draft": true, "agentKey": "draft:" + cwd, "cwd": cwd])
    case ("POST", "/api/prompt"):
      let message = (body["message"] as? String ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
      guard !message.isEmpty, var key = agentKey else { return json(["error": "Type a message."], status: 400) }
      if key.hasPrefix("draft:") {
        let cwd = body["draftCwd"] as? String ?? String(key.dropFirst("draft:".count))
        key = "smith:" + newAgent(project: projects[cwd] != nil ? cwd : DemoContent.storefront, title: message)
      }
      let id = key.replacingOccurrences(of: "smith:", with: "")
      guard agents[id] != nil else { return missing() }
      if agents[id]?.data.needsInput == true {
        answer(id, choice: message)
      } else {
        prompt(id, message)
      }
      return json(["queued": false, "agentId": id, "agentPath": key])
    case ("POST", "/api/agent/answer"):
      guard let id = agentID, agents[id]?.data.needsInput == true else {
        return json(["error": "The question is closed."], status: 409)
      }
      answer(id, choice: Self.answerText(body["value"]))
      return json([:])
    case ("POST", "/api/abort"):
      if let id = agentID { stop(id) }
      return json([:])
    case ("POST", "/api/models/refresh"):
      return json(["availableModels": DemoContent.models, "errors": []])
    case ("POST", "/api/model"):
      if let id = agentID, let modelID = body["modelId"] as? String,
        let model = DemoContent.models.first(where: { $0["id"] as? String == modelID })
      {
        agents[id]?.model = model
        broadcast(id, list: false)
      }
      return json([
        "thinkingLevel": agentID.flatMap { agents[$0]?.thinking } ?? "medium",
        "availableThinkingLevels": DemoContent.thinkingLevels,
      ])
    case ("POST", "/api/thinking"):
      if let id = agentID, let level = body["level"] as? String {
        agents[id]?.thinking = level
        broadcast(id, list: false)
      }
      return json([:])
    case ("POST", "/api/agent/rename"):
      let id = (body["path"] as? String ?? agentKey ?? "").replacingOccurrences(of: "smith:", with: "")
      if let name = body["name"] as? String, agents[id] != nil {
        agents[id]?.data.title = name
        broadcast(id, list: true)
      }
      return json([:])
    case ("POST", "/api/agents/delete"):
      for path in body["paths"] as? [String] ?? [] {
        let id = path.replacingOccurrences(of: "smith:", with: "")
        guard agents[id] != nil else { continue }
        agents[id]?.archived = true
        broadcast(id, list: true)
      }
      return json([:])
    case ("POST", "/api/agent/restore"):
      let path = body["path"] as? String ?? ""
      let id = path.replacingOccurrences(of: "smith:", with: "")
      agents[id]?.archived = false
      broadcast(id, list: true)
      return json(["agentPath": path])
    case ("POST", "/api/agent/read-state"):
      let id = (body["path"] as? String ?? "").replacingOccurrences(of: "smith:", with: "")
      if agents[id] != nil {
        agents[id]?.data.unread = body["unread"] as? Bool ?? false
        broadcast(id, list: true)
      }
      return json([:])
    case ("POST", "/api/agent/todo"):
      return json(["items": agentID.flatMap { agents[$0]?.data.todo } ?? []])
    case ("POST", "/api/agent/tree"):
      let target = body["targetId"] as? String
      let item = agentID.flatMap { agents[$0] }?.data.items.first { $0["forkEntryId"] as? String == target }
      return json(["editorText": item?["text"] as? String ?? ""])
    case ("POST", "/api/pending-messages/hold"):
      return json(["wasPaused": false])
    case ("POST", "/api/pending-message/remove"), ("POST", "/api/pending-messages/start"),
      ("POST", "/api/pending-messages/reorder"):
      return json([:])
    case ("GET", "/api/files/tree"):
      guard let cwd = q("cwd"), let project = projects[cwd] else { return missing("Not a folder of the demo.") }
      return json(["cwd": cwd, "totalCount": project.files.count, "paths": project.files.keys.sorted()])
    case ("GET", "/api/files/list"):
      return list(q("dir") ?? DemoContent.home)
    case ("GET", "/api/files/read"):
      return read(cwd: q("cwd") ?? "", path: q("path") ?? "", version: q("version"))
    case ("GET", "/api/files/raw"):
      let version = ["mockups/1.png", "mockups/2.png"].firstIndex(of: q("path") ?? "")
      return Answer(status: 200, data: version.map { DemoImage.productPages[$0] } ?? DemoImage.hero, type: "image/png")
    case ("POST", "/api/files/write"):
      return write(body)
    case ("GET", "/api/git-review"):
      guard let cwd = q("cwd"), let project = projects[cwd], let path = q("path") else { return missing() }
      let old = project.base[path].flatMap { $0 } ?? ""
      return json(["cwd": cwd, "path": path, "oldContent": old, "newContent": project.files[path] ?? "", "binary": false])
    case ("GET", "/api/git-diff"):
      guard let cwd = q("cwd"), let project = projects[cwd], let path = q("path") else { return missing() }
      let old = project.base[path].flatMap { $0 } ?? ""
      return json(["cwd": cwd, "path": path, "patch": DemoDiff.patch(path: path, old: old, new: project.files[path] ?? "")])
    case ("GET", "/api/git-commit-files"), ("GET", "/api/git-commit-body"), ("GET", "/api/git-commit-diff"):
      guard let cwd = q("cwd"), let project = projects[cwd], let hash = q("commit"),
        let commit = project.commits.first(where: { $0.hash.hasPrefix(hash) })
      else { return missing("No such commit.") }
      switch path {
      case "/api/git-commit-files":
        return json([
          "cwd": cwd, "commit": hash,
          "files": commit.files.map { file in
            let patch = DemoDiff.patch(path: file.0, old: file.1, new: file.2)
            let lines = patch.split(separator: "\n", omittingEmptySubsequences: false).dropFirst(4)
            return [
              "status": file.1.isEmpty ? "A" : "M", "path": file.0,
              "linesAdded": lines.filter { $0.hasPrefix("+") }.count,
              "linesDeleted": lines.filter { $0.hasPrefix("-") }.count,
            ] as [String: Any]
          },
        ])
      case "/api/git-commit-body":
        return json(["cwd": cwd, "commit": hash, "message": [commit.subject, commit.body].filter { !$0.isEmpty }.joined(separator: "\n\n")])
      default:
        guard let file = commit.files.first(where: { $0.0 == q("path") }) else { return missing() }
        return json([
          "cwd": cwd, "commit": hash, "mode": "commit", "path": file.0,
          "patch": DemoDiff.patch(path: file.0, old: file.1, new: file.2),
        ])
      }
    default:
      return missing()
    }
  }

  private func subagents(of id: String) -> [[String: Any]] {
    agents.values.filter { $0.data.parent == id && !$0.archived }.sorted { $0.lastAt > $1.lastAt }.map { agent in
      [
        "id": agent.data.id, "title": agent.data.title, "cwd": agent.data.project, "busy": agent.data.streaming,
        "needsInput": agent.data.needsInput, "unread": agent.data.unread, "messageCount": agent.data.items.count,
        "lastMessagePreview": preview(agent), "lastMessageAt": agent.lastAt.timeIntervalSince1970 * 1000,
      ]
    }
  }

  private func sidebarState() -> [String: Any] {
    [
      "projects": sidebarProjects, "pinnedAgentKeys": pinned, "pinOrder": pinOrder, "collapsedProjects": [String: Any](),
      "revision": sidebarRevision, "initialized": true,
    ]
  }

  nonisolated(unsafe) private static let isoFormatter: ISO8601DateFormatter = {
    let formatter = ISO8601DateFormatter()
    formatter.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
    return formatter
  }()

  private func iso(_ date: Date) -> String { Self.isoFormatter.string(from: date) }

  private func summary(_ agent: Agent) -> [String: Any] {
    var value: [String: Any] = [
      "path": "smith:\(agent.data.id)", "id": agent.data.id, "cwd": agent.data.project, "name": agent.data.title,
      "title": agent.data.title, "modified": iso(agent.lastAt), "lastUserMessageAt": iso(agent.lastUserAt),
      "lastMessageAt": iso(agent.lastAt), "lastMessagePreview": preview(agent),
      "messageCount": agent.data.items.count, "streaming": agent.data.streaming, "unread": agent.data.unread,
      "needsInput": agent.data.needsInput,
    ]
    if let parent = agent.data.parent { value["parent"] = parent }
    if agent.data.needsInput { value["question"] = preview(agent) }
    if agent.data.streaming { value["turnStartedAt"] = iso(agent.lastUserAt) }
    return value
  }

  private func preview(_ agent: Agent) -> String {
    for item in agent.data.items.reversed() {
      if let text = item["text"] as? String { return Self.oneLine(text) }
      for block in (item["blocks"] as? [[String: Any]] ?? []).reversed() {
        if block["type"] as? String == "text", let text = block["text"] as? String, !text.isEmpty {
          return Self.oneLine(text)
        }
        if let args = block["args"] as? [String: Any], let question = args["question"] as? String {
          return Self.oneLine(question)
        }
      }
    }
    return ""
  }

  private static func oneLine(_ text: String) -> String {
    let flat = text.replacingOccurrences(of: "\\s+", with: " ", options: .regularExpression)
    return flat.count > 160 ? String(flat.prefix(160)) + "…" : flat
  }

  func commitLine(_ commit: DemoContent.Commit) -> String {
    let date = started.addingTimeInterval(-commit.daysAgo * 86_400)
    let hours = Int(commit.daysAgo * 24)
    let relative =
      hours < 1 ? "\(max(1, Int(commit.daysAgo * 1440))) minutes ago"
      : hours < 24 ? "\(hours) hours ago" : "\(hours / 24) days ago"
    let fields = [
      commit.hash, "", commit.author, relative, Self.isoFormatter.string(from: date), commit.subject,
      "<\(commit.email)>",
    ]
    return "\(commit.hash.prefix(7))\t" + fields.joined(separator: "\u{1F}")
  }

  private func locate(_ absolute: String) -> (String, String)? {
    for project in DemoContent.projects where absolute.hasPrefix(project + "/") {
      return (project, String(absolute.dropFirst(project.count + 1)))
    }
    return nil
  }

  private func list(_ dir: String) -> Answer {
    let dir = dir == "~" ? DemoContent.home : dir.replacingOccurrences(of: "~/", with: DemoContent.home + "/")
    var all: [String] = []
    for (project, data) in projects { all += data.files.keys.map { project + "/" + $0 } }
    let prefix = dir == "/" ? "/" : dir + "/"
    var entries: [String: String] = [:]
    for path in all where path.hasPrefix(prefix) {
      let rest = path.dropFirst(prefix.count)
      let parts = rest.split(separator: "/", maxSplits: 1)
      guard let name = parts.first else { continue }
      entries[String(name)] = parts.count > 1 ? "directory" : "file"
    }
    guard !entries.isEmpty else { return missing("No such folder in the demo.") }
    return json([
      "dir": dir, "total": entries.count, "truncated": 0,
      "entries": entries.keys.sorted().map { ["name": $0, "kind": entries[$0]!] },
    ])
  }

  private func resolve(cwd: String, path: String) -> String {
    if path.hasPrefix("/") { return path }
    if path == "~" { return DemoContent.home }
    if path.hasPrefix("~/") { return DemoContent.home + path.dropFirst(1) }
    return cwd + "/" + path
  }

  private static func version(_ text: String) -> String {
    var hash: UInt64 = 14_695_981_039_346_656_037
    for byte in text.utf8 { hash = (hash ^ UInt64(byte)) &* 1_099_511_628_211 }
    return String(hash, radix: 16)
  }

  private func read(cwd: String, path: String, version: String?) -> Answer {
    let absolute = resolve(cwd: cwd, path: path)
    guard let (project, relative) = locate(absolute), let text = projects[project]?.files[relative] else {
      return json(["error": "No such file in the demo."], status: 404)
    }
    if DemoContent.images.contains(relative) {
      return json([
        "cwd": cwd, "path": path, "resolved": absolute, "version": "image-1",
        "image": ["mimeType": "image/png", "size": DemoImage.hero.count],
      ])
    }
    let current = Self.version(text)
    if version == current { return json(["cwd": cwd, "path": path, "version": current, "unchanged": true]) }
    return json([
      "cwd": cwd, "path": path, "resolved": absolute, "outside": project != cwd, "content": text, "version": current,
    ])
  }

  private func write(_ body: [String: Any]) -> Answer {
    let absolute = resolve(cwd: body["cwd"] as? String ?? "", path: body["path"] as? String ?? "")
    guard let (project, relative) = locate(absolute), let old = projects[project]?.files[relative],
      let content = body["content"] as? String
    else { return json(["error": "No such file in the demo."], status: 404) }
    if let version = body["version"] as? String, version != Self.version(old) {
      return json(["error": "The file changed on disk."], status: 409)
    }
    projects[project]?.files[relative] = content
    if projects[project]?.base[relative] == nil { projects[project]?.base[relative] = .some(old) }
    return json(["version": Self.version(content)])
  }

  private func newAgent(project: String, title: String) -> String {
    let id = "n\(nextAgent)"
    nextAgent += 1
    let words = title.split(separator: " ").prefix(8).joined(separator: " ")
    agents[id] = Agent(
      data: DemoContent.Agent(id: id, project: project, title: words, minutesAgo: 0, items: []), lastUserAt: .now,
      lastAt: .now)
    return id
  }

  private func key() -> Int {
    nextKey += 1
    return nextKey
  }

  private var nowMS: Double { Date().timeIntervalSince1970 * 1000 }

  private func prompt(_ id: String, _ message: String) {
    if agents[id]?.data.streaming == true { stop(id) }
    guard var agent = agents[id] else { return }
    agent.turn += 1
    let turn = agent.turn
    agent.data.items.append(DemoContent.user(key(), message))
    agent.data.streaming = true
    agent.data.workingMessage = "Working…"
    agent.data.unread = false
    agent.lastUserAt = .now
    agent.lastAt = .now
    agents[id] = agent
    broadcast(id, list: true)

    let toolKey = key()
    let start = nowMS
    queue.asyncAfter(deadline: .now() + 0.7) { [self] in
      guard agents[id]?.turn == turn else { return }
      let block = DemoContent.tool(
        toolKey, "read\(toolKey)", "read", ["path": "README.md"], output: "", running: true, start: start)
      agents[id]?.data.items.append(DemoContent.assistant(toolKey, [block], start: start, end: nil))
      broadcast(id, list: false)
    }
    queue.asyncAfter(deadline: .now() + 1.5) { [self] in
      guard agents[id]?.turn == turn, let project = agents[id]?.data.project else { return }
      let readme = projects[project]?.files["README.md"] ?? ""
      var block = DemoContent.tool(
        toolKey, "read\(toolKey)", "read", ["path": "README.md"], output: readme, start: start)
      block["endedAt"] = nowMS
      replaceLast(id, with: DemoContent.assistant(toolKey, [block], start: start, end: nowMS))
      stream(id, turn: turn, text: DemoContent.reply)
    }
  }

  private func answer(_ id: String, choice: String) {
    guard var agent = agents[id] else { return }
    agent.turn += 1
    for (itemIndex, item) in agent.data.items.enumerated() {
      guard var blocks = item["blocks"] as? [[String: Any]] else { continue }
      for (blockIndex, block) in blocks.enumerated() where block["name"] as? String == "ask_user" {
        guard (block["details"] as? [String: Any])?["status"] as? String == "waiting" else { continue }
        var done = block
        done["running"] = false
        done["output"] = "The user answered: \(choice)"
        done["endedAt"] = nowMS
        done["details"] = [
          "questionId": (block["details"] as? [String: Any])?["questionId"] ?? "",
          "status": "answered", "answer": ["value": choice, "text": choice, "at": nowMS, "via": "ui"],
        ]
        blocks[blockIndex] = done
        var updated = item
        updated["blocks"] = blocks
        agent.data.items[itemIndex] = updated
      }
    }
    agent.data.needsInput = false
    agent.data.streaming = true
    agent.data.workingMessage = "Working…"
    agents[id] = agent
    broadcast(id, list: true)
    let turn = agent.turn
    queue.asyncAfter(deadline: .now() + 0.6) { [self] in
      stream(id, turn: turn, text: DemoContent.answerReply(choice))
    }
  }

  private func stream(_ id: String, turn: Int, text: String) {
    guard agents[id]?.turn == turn else { return }
    let itemKey = key()
    let start = nowMS
    agents[id]?.data.items.append(
      DemoContent.assistant(itemKey, [DemoContent.text(itemKey, "")], start: start, end: nil))
    broadcast(id, list: false)
    let words = text.split(separator: " ", omittingEmptySubsequences: false).map(String.init)
    queue.asyncAfter(deadline: .now() + 0.3) { [self] in
      step(id, turn: turn, itemKey: itemKey, start: start, words: words, count: 2)
    }
  }

  private func step(
    _ id: String, turn: Int, itemKey: Int, start: Double, words: [String], count: Int, by: Int = 2,
    every: Double = 0.09
  ) {
    guard agents[id]?.turn == turn else { return }
    let shown = words.prefix(count).joined(separator: " ")
    let done = count >= words.count
    replaceLast(
      id, with: DemoContent.assistant(itemKey, [DemoContent.text(itemKey, shown)], start: start, end: done ? nowMS : nil))
    if done {
      agents[id]?.data.streaming = false
      agents[id]?.data.workingMessage = nil
      agents[id]?.lastAt = .now
      broadcast(id, list: true)
      return
    }
    broadcast(id, list: false)
    queue.asyncAfter(deadline: .now() + every) { [self] in
      step(id, turn: turn, itemKey: itemKey, start: start, words: words, count: count + by, by: by, every: every)
    }
  }

  private func replaceLast(_ id: String, with item: [String: Any]) {
    guard let count = agents[id]?.data.items.count, count > 0 else { return }
    agents[id]?.data.items[count - 1] = item
  }

  private func stop(_ id: String) {
    guard var agent = agents[id], agent.data.streaming else { return }
    agent.turn += 1
    agent.data.items = agent.data.items.map { item in
      guard item["kind"] as? String == "assistant" else { return item }
      var item = item
      item["streaming"] = false
      item["done"] = true
      if item["endedAt"] == nil { item["endedAt"] = nowMS }
      item["blocks"] = (item["blocks"] as? [[String: Any]] ?? []).map { block in
        guard block["running"] as? Bool == true else { return block }
        var block = block
        block["running"] = false
        block["endedAt"] = nowMS
        if block["name"] as? String == "ask_user" {
          block["details"] = ["questionId": block["callId"] ?? "", "status": "closed"]
        } else {
          block["output"] = (block["output"] as? String ?? "") + "\nStopped."
        }
        return block
      }
      return item
    }
    agent.data.streaming = false
    agent.data.needsInput = false
    agent.data.workingMessage = nil
    agent.lastAt = .now
    agents[id] = agent
    broadcast(id, list: true)
  }

  private static func answerText(_ value: Any?) -> String {
    if let text = value as? String { return text }
    if let list = value as? [Any] { return list.compactMap { $0 as? String }.joined(separator: ", ") }
    if let object = value as? [String: Any] {
      return object.keys.sorted().map { "\($0): \(object[$0].map { "\($0)" } ?? "")" }.joined(separator: ", ")
    }
    return "Yes"
  }
}

nonisolated enum DemoImage {
  static let productPages: [Data] = [productPage(photo: 620, lines: 3), productPage(photo: 300, lines: 8)]

  private static func productPage(photo: CGFloat, lines: Int) -> Data {
    let format = UIGraphicsImageRendererFormat()
    format.scale = 1
    return UIGraphicsImageRenderer(size: CGSize(width: 600, height: 1000), format: format).image { context in
      UIColor.white.setFill()
      context.fill(CGRect(x: 0, y: 0, width: 600, height: 1000))
      UIColor(red: 0.13, green: 0.36, blue: 0.29, alpha: 1).setFill()
      context.fill(CGRect(x: 0, y: 0, width: 600, height: photo))
      NSAttributedString(
        string: "Trail Jacket",
        attributes: [.font: UIFont.systemFont(ofSize: 52, weight: .bold), .foregroundColor: UIColor.black]
      ).draw(at: CGPoint(x: 40, y: photo + 30))
      for line in 0..<lines {
        UIColor(white: 0.86, alpha: 1).setFill()
        UIBezierPath(
          roundedRect: CGRect(x: 40, y: photo + 120 + CGFloat(line) * 52, width: line % 2 == 0 ? 520 : 400, height: 24),
          cornerRadius: 12
        ).fill()
      }
    }.pngData() ?? Data()
  }

  static let hero: Data = {
    let size = CGSize(width: 1200, height: 630)
    let format = UIGraphicsImageRendererFormat()
    format.scale = 1
    let image = UIGraphicsImageRenderer(size: size, format: format).image { context in
      let colors = [
        UIColor(red: 0.13, green: 0.36, blue: 0.29, alpha: 1).cgColor,
        UIColor(red: 0.85, green: 0.55, blue: 0.25, alpha: 1).cgColor,
      ]
      let gradient = CGGradient(colorsSpace: CGColorSpaceCreateDeviceRGB(), colors: colors as CFArray, locations: [0, 1])!
      context.cgContext.drawLinearGradient(gradient, start: .zero, end: CGPoint(x: size.width, y: size.height), options: [])
      let ground = UIBezierPath()
      ground.move(to: CGPoint(x: 0, y: 630))
      ground.addLine(to: CGPoint(x: 0, y: 470))
      ground.addLine(to: CGPoint(x: 260, y: 250))
      ground.addLine(to: CGPoint(x: 470, y: 430))
      ground.addLine(to: CGPoint(x: 700, y: 200))
      ground.addLine(to: CGPoint(x: 1000, y: 460))
      ground.addLine(to: CGPoint(x: 1200, y: 330))
      ground.addLine(to: CGPoint(x: 1200, y: 630))
      ground.close()
      UIColor(white: 0, alpha: 0.28).setFill()
      ground.fill()
      let title = NSAttributedString(
        string: "Acme Outdoor",
        attributes: [.font: UIFont.systemFont(ofSize: 96, weight: .bold), .foregroundColor: UIColor.white])
      title.draw(at: CGPoint(x: 80, y: 80))
      let subtitle = NSAttributedString(
        string: "Gear for every trail",
        attributes: [.font: UIFont.systemFont(ofSize: 44, weight: .medium), .foregroundColor: UIColor(white: 1, alpha: 0.85)])
      subtitle.draw(at: CGPoint(x: 84, y: 200))
    }
    return image.pngData() ?? Data()
  }()
}
