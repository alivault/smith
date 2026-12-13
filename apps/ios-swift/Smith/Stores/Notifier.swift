import Foundation
import UserNotifications

/// The notifications of the app: the hub's pushes (`PushManager`), and
/// local notifications while the app runs when the hub cannot push (an
/// older hub, or push off). A tap opens the agent, also at a cold launch.
@MainActor
final class Notifier: NSObject, UNUserNotificationCenterDelegate {
  static let shared = Notifier()

  /// The agent that a tapped notification opens. A tap before it is set
  /// (a cold launch) waits for it.
  var onOpen: ((AgentRef) -> Void)? {
    didSet {
      if let onOpen, let pending {
        self.pending = nil
        onOpen(pending)
      }
    }
  }
  /// The agent on screen: no notification for it.
  var visibleAgent: AgentRef?
  private var pending: AgentRef?

  /// Ask for permission at the first launch (Settings can ask later).
  func setUp() async {
    let center = UNUserNotificationCenter.current()
    center.delegate = self
    // For screenshots: `-noNotificationPrompt YES` skips the system prompt.
    #if DEBUG
      if UserDefaults.standard.bool(forKey: "noNotificationPrompt") { return }
    #endif
    if await center.notificationSettings().authorizationStatus == .notDetermined {
      _ = try? await center.requestAuthorization(options: [.alert, .sound, .badge])
    }
  }

  /// `machineName`: the machine of a remote agent, shown with its project.
  /// Not while the hub pushes: its push would alert a second time.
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

  /// The agent of a notification: a local one (`agentPath`, `machine`), or
  /// the hub's push (`machineId`, `agentId`, else the query of `url`:
  /// `/?machine=…&agent=…`). A test has none.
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

  /// While the app is open: the banner, unless the agent's conversation
  /// is on screen. The completion-handler forms, called on the main
  /// thread: the async ones finished off it, and UIKit stopped the app at a
  /// tap ("_performBlockAfterCATransactionCommitSynchronizes").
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
