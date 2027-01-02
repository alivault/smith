import Foundation
import OSLog

let streamLog = Logger(subsystem: "net.aliabbas.smith.native", category: "stream")

nonisolated struct SSEEvent: Sendable, Equatable {
  var id: String?
  var data: String
}

nonisolated struct SSEParser: Sendable {
  private var data: [String] = []
  private var id: String?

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

nonisolated enum StreamMessage: Sendable {
  case connecting
  case open
  case closed
  case event(ServerEvent)
}

nonisolated enum EventStream {
  static let session: URLSession = {
    let configuration = URLSessionConfiguration.default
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
