import Foundation
import Network
import os

private let forwardLog = Logger(subsystem: "net.aliabbas.smith", category: "forward")

/// The app as `smith forward` (`server/src/forward/cli.ts`): it listens on
/// `localhost:<port>` on this iPhone and sends each connection through a
/// WebSocket tunnel to the hub (`/api/preview/tunnel?machine=&port=`,
/// `services/preview-tunnel.ts`), which connects to the dev server's port
/// on its machine. The bytes go on unchanged, so the Preview's page has the
/// origin `http://localhost:<port>`, as on the machine: cookies and OAuth
/// callbacks bound to localhost work.
///
/// - Authentication is the web's: the hub trusts its network (Tailscale).
///   The tunnel request has no Origin header, and its Host is the hub's.
/// - Backpressure: each direction reads its next chunk only after the
///   other side took the last one.
/// - It listens on 127.0.0.1 and on ::1 (a page can resolve `localhost` to
///   either). A busy port takes the next free one (`portMoved`).
@MainActor @Observable
final class LocalForwarder {
  enum State: Equatable {
    case idle
    case starting
    case listening
    case failed(String)
  }

  let hub: SmithClient
  let machine: String
  /// The dev server's port on its machine.
  let port: Int
  let explicit: Bool

  private(set) var state: State = .idle
  /// The port on this iPhone: the server's, or the next free one.
  private(set) var localPort: Int?
  /// The last tunnel that the hub refused or that did not open.
  private(set) var lastError: String?
  /// Connections that are open now.
  private(set) var open = 0

  /// The port on this iPhone is not the server's (it was busy).
  var portMoved: Bool { localPort.map { $0 != port } ?? false }

  @ObservationIgnored private var listeners: [NWListener] = []
  @ObservationIgnored private var pipes: [ObjectIdentifier: Pipe] = [:]
  @ObservationIgnored private let queue = DispatchQueue(label: "net.aliabbas.smith.forward")

  private struct Pipe {
    var connection: NWConnection
    var socket: URLSessionWebSocketTask
  }

  init(hub: SmithClient, machine: String, port: Int, explicit: Bool = false) {
    self.explicit = explicit
    self.hub = hub
    self.machine = machine
    self.port = port
  }

  /// Listen (again): on the port of the last time, else the server's
  /// port, else the next free one. Returns the port on this iPhone.
  @discardableResult
  func start() async -> Int? {
    if state == .listening || state == .starting { return localPort }
    state = .starting
    let first = localPort ?? port
    var candidates = [first]
    candidates += (0..<50).map { port + $0 }.filter { $0 != first && $0 < 65536 }
    for candidate in candidates {
      guard let listener = await listen(host: "127.0.0.1", port: candidate) else { continue }
      // A stop while it started.
      guard state == .starting else {
        listener.cancel()
        return nil
      }
      listeners = [listener]
      // ::1 too, when it is free (a page can resolve localhost to it).
      let v6 = await listen(host: "::1", port: candidate)
      guard state == .starting else { v6?.cancel(); return nil }
      if let v6 { listeners.append(v6) }
      localPort = candidate
      state = .listening
      forwardLog.notice("listening on localhost:\(candidate) for \(self.machine, privacy: .public):\(self.port)")
      return candidate
    }
    state = .failed("No free port near \(port) on this iPhone.")
    return nil
  }

  /// Close the listeners and every open connection.
  func stop() {
    if !listeners.isEmpty {
      forwardLog.notice("closed localhost:\(self.localPort ?? 0)")
    }
    for listener in listeners { listener.cancel() }
    listeners = []
    for pipe in pipes.values {
      pipe.connection.cancel()
      pipe.socket.cancel(with: .goingAway, reason: nil)
    }
    pipes = [:]
    open = 0
    state = .idle
  }

  private func listen(host: String, port: Int) async -> NWListener? {
    guard let nwPort = NWEndpoint.Port(rawValue: UInt16(port)) else { return nil }
    let parameters = NWParameters.tcp
    parameters.requiredLocalEndpoint = .hostPort(host: NWEndpoint.Host(host), port: nwPort)
    parameters.allowLocalEndpointReuse = false
    guard let listener = try? NWListener(using: parameters) else { return nil }
    listener.newConnectionHandler = { [weak self] connection in
      Task { @MainActor in self?.accept(connection) }
    }
    let done = OSAllocatedUnfairLock(initialState: false)
    let ready = await withCheckedContinuation { (continuation: CheckedContinuation<Bool, Never>) in
      listener.stateUpdateHandler = { state in
        let result: Bool? =
          switch state {
          case .ready: true
          // A busy port fails, or waits.
          case .failed, .waiting, .cancelled: false
          default: nil
          }
        guard let result, done.withLock({ was in
          defer { was = true }
          return !was
        }) else { return }
        continuation.resume(returning: result)
      }
      listener.start(queue: queue)
    }
    guard ready else {
      listener.cancel()
      return nil
    }
    listener.stateUpdateHandler = { [weak self] state in
      if case .failed(let error) = state {
        Task { @MainActor in self?.failed(error.localizedDescription) }
      }
    }
    return listener
  }

  private func failed(_ message: String) {
    guard state == .listening else { return }
    stop()
    state = .failed(message)
  }

  private func accept(_ connection: NWConnection) {
    guard state == .listening, let url = hub.tunnelURL(machine: machine, port: port, explicit: explicit) else {
      connection.cancel()
      return
    }
    let socket = URLSession.shared.webSocketTask(with: url)
    socket.maximumMessageSize = 16 * 1024 * 1024
    let id = ObjectIdentifier(connection)
    pipes[id] = Pipe(connection: connection, socket: socket)
    open += 1
    connection.start(queue: queue)
    socket.resume()
    let up = Task.detached { await Self.localToHub(connection, socket) }
    Task.detached { [weak self] in
      let failure = await Self.hubToLocal(socket, connection)
      up.cancel()
      connection.cancel()
      socket.cancel(with: .normalClosure, reason: nil)
      await self?.closed(id, failure: failure)
    }
  }

  private func closed(_ id: ObjectIdentifier, failure: String?) {
    guard pipes.removeValue(forKey: id) != nil else { return }
    open = max(0, open - 1)
    if let failure {
      forwardLog.error("tunnel failed: \(failure, privacy: .public)")
      lastError = failure
    } else if lastError != nil {
      lastError = nil
    }
  }

  /// The browser's bytes to the hub, until the browser ends.
  private nonisolated static func localToHub(_ connection: NWConnection, _ socket: URLSessionWebSocketTask) async {
    do {
      while !Task.isCancelled {
        let (data, complete) = try await connection.receiveChunk()
        if let data, !data.isEmpty { try await socket.send(.data(data)) }
        if complete { break }
      }
    } catch {}
    socket.cancel(with: .normalClosure, reason: nil)
  }

  /// The dev server's bytes to the browser, until the tunnel ends. Returns
  /// why the tunnel did not open, or nil.
  private nonisolated static func hubToLocal(_ socket: URLSessionWebSocketTask, _ connection: NWConnection) async
    -> String?
  {
    var failure: String?
    do {
      while true {
        let message = try await socket.receive()
        let data: Data
        switch message {
        case .data(let bytes): data = bytes
        case .string(let text): data = Data(text.utf8)
        @unknown default: data = Data()
        }
        if !data.isEmpty { try await connection.sendChunk(data) }
      }
    } catch {
      // Not open: the hub refused the upgrade, or did not answer.
      let status = (socket.response as? HTTPURLResponse)?.statusCode
      if status != 101 {
        failure =
          status.map { "The hub refused the tunnel (\($0))." } ?? "The tunnel did not open: \(error.localizedDescription)"
      }
    }
    try? await connection.sendChunk(nil, complete: true)
    return failure
  }
}

extension NWConnection {
  /// The next bytes, and whether the other side ended.
  fileprivate nonisolated func receiveChunk() async throws -> (Data?, Bool) {
    try await withCheckedThrowingContinuation { continuation in
      receive(minimumIncompleteLength: 1, maximumLength: 64 * 1024) { data, _, complete, error in
        if let error {
          continuation.resume(throwing: error)
        } else {
          continuation.resume(returning: (data, complete))
        }
      }
    }
  }

  /// Send, and return when the connection took the bytes.
  fileprivate nonisolated func sendChunk(_ data: Data?, complete: Bool = false) async throws {
    try await withCheckedThrowingContinuation { (continuation: CheckedContinuation<Void, any Error>) in
      send(
        content: data, isComplete: complete,
        completion: .contentProcessed { error in
          if let error {
            continuation.resume(throwing: error)
          } else {
            continuation.resume()
          }
        })
    }
  }
}
