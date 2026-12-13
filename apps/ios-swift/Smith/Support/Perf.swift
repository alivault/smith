import Foundation
import os

#if DEBUG
  /// Measurements of the streaming work (`-perf YES`): counts and main-thread
  /// time per kind, logged (category "perf") when a reply ends.
  @MainActor
  enum Perf {
    static let on = UserDefaults.standard.bool(forKey: "perf")
    private static let log = Logger(subsystem: "net.aliabbas.smith.native", category: "perf")
    private static var counts: [String: Int] = [:]
    private static var times: [String: Double] = [:]
    private static var firstDelta: Date?
    private static var lastDelta: Date?

    static func count(_ name: String) {
      guard on else { return }
      counts[name, default: 0] += 1
    }

    static func time<T>(_ name: String, _ work: () -> T) -> T {
      guard on else { return work() }
      let start = DispatchTime.now().uptimeNanoseconds
      let value = work()
      counts[name, default: 0] += 1
      times[name, default: 0] += Double(DispatchTime.now().uptimeNanoseconds - start) / 1e6
      return value
    }

    static func delta() {
      guard on else { return }
      if firstDelta == nil { firstDelta = .now }
      lastDelta = .now
      counts["delta", default: 0] += 1
    }

    /// The reply ended: log and start again.
    static func report(_ label: String) {
      guard on, let firstDelta, let lastDelta else { return }
      let names = Set(counts.keys).sorted()
      let parts = names.map { name in
        times[name].map { String(format: "%@=%d/%.0fms", name, counts[name] ?? 0, $0) } ?? "\(name)=\(counts[name] ?? 0)"
      }
      let span = lastDelta.timeIntervalSince(firstDelta)
      log.info(
        "PERF \(label, privacy: .public) span=\(String(format: "%.2f", span), privacy: .public)s \(parts.joined(separator: " "), privacy: .public)"
      )
      counts = [:]
      times = [:]
      self.firstDelta = nil
      self.lastDelta = nil
    }
  }
#endif
