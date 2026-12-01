import Foundation
import UserNotifications

/// Local notifications while the app runs: an agent finished its turn or
/// asks a question, on any machine. A tap opens the agent.
@MainActor
final class Notifier: NSObject, UNUserNotificationCenterDelegate {
  static let shared = Notifier()

  /// The agent that a tapped notification opens.
  var onOpen: ((AgentRef) -> Void)?
  /// The agent on screen: no notification for it.
  var visibleAgent: AgentRef?

  private var authorized = false

  func setUp() {
    let center = UNUserNotificationCenter.current()
    center.delegate = self
    // For screenshots: `-noNotificationPrompt YES` skips the system prompt.
    if UserDefaults.standard.bool(forKey: "noNotificationPrompt") { return }
    Task {
      authorized = (try? await center.requestAuthorization(options: [.alert, .sound, .badge])) ?? false
    }
  }

  /// `machineName`: the machine of a remote agent, shown with its project.
  func notify(_ ref: AgentRef, _ agent: AgentSummary, status: AgentStatus, machineName: String? = nil) {
    guard authorized, ref != visibleAgent else { return }
    let content = UNMutableNotificationContent()
    content.title = agent.displayTitle
    switch status {
    case .waiting: content.body = "Waits for your answer."
    default:
      content.body = agent.lastMessagePreview.map { Format.plainText($0) } ?? "Finished."
    }
    content.subtitle = [machineName, Format.projectName(agent.cwd ?? "")].compactMap { $0 }.joined(separator: " · ")
    content.sound = .default
    content.userInfo = ["agentPath": ref.path, "machine": ref.machine]
    content.threadIdentifier = ref.machine + "/" + ref.path
    let request = UNNotificationRequest(
      identifier: "\(ref.machine)-\(agent.id)-\(status)", content: content, trigger: nil)
    UNUserNotificationCenter.current().add(request)
  }

  nonisolated func userNotificationCenter(
    _ center: UNUserNotificationCenter, willPresent notification: UNNotification
  ) async -> UNNotificationPresentationOptions {
    [.banner, .list, .sound]
  }

  nonisolated func userNotificationCenter(
    _ center: UNUserNotificationCenter, didReceive response: UNNotificationResponse
  ) async {
    let info = response.notification.request.content.userInfo
    let path = info["agentPath"] as? String
    let machine = (info["machine"] as? String) ?? SmithClient.localMachine
    await MainActor.run {
      if let path { onOpen?(AgentRef(machine, path)) }
    }
  }
}
