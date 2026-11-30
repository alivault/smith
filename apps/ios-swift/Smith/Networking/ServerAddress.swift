import Darwin
import Foundation

/// What the user typed on Connect, and the URLs to try for it. A Smith on a
/// phone is reached through Tailscale Serve, whose certificate names the
/// machine's full MagicDNS name (`mac.tailnet.ts.net`): a short machine
/// name (`macbook-pro`) or a Tailscale IP fails TLS. So a short name or a
/// Tailscale IP is first looked up to its `.ts.net` name on the device.
nonisolated enum ServerAddress {
  /// The host of an input without a scheme ("macbook-pro" from
  /// "macbook-pro:3141/x"); nil when the input has a scheme.
  static func bareHost(_ input: String) -> String? {
    let value = input.trimmingCharacters(in: .whitespacesAndNewlines)
    guard !value.isEmpty, value.range(of: "^[a-z][a-z0-9+.-]*://", options: [.regularExpression, .caseInsensitive]) == nil
    else { return nil }
    let host = value.split(separator: "/", maxSplits: 1).first.map(String.init) ?? value
    if host.hasPrefix("[") { return host }
    return host.split(separator: ":", maxSplits: 1).first.map(String.init)
  }

  /// The port and path after the host ("…:3141/x" → ":3141/x").
  static func rest(_ input: String) -> String {
    let value = input.trimmingCharacters(in: .whitespacesAndNewlines)
    guard let host = bareHost(value), let range = value.range(of: host) else { return "" }
    return String(value[range.upperBound...])
  }

  /// A Tailscale IPv4 address (100.64.0.0/10).
  static func isTailscaleIP(_ host: String) -> Bool {
    let parts = host.split(separator: ".").compactMap { Int($0) }
    guard parts.count == 4, parts.allSatisfy({ (0...255).contains($0) }) else { return false }
    return parts[0] == 100 && (64...127).contains(parts[1])
  }

  /// True when the host should be looked up first: a short name (no dot,
  /// not localhost) or a Tailscale IP.
  static func needsLookup(_ input: String) -> Bool {
    guard let host = bareHost(input) else { return false }
    if host.lowercased() == "localhost" || host.hasPrefix("[") { return false }
    return !host.contains(".") || isTailscaleIP(host)
  }

  /// The URLs to try, in order: `https://<canonical>` when the lookup gave
  /// a `.ts.net` name, then the input as typed (https unless it is a local
  /// address), then `http://<input>`. No duplicates.
  static func candidates(_ input: String, canonical: String?) -> [URL] {
    var result: [URL] = []
    func add(_ url: URL?) {
      if let url, !result.contains(url) { result.append(url) }
    }
    if let canonical {
      let name = canonical.hasSuffix(".") ? String(canonical.dropLast()) : canonical
      if name.lowercased().hasSuffix(".ts.net") {
        add(SmithClient.normalize("https://" + name + rest(input)))
      }
    }
    add(SmithClient.normalize(input))
    if bareHost(input) != nil {
      let value = input.trimmingCharacters(in: .whitespacesAndNewlines)
      add(SmithClient.normalize("https://" + value))
      add(SmithClient.normalize("http://" + value))
    }
    return result
  }

  /// The canonical name of a host, from the system resolver (with
  /// MagicDNS's search domain): `getaddrinfo` with `AI_CANONNAME`, or a
  /// reverse lookup for an IP. Off the main thread; nil when it fails.
  static func canonicalName(_ host: String) async -> String? {
    await Task.detached(priority: .userInitiated) { () -> String? in
      if isTailscaleIP(host) { return reverse(host) }
      var hints = addrinfo()
      hints.ai_flags = AI_CANONNAME
      hints.ai_family = AF_UNSPEC
      hints.ai_socktype = SOCK_STREAM
      var info: UnsafeMutablePointer<addrinfo>?
      guard getaddrinfo(host, nil, &hints, &info) == 0, let first = info else { return nil }
      defer { freeaddrinfo(info) }
      guard let name = first.pointee.ai_canonname else { return nil }
      return String(cString: name)
    }.value
  }

  /// The name of an IPv4 address (PTR), as MagicDNS answers it.
  private static func reverse(_ ip: String) -> String? {
    var address = sockaddr_in()
    address.sin_len = UInt8(MemoryLayout<sockaddr_in>.size)
    address.sin_family = sa_family_t(AF_INET)
    guard inet_pton(AF_INET, ip, &address.sin_addr) == 1 else { return nil }
    var name = [CChar](repeating: 0, count: Int(NI_MAXHOST))
    let status = withUnsafePointer(to: &address) {
      $0.withMemoryRebound(to: sockaddr.self, capacity: 1) {
        getnameinfo($0, socklen_t(MemoryLayout<sockaddr_in>.size), &name, socklen_t(name.count), nil, 0, NI_NAMEREQD)
      }
    }
    guard status == 0 else { return nil }
    let bytes = name.prefix { $0 != 0 }.map { UInt8(bitPattern: $0) }
    return String(decoding: bytes, as: UTF8.self)
  }
}
