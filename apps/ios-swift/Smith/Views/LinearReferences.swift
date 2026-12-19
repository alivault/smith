import SwiftUI

/// One set of team keys per hub. Only the connected workspace can turn a
/// bare identifier into a link. A link into another workspace stays external.
@MainActor @Observable
final class LinearReferences {
  private struct Keys: Decodable {
    let teamKeys: Set<String>
    let urlKey: String
  }

  private var keys: Keys?
  private static let pattern = try? NSRegularExpression(
    pattern: #"(?<![\w/#-])([A-Za-z][A-Za-z0-9_]*)-\d+(?![\w-])"#)

  func load(_ hub: SmithClient) async {
    guard !DemoServer.isDemo(hub) else { return }
    let result: Keys? = try? await hub.get("/api/linear/keys")
    guard !Task.isCancelled else { return }
    keys = result
  }

  func reference(_ url: URL, session: LinearLink?) -> LinearLink? {
    if let session, session.link == url { return session }
    let parts = url.pathComponents
    guard url.scheme == "https", url.host() == "linear.app", parts.count >= 4,
      parts[1] == keys?.urlKey, parts[2] == "issue",
      parts[3].wholeMatch(of: /[A-Za-z][A-Za-z0-9_]*-\d+/) != nil else { return nil }
    let id = parts[3].uppercased()
    return LinearLink(id: id, identifier: id, title: id, url: url.absoluteString)
  }

  func linking(_ source: AttributedString) -> AttributedString {
    guard let keys, !keys.urlKey.isEmpty, !keys.teamKeys.isEmpty, let pattern = Self.pattern,
      source.characters.contains("-") else { return source }
    let text = String(source.characters)
    var result = source
    for match in pattern.matches(in: text, range: NSRange(text.startIndex..., in: text)) {
      guard let key = Range(match.range(at: 1), in: text), keys.teamKeys.contains(String(text[key])),
        let token = Range(match.range, in: text), let range = Range(match.range, in: source),
        source[range].runs.allSatisfy({ $0.link == nil && $0.inlinePresentationIntent?.contains(.code) != true })
      else { continue }
      result[range].link = URL(string: "https://linear.app/\(keys.urlKey)/issue/\(text[token])")
    }
    return result
  }
}

/// The cached Markdown parser is shared between hubs. Add links after parsing
/// so the cache never carries one workspace's URLs into another.
struct ConversationInline: View {
  let text: String
  @Environment(ConversationStore.self) private var store: ConversationStore?

  var body: some View {
    let value = MarkdownBlock.inline(text)
    Text(store?.linearReferences?.linking(value) ?? value)
  }
}
