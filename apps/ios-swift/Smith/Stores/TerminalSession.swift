import Foundation
import Observation
import WebKit

private extension AgentAPI {
  var terminalQuery: [(String, String)] {
    [("context", context), (isDraft ? "agentKey" : "agent", agentPath)]
  }
}

/// One tab. Keep the PTY when the view disappears; only Close ends a shell.
@MainActor @Observable final class TerminalSession: Identifiable {
  nonisolated let id: String
  let api: AgentAPI
  let job: String?
  var title: String
  var status = "Connecting…"
  var connected = false
  var failed = false
  var exited = false
  var succeeded = false
  var control = false
  var hasOutput = false
  var screenID = UUID()
  @ObservationIgnored weak var web: WKWebView?
  @ObservationIgnored private var active = false
  @ObservationIgnored private var size: (Int, Int)?
  @ObservationIgnored private var runner: Task<Void, Never>?
  @ObservationIgnored private var creation: Task<String, Error>?
  @ObservationIgnored private var socket: URLSessionWebSocketTask?
  @ObservationIgnored private var sender: AsyncStream<String>.Continuation?
  @ObservationIgnored private var viewer = UUID().uuidString
  @ObservationIgnored private var nextInput = 1
  @ObservationIgnored private var pending: [Int: String] = [:]
  @ObservationIgnored private var lastSeq = 0
  @ObservationIgnored private var replayUntil = 0
  @ObservationIgnored private var attempts = 0
  @ObservationIgnored private var lastReply = Date.now
  @ObservationIgnored private var terminalID: String?

  init(api: AgentAPI, job: String? = nil, title: String) {
    self.api = api
    self.job = job
    self.title = title
    id = job.map { "job:\($0)" } ?? UUID().uuidString.lowercased()
  }

  func setActive(_ value: Bool) {
    active = value
    if value { start() } else { disconnect() }
  }

  func detach() {
    disconnect()
    web = nil
    size = nil
    lastSeq = 0
    hasOutput = false
    succeeded = false
    exited = false // Replay the final output and exit status on a new screen.
  }

  func rendererFailed() {
    disconnect()
    status = "Could not load the terminal display."
    failed = true
  }

  func retry() {
    detach()
    failed = false
    attempts = 0
    status = "Connecting…"
    screenID = UUID()
  }

  func resize(_ cols: Int, _ rows: Int) {
    if let size, size == (cols, rows) { return }
    size = (cols, rows)
    if connected { sendSize() } else { start() }
  }

  func focus() { send(["type": "focus"]) }

  func input(_ text: String) {
    guard connected, !text.isEmpty else { return }
    var data = text
    if control {
      control = false
      if let first = text.first, let ascii = first.uppercased().first?.asciiValue, (64...95).contains(ascii) {
        data = String(UnicodeScalar(ascii - 64)) + text.dropFirst()
      }
    }
    pending[nextInput] = data
    sendInput(nextInput, data)
    nextInput += 1
  }

  func transcript() async throws -> String {
    guard let text = try await web?.callAsyncJavaScript("return window.pty.copy()", in: nil,
                                                       contentWorld: .defaultClient) as? String else {
      throw CocoaError(.fileReadUnknown)
    }
    return text
  }

  private func sendInput(_ seq: Int, _ data: String) {
    send(["type": "input", "inputSeq": seq, "data": data])
  }

  private func sendSize() {
    if let size { send(["type": "resize", "cols": size.0, "rows": size.1]) }
  }

  private func send(_ fields: [String: Any]) {
    guard connected, let data = try? JSONSerialization.data(withJSONObject: fields) else { return }
    sender?.yield(String(decoding: data, as: UTF8.self))
  }

  private func disconnect() {
    runner?.cancel()
    runner = nil
    socket?.cancel(with: .goingAway, reason: nil)
    socket = nil
    sender?.finish()
    sender = nil
    connected = false
    control = false
  }

  func close() async throws {
    if job == nil {
      // A close can arrive while the initial POST is still in flight.
      let created = try await creation?.value
      if let target = terminalID ?? created {
        try await api.client.post("/api/terminal/\(target)/close", query: api.terminalQuery)
      }
    }
    setActive(false)
    pending.removeAll()
  }

  private func create() async throws -> String {
    if let terminalID { return terminalID }
    if let creation { return try await creation.value }
    guard let size else { throw CancellationError() }
    let task = Task { [api, id] in
      struct Created: Decodable { let id: String }
      let result = try await api.client.post("/api/terminal", [
        "clientKey": .string(id), "cols": .number(Double(size.0)), "rows": .number(Double(size.1))
      ], query: api.terminalQuery, as: Created.self)
      guard UUID(uuidString: result.id) != nil else { throw URLError(.cannotParseResponse) }
      return result.id
    }
    creation = task
    defer { creation = nil }
    let result = try await task.value
    terminalID = result
    return result
  }

  private func start() {
    guard active, size != nil, !failed, !exited, runner == nil else { return }
    runner = Task {
      while !Task.isCancelled {
        status = "Connecting…"
        do {
          let target = try await create()
          try Task.checkCancellation()
          try await listen(target)
          return
        } catch {
          guard !Task.isCancelled else { return }
          if let error = error as? APIError, (400..<500).contains(error.status) {
            status = error.localizedDescription
            failed = true
            return
          }
          attempts += 1
          status = "\(error.localizedDescription) Retrying…"
          try? await Task.sleep(for: .milliseconds(min(10000, 500 << min(5, attempts - 1))))
        }
      }
    }
  }

  private func listen(_ target: String) async throws {
    var query = api.terminalQuery + [("viewer", viewer)]
    if lastSeq > 0 { query.append(("lastSeq", String(lastSeq))) }
    let url = api.client.url("/api/terminal/\(target)/ws", query)
    guard var parts = URLComponents(url: url, resolvingAgainstBaseURL: false) else { throw URLError(.badURL) }
    parts.scheme = parts.scheme?.lowercased() == "https" ? "wss" : "ws"
    guard let address = parts.url else { throw URLError(.badURL) }
    let ws = URLSession.shared.webSocketTask(with: address)
    socket = ws
    ws.resume()
    let (stream, continuation) = AsyncStream<String>.makeStream()
    sender = continuation
    // A single writer preserves key order, including unacknowledged input.
    let writer = Task {
      do { for await message in stream { try await ws.send(.string(message)) } }
      catch { ws.cancel() }
    }
    lastReply = .now
    let heartbeat = Task {
      while !Task.isCancelled {
        try await Task.sleep(for: .seconds(20))
        if Date.now.timeIntervalSince(lastReply) > 45 { ws.cancel(); return }
        send(["type": "ping"])
      }
    }
    defer {
      heartbeat.cancel()
      continuation.finish()
      writer.cancel()
      ws.cancel(with: .normalClosure, reason: nil)
      if socket === ws { socket = nil; sender = nil; connected = false }
    }
    while !Task.isCancelled {
      let frame = try await ws.receive()
      try Task.checkCancellation()
      let bytes: Data
      switch frame {
      case .string(let string): bytes = Data(string.utf8)
      case .data(let data): bytes = data
      @unknown default: continue
      }
      lastReply = .now
      let event = try JSONDecoder().decode(Event.self, from: bytes)
      try await receive(event)
      if exited || failed { return }
    }
  }

  private struct Event: Decodable {
    let type: String
    var shell, data, error: String?
    var nextInputSeq, inputSeq, replayUntilSeq, firstSeq, seq, exitCode, signal: Int?
  }

  private func receive(_ event: Event) async throws {
    switch event.type {
    case "ready":
      attempts = 0
      connected = true
      status = event.shell ?? "Connected"
      nextInput = max(nextInput, event.nextInputSeq ?? 1)
      replayUntil = event.replayUntilSeq ?? 0
      sendSize()
      for (seq, data) in pending.sorted(by: { $0.key < $1.key }) { sendInput(seq, data) }
    case "input_ack":
      if let seq = event.inputSeq { pending[seq] = nil }
    case "output":
      guard let data = event.data, let seq = event.seq, seq > lastSeq else { return }
      _ = try await web?.callAsyncJavaScript("window.pty.write(data, replay)",
        arguments: ["data": data, "replay": seq <= replayUntil], in: nil, contentWorld: .defaultClient)
      try Task.checkCancellation()
      lastSeq = seq
      hasOutput = true
    case "reset":
      _ = try await web?.callAsyncJavaScript("window.pty.reset()", in: nil, contentWorld: .defaultClient)
      try Task.checkCancellation()
      lastSeq = max(0, (event.firstSeq ?? 1) - 1)
    case "exit":
      status = event.signal.map { "Signal \($0)" } ?? "Exited (\(event.exitCode ?? -1))"
      exited = true
      succeeded = event.exitCode == 0 && (event.signal ?? 0) == 0
      pending.removeAll()
    case "error":
      status = event.error ?? "Terminal unavailable."
      failed = true
      if !connected {
        terminalID = nil
        // Never replay keystrokes into a replacement shell.
        pending.removeAll()
        viewer = UUID().uuidString
        nextInput = 1
      }
    default: break
    }
  }
}
