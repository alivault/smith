import AudioToolbox
import Observation
import OSLog
import UIKit
import UserNotifications

@MainActor
@Observable
final class PushManager {
  static let shared = PushManager()

  private static let enabledKey = "smith.push.enabled"
  private static let registeredKey = "smith.push.registered"
  private static let soundKey = "smith.push.sound"

  enum Sound: String, CaseIterable, Identifiable, Sendable {
    case smile = "smile.caf"
    case system = "default"
    case none

    var id: String { rawValue }

    var title: String {
      switch self {
      case .smile: "Smile"
      case .system: "Default (iOS)"
      case .none: "None"
      }
    }

    var notificationSound: UNNotificationSound? {
      switch self {
      case .smile: UNNotificationSound(named: UNNotificationSoundName(rawValue))
      case .system: .default
      case .none: nil
      }
    }

    @MainActor func preview() {
      switch self {
      case .smile:
        guard let url = Bundle.main.url(forResource: "smile", withExtension: "caf") else { return }
        if Self.smileID == 0 { AudioServicesCreateSystemSoundID(url as CFURL, &Self.smileID) }
        AudioServicesPlaySystemSound(Self.smileID)
      case .system:
        AudioServicesPlaySystemSound(1007)
      case .none:
        break
      }
    }

    @MainActor private static var smileID: SystemSoundID = 0
  }

  nonisolated struct Registration: Codable, Equatable, Sendable {
    var hub: URL
    var token: String
    var environment: String
  }

  nonisolated struct Status: Decodable, Equatable, Sendable {
    var configured: Bool
    var keyId: String?
    var teamId: String?
    var bundleId: String?
    var error: String?
    var devices: Int?
    var registered: Bool?
  }

  nonisolated struct Device: Decodable, Equatable, Sendable, Identifiable {
    var id: String
    var label: String?
    var environment: String
    var bundleId: String?
    var addedAt: Double
    var tokenSuffix: String
    var sound: String?
    var added: Date { Date(timeIntervalSince1970: addedAt / 1000) }
  }

  nonisolated struct TestResult: Decodable, Equatable, Sendable {
    nonisolated struct Channel: Decodable, Equatable, Sendable {
      var sent: Int?
      var failed: Int?
      var removed: Int?
      var errors: [String]?
    }
    var delivered: Int
    var webPush: Channel?
    var apns: Channel?
  }

  private(set) var authorization: UNAuthorizationStatus = .notDetermined
  private(set) var enabled: Bool
  private(set) var sound: Sound
  private(set) var token: String?
  private(set) var registration: Registration?
  private(set) var supported: Bool?
  private(set) var status: Status?
  private(set) var devices: [Device] = []
  private(set) var error: String?

  @ObservationIgnored private var client: SmithClient?
  private static let log = Logger(subsystem: "net.aliabbas.smith.native", category: "push")

  private init() {
    let defaults = UserDefaults.standard
    enabled = defaults.object(forKey: Self.enabledKey) as? Bool ?? true
    sound = defaults.string(forKey: Self.soundKey).flatMap(Sound.init(rawValue:)) ?? .smile
    if let data = defaults.data(forKey: Self.registeredKey) {
      registration = try? JSONDecoder().decode(Registration.self, from: data)
    }
  }

  var active: Bool {
    guard supported == true, enabled, authorization == .authorized || authorization == .provisional,
      let registration, let client, registration.hub == client.base, registration.token == token
    else { return false }
    return status?.configured != false
  }

  static let environment: String = {
    #if targetEnvironment(simulator)
      return "development"
    #else
      guard let url = Bundle.main.url(forResource: "embedded", withExtension: "mobileprovision"),
        let data = try? Data(contentsOf: url),
        let text = String(data: data, encoding: .isoLatin1),
        let start = text.range(of: "<?xml"), let end = text.range(of: "</plist>"),
        let plist = try? PropertyListSerialization.propertyList(
          from: Data(text[start.lowerBound..<end.upperBound].utf8), format: nil) as? [String: Any],
        let entitlements = plist["Entitlements"] as? [String: Any],
        let aps = entitlements["aps-environment"] as? String
      else { return "production" }
      return aps == "development" ? "development" : "production"
    #endif
  }()

  private var label: String { UIDevice.current.name }

  func start(client: SmithClient) async {
    guard !DemoServer.isDemo(client) else {
      supported = false
      return
    }
    let changed = self.client?.base != client.base
    self.client = client
    if changed { supported = nil; status = nil; devices = [] }
    await refreshAuthorization()
    let manifest: SmithClient.Manifest? = try? await client.get("/api/client/manifest", timeout: 8)
    supported = manifest?.capabilities?.features?.contains("apns-push") == true
    if let old = registration, old.hub != client.base {
      await unregister(old)
    }
    guard supported == true else { return }
    Self.log.info("push start: supported, enabled \(self.enabled), authorization \(self.authorization.rawValue)")
    if enabled && (authorization == .authorized || authorization == .provisional) {
      UIApplication.shared.registerForRemoteNotifications()
    }
    await refresh()
  }

  func refreshAuthorization() async {
    authorization = await UNUserNotificationCenter.current().notificationSettings().authorizationStatus
  }

  func didRegister(token data: Data) {
    token = data.map { String(format: "%02x", $0) }.joined()
    Self.log.info("APNs token …\(self.token?.suffix(6) ?? "", privacy: .public) (\(Self.environment, privacy: .public))")
    error = nil
    Task { await register() }
  }

  func didFail(_ failure: Error) {
    error = "APNs registration failed: \(failure.localizedDescription)"
    Self.log.error("APNs registration failed: \(failure.localizedDescription, privacy: .public)")
  }

  private func register() async {
    guard let client, let token, enabled, supported == true else { return }
    do {
      struct Answer: Decodable { var status: Status? }
      let answer: Answer = try await client.post(
        "/api/push/apns/register",
        [
          "token": .string(token), "environment": .string(Self.environment), "label": .string(label),
          "bundleId": .string(Bundle.main.bundleIdentifier ?? ""), "sound": .string(sound.rawValue),
        ], as: Answer.self)
      save(Registration(hub: client.base, token: token, environment: Self.environment))
      if let status = answer.status { self.status = status }
      error = nil
      await refresh()
    } catch {
      self.error = "The hub did not register this iPhone: \(error.localizedDescription)"
    }
  }

  private func unregister(_ old: Registration) async {
    let hub = SmithClient(base: old.hub)
    try? await hub.post("/api/push/apns/unregister", ["token": .string(old.token)])
    if registration == old { save(nil) }
  }

  private func save(_ value: Registration?) {
    registration = value
    if let value, let data = try? JSONEncoder().encode(value) {
      UserDefaults.standard.set(data, forKey: Self.registeredKey)
    } else {
      UserDefaults.standard.removeObject(forKey: Self.registeredKey)
    }
  }

  func forget(hub: URL) {
    guard let old = registration, old.hub == hub else { return }
    Task { await unregister(old) }
  }

  func setEnabled(_ on: Bool) async {
    enabled = on
    UserDefaults.standard.set(on, forKey: Self.enabledKey)
    if on {
      if authorization == .notDetermined {
        _ = try? await UNUserNotificationCenter.current().requestAuthorization(options: [.alert, .sound, .badge])
        await refreshAuthorization()
      }
      guard authorization == .authorized || authorization == .provisional else { return }
      if token != nil { await register() }
      UIApplication.shared.registerForRemoteNotifications()
    } else if let old = registration {
      await unregister(old)
      await refresh()
    }
  }

  func resume() async {
    await refreshAuthorization()
    guard supported == true, enabled, authorization == .authorized || authorization == .provisional else { return }
    UIApplication.shared.registerForRemoteNotifications()
  }

  func setSound(_ value: Sound) async {
    sound = value
    UserDefaults.standard.set(value.rawValue, forKey: Self.soundKey)
    if token != nil, registration != nil { await register() }
  }

  func refresh() async {
    guard let client, supported == true else { return }
    var query: [(String, String)] = []
    if let token { query.append(("token", token)) }
    if let status: Status = try? await client.get("/api/push/apns/status", query) { self.status = status }
    struct Devices: Decodable { var apnsDevices: [Device]? }
    if let list: Devices = try? await client.get("/api/push/devices") { devices = list.apnsDevices ?? [] }
  }

  func remove(_ device: Device) async throws {
    guard let client else { return }
    try await client.post("/api/push/apns/unregister", ["id": .string(device.id)])
    if isThisDevice(device) { save(nil) }
    await refresh()
  }

  func isThisDevice(_ device: Device) -> Bool {
    guard let token else { return false }
    return token.hasSuffix(device.tokenSuffix) && device.bundleId.map { $0 == Bundle.main.bundleIdentifier } ?? true
  }

  func sendTest() async throws -> TestResult {
    guard let client else { throw APIError(status: 0, message: "No server") }
    return try await client.post("/api/push/test", as: TestResult.self)
  }
}

final class AppDelegate: NSObject, UIApplicationDelegate {
  func application(
    _ application: UIApplication, didFinishLaunchingWithOptions launchOptions: [UIApplication.LaunchOptionsKey: Any]? = nil
  ) -> Bool {
    UNUserNotificationCenter.current().delegate = Notifier.shared
    return true
  }

  func application(_ application: UIApplication, didRegisterForRemoteNotificationsWithDeviceToken deviceToken: Data) {
    PushManager.shared.didRegister(token: deviceToken)
  }

  func application(_ application: UIApplication, didFailToRegisterForRemoteNotificationsWithError error: Error) {
    PushManager.shared.didFail(error)
  }
}
