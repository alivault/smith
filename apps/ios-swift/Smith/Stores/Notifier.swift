import Foundation
import UserNotifications

@MainActor
final class Notifier: NSObject, UNUserNotificationCenterDelegate {
  static let shared = Notifier()

  var onOpen: ((AgentRef) -> Void)? {
    didSet {
      if let onOpen, let pending {
        self.pending = nil
        onOpen(pending)
      }
    }
  }
  var visibleAgent: AgentRef?
  private var pending: AgentRef?

  func setUp() async {
    let center = UNUserNotificationCenter.current()
    center.delegate = self
    #if DEBUG
      if UserDefaults.standard.bool(forKey: "noNotificationPrompt") { return }
    #endif
    if await center.notificationSettings().authorizationStatus == .notDetermined {
      _ = try? await center.requestAuthorization(options: [.alert, .sound, .badge])
    }
  }

  func notify(_ ref: AgentRef, _ agent: AgentSummary, status: AgentStatus, machineName: String? = nil) {
    let push = PushManager.shared
    guard push.authorization == .authorized, !push.active, ref != visibleAgent else { return }
    let content = UNMutableNotificationContent()
    content.title = agent.displayTitle
    switch status {
    case .waiting: content.body = "Waits for your answer."
    default:
      content.body = agent.lastMessagePreview.map { Format.plainText($0) } ?? "Finished."
    }
    content.subtitle = [machineName, Format.projectName(agent.cwd ?? "")].compactMap { $0 }.joined(separator: " · ")
    content.sound = PushManager.shared.sound.notificationSound
    content.userInfo = ["agentPath": ref.path, "machine": ref.machine]
    content.threadIdentifier = ref.machine + "/" + ref.path
    let request = UNNotificationRequest(
      identifier: "\(ref.machine)-\(agent.id)-\(status)", content: content, trigger: nil)
    UNUserNotificationCenter.current().add(request)
  }

  nonisolated static func ref(_ info: [AnyHashable: Any]) -> AgentRef? {
    if let path = info["agentPath"] as? String {
      return AgentRef((info["machine"] as? String) ?? SmithClient.localMachine, path)
    }
    var machine = info["machineId"] as? String
    var agent = info["agentId"] as? String
    if agent?.isEmpty != false, let url = (info["url"] as? String).flatMap({ URLComponents(string: $0) }) {
      let items = url.queryItems ?? []
      agent = items.first { $0.name == "agent" }?.value
      machine = machine ?? items.first { $0.name == "machine" }?.value
    }
    guard let agent, !agent.isEmpty else { return nil }
    let path = agent.contains(":") ? agent : "smith:\(agent)"
    return AgentRef(machine.flatMap { $0.isEmpty ? nil : $0 } ?? SmithClient.localMachine, path)
  }

  nonisolated func userNotificationCenter(
    _ center: UNUserNotificationCenter, willPresent notification: UNNotification,
    withCompletionHandler completionHandler: @escaping @Sendable (UNNotificationPresentationOptions) -> Void
  ) {
    let ref = Self.ref(notification.request.content.userInfo)
    Task { @MainActor in
      var options: UNNotificationPresentationOptions = [.banner, .list]
      if PushManager.shared.sound != .none { options.insert(.sound) }
      completionHandler(ref != nil && ref == visibleAgent ? [] : options)
    }
  }

  nonisolated func userNotificationCenter(
    _ center: UNUserNotificationCenter, didReceive response: UNNotificationResponse,
    withCompletionHandler completionHandler: @escaping @Sendable () -> Void
  ) {
    let ref = Self.ref(response.notification.request.content.userInfo)
    Task { @MainActor in
      if let ref {
        if let onOpen { onOpen(ref) } else { pending = ref }
      }
      completionHandler()
    }
  }
}
