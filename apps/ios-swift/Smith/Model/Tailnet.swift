import Foundation

/// The devices of the hub's tailnet (`GET /api/tailscale/devices`), and
/// which of them run Smith over Tailscale Serve. Every field is optional:
/// the route is new, and an older or newer server may differ.
nonisolated struct TailnetDevices: Decodable, Sendable, Equatable {
  var ok: Bool?
  var available: Bool?
  var reason: String?
  /// This hub's own device (its `smith` is the hub, when Serve runs).
  var me: Device?
  var devices: [Device]

  nonisolated struct Device: Decodable, Sendable, Equatable, Identifiable {
    var id: String
    var name: String
    var dnsName: String?
    var os: String?
    var online: Bool?
    var smith: Smith?
    /// Its Tailscale addresses (Add Machine skips machines added by IP).
    var ips: [String]?

    nonisolated struct Smith: Decodable, Sendable, Equatable {
      var url: String?
      var version: String?
    }

    private enum Keys: String, CodingKey { case id, name, dnsName, os, online, smith, ips }

    init(from decoder: Decoder) throws {
      let container = try decoder.container(keyedBy: Keys.self)
      dnsName = try? container.decodeIfPresent(String.self, forKey: .dnsName)
      let name = (try? container.decodeIfPresent(String.self, forKey: .name)) ?? nil
      self.name = name ?? dnsName?.split(separator: ".").first.map(String.init) ?? "Device"
      id = ((try? container.decodeIfPresent(String.self, forKey: .id)) ?? nil) ?? dnsName ?? self.name
      os = try? container.decodeIfPresent(String.self, forKey: .os)
      online = try? container.decodeIfPresent(Bool.self, forKey: .online)
      smith = try? container.decodeIfPresent(Smith.self, forKey: .smith)
      ips = try? container.decodeIfPresent([String].self, forKey: .ips)
    }

    init(id: String, name: String, dnsName: String?, online: Bool?, smith: Smith?) {
      self.id = id
      self.name = name
      self.dnsName = dnsName
      self.online = online
      self.smith = smith
    }

    /// The Smith URL, when this device runs one.
    var smithURL: URL? { smith?.url.flatMap(SmithClient.normalize) }

    /// True when this device's Smith is the server at `url` (the same
    /// host; the URLs may differ in a slash or the port).
    func isServer(_ url: URL?) -> Bool {
      guard let url, let host = url.host()?.lowercased() else { return false }
      if let smithHost = smithURL?.host()?.lowercased(), smithHost == host { return true }
      let dns = dnsName.map { $0.hasSuffix(".") ? String($0.dropLast()) : $0 }?.lowercased()
      return dns == host
    }
  }

  private enum Keys: String, CodingKey {
    case ok, available, reason, devices
    case me = "self"
  }

  init(from decoder: Decoder) throws {
    let container = try decoder.container(keyedBy: Keys.self)
    ok = try? container.decodeIfPresent(Bool.self, forKey: .ok)
    available = try? container.decodeIfPresent(Bool.self, forKey: .available)
    reason = try? container.decodeIfPresent(String.self, forKey: .reason)
    me = try? container.decodeIfPresent(Device.self, forKey: .me)
    // One bad device does not drop the others.
    var list: [Device] = []
    if var items = try? container.nestedUnkeyedContainer(forKey: .devices) {
      while !items.isAtEnd {
        if let device = try? items.decode(Device.self) {
          list.append(device)
        } else {
          _ = try? items.decode(JSONValue.self)
        }
      }
    }
    devices = list
  }

  init(available: Bool, devices: [Device]) {
    self.available = available
    self.devices = devices
  }
}
