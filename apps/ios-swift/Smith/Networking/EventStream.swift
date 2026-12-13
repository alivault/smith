import Foundation
import OSLog

let streamLog = Logger(subsystem: "net.aliabbas.smith.native", category: "stream")

/// One Server-Sent Event.
nonisolated struct SSEEvent: Sendable, Equatable {
  var id: String?
  var data: String
}

/// An incremental Server-Sent Events parser. Feed it lines (without the line
/// end); it returns an event at each empty line that ends one.
nonisolated struct SSEParser: Sendable {
  private var data: [String] = []
  private var id: String?

  /// The ID of the last event, for `Last-Event-ID`.
  private(set) var lastEventId: String?

  mutating func feed(line rawLine: String) -> SSEEvent? {
    let line = rawLine.hasSuffix("\r") ? String(rawLine.dropLast()) : rawLine
    if line.isEmpty {
      defer {
        data = []
        id = nil
      }
      guard !data.isEmpty else { return nil }
      if let id { lastEventId = id }
      return SSEEvent(id: id, data: data.joined(separator: "\n"))
    }
    if line.hasPrefix(":") { return nil }
    let field: Substring
    var value: Substring
    if let colon = line.firstIndex(of: ":") {
      field = line[..<colon]
      value = line[line.index(after: colon)...]
      if value.hasPrefix(" ") { value = value.dropFirst() }
    } else {
      field = Substring(line)
      value = ""
    }
    switch field {
    case "data": data.append(String(value))
    case "id": id = String(value)
    default: break
    }
    return nil
  }

  /// Parse a whole text (for tests): the events and the rest that is not complete.
  static func parse(_ text: String) -> [SSEEvent] {
    var parser = SSEParser()
    var events: [SSEEvent] = []
    var lines = text.components(separatedBy: "\n")
    if lines.last == "" { lines.removeLast() }
    for line in lines {
      if let event = parser.feed(line: line) { events.append(event) }
    }
    return events
  }
}

/// A message of an event stream: its status or an event.
nonisolated enum StreamMessage: Sendable {
  case connecting
  case open
  case closed
  case event(ServerEvent)
}

/// Read a Smith event stream with URLSession. It connects again with a
/// back-off, and (when `resume` is true) sends `Last-Event-ID`, so the server
/// replays what the app missed. Cancel the task that reads it to close it.
nonisolated enum EventStream {
  static let session: URLSession = {
    let configuration = URLSessionConfiguration.default
    // The server sends a keepalive comment every 15 seconds.
    configuration.timeoutIntervalForRequest = 45
    configuration.timeoutIntervalForResource = 7 * 24 * 3600
    configuration.requestCachePolicy = .reloadIgnoringLocalCacheData
    configuration.protocolClasses = [DemoServer.self] + (configuration.protocolClasses ?? [])
    return URLSession(configuration: configuration)
  }()

  static func open(url: URL, resume: Bool) -> AsyncStream<StreamMessage> {
    AsyncStream { continuation in
      let task = Task {
        var lastEventId: String?
        var attempt = 0
        while !Task.isCancelled {
          continuation.yield(.connecting)
          streamLog.debug("connect \(url.path(), privacy: .public)?\(url.query() ?? "", privacy: .public)")
          var request = URLRequest(url: url)
          request.setValue("text/event-stream", forHTTPHeaderField: "Accept")
          if resume, let lastEventId { request.setValue(lastEventId, forHTTPHeaderField: "Last-Event-ID") }
          do {
            let (bytes, response) = try await session.bytes(for: request)
            guard let http = response as? HTTPURLResponse, http.statusCode == 200 else {
              throw URLError(.badServerResponse)
            }
            continuation.yield(.open)
            streamLog.debug("open \(url.path(), privacy: .public)")
            attempt = 0
            var parser = SSEParser()
            var buffer: [UInt8] = []
            buffer.reserveCapacity(4096)
            for try await byte in bytes {
              if byte != 0x0A {
                buffer.append(byte)
                continue
              }
              let line = String(decoding: buffer, as: UTF8.self)
              buffer.removeAll(keepingCapacity: true)
              guard let event = parser.feed(line: line) else { continue }
              if let id = parser.lastEventId { lastEventId = id }
              if let decoded = ServerEvent.decode(Data(event.data.utf8)) {
                continuation.yield(.event(decoded))
              }
            }
          } catch {
            // Connect again below.
            streamLog.debug("error \(url.path(), privacy: .public): \(error.localizedDescription, privacy: .public)")
          }
          if Task.isCancelled { break }
          continuation.yield(.closed)
          attempt += 1
          let delay = min(10.0, 0.5 * pow(2, Double(min(attempt, 5))))
          try? await Task.sleep(for: .seconds(delay))
        }
        continuation.finish()
      }
      continuation.onTermination = { _ in task.cancel() }
    }
  }
}
