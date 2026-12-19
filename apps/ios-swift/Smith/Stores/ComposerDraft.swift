import Foundation
import Observation

/// Like web session storage: never write prompts to disk. Keep unsent drafts across
/// navigation, even if an upload or a send ends after the conversation closes.
@MainActor @Observable
final class ComposerDraft {
  private struct Key: Hashable {
    let client: SmithClient
    let agent: String
  }
  private static var pending: [Key: ComposerDraft] = [:]
  private var key: Key
  private init(key: Key) { self.key = key }

  static func open(_ api: AgentAPI) -> ComposerDraft {
    let key = Key(client: api.client, agent: api.agentPath)
    return pending[key] ?? ComposerDraft(key: key)
  }

  /// Keep the same field and selection while a tree edit changes the agent.
  func move(to api: AgentAPI) {
    if Self.pending[key] === self { Self.pending[key] = nil }
    key = Key(client: api.client, agent: api.agentPath)
    remember()
  }

  var text = "" { didSet { remember() } }
  var skill: String? { didSet { remember() } }
  var images: [PromptImage] = [] { didSet { remember() } }
  var selection = NSRange(location: 0, length: 0)
  var importing = 0 { didSet { remember() } }
  var sending = false { didSet { remember() } }

  private func remember() {
    let empty = text.isEmpty && skill == nil && images.isEmpty && importing == 0 && !sending
    Self.pending[key] = empty ? nil : self
  }

  var serialized: String {
    guard let skill else { return text }
    return "/skill:\(skill)" + (text.isEmpty ? "" : " " + text)
  }

  func replace(_ value: String, skill: String? = nil) {
    self.skill = skill
    text = value
    selection = NSRange(location: value.utf16.count, length: 0)
  }

  func restore(_ value: String) {
    if value.hasPrefix("/skill:"), let command = ComposerCommand.parse(value), command.name.count > 6 {
      replace(command.args, skill: String(command.name.dropFirst(6)))
    } else {
      replace(value)
    }
  }

  func append(path: String) {
    let separator = text.last?.isWhitespace == false ? "\n" : ""
    replace(text + separator + path + "\n", skill: skill)
  }
}
