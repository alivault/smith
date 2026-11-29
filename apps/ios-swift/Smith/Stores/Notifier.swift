import Foundation
import UserNotifications

/// Local notifications while the app runs: an agent finished its turn or
/// asks a question. A tap opens the agent.
@MainActor
final class Notifier: NSObject, UNUserNotificationCenterDelegate {
  static let shared = Notifier()

  /// The agent that a tapped notification opens.
  var onOpen: ((String) -> Void)?
  /// The agent on screen: no notification for it.
  var visibleAgentPath: String?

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

  func notify(_ agent: AgentSummary, status: AgentStatus) {
    guard authorized, agent.path != visibleAgentPath else { return }
    let content = UNMutableNotificationContent()
    content.title = agent.displayTitle
    switch status {
    case .waiting: content.body = "Waits for your answer."
    default:
      content.body = agent.lastMessagePreview.map { Format.plainText($0) } ?? "Finished."
    }
    content.subtitle = Format.projectName(agent.cwd ?? "")
    content.sound = .default
    content.userInfo = ["agentPath": agent.path]
    content.threadIdentifier = agent.path
    let request = UNNotificationRequest(
      identifier: "\(agent.id)-\(status)", content: content, trigger: nil)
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
    let path = response.notification.request.content.userInfo["agentPath"] as? String
    await MainActor.run {
      if let path { onOpen?(path) }
    }
  }
}
