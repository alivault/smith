import Foundation

/// The question of an `ask_user` tool call. Kinds: choice (one option),
/// multi (some options), confirm (yes or no), text, and form (named fields).
/// The answer goes to `/api/agent/answer`.
nonisolated struct Question: Sendable, Equatable {
  enum Kind: String, Sendable { case choice, multi, confirm, text, form }

  struct Option: Sendable, Equatable, Hashable {
    var label: String
    var description: String?
  }

  struct Field: Sendable, Equatable, Hashable {
    var name: String
    var label: String
    var type: String  // text, textarea, number, boolean, select
    var options: [String]
    var required: Bool
    var placeholder: String?
  }

  enum Status: Sendable, Equatable {
    case waiting
    case answered(text: String, viaChat: Bool)
    case closed
  }

  var id: String
  var prompt: String
  var kind: Kind
  var options: [Option]
  var fields: [Field]
  var allowOther: Bool
  var placeholder: String?
  var status: Status
  /// The chosen values of an answer from the app or the web (a string, or
  /// labels): the card shows the choices done. Nil for an answer in chat.
  var answerValues: [String]?

  init(_ block: ToolBlock) {
    let args = block.args?.asObject ?? [:]
    let details = block.details?.object ?? [:]
    options = (args["options"]?.array ?? []).compactMap { value in
      if let label = value.string { return Option(label: label) }
      guard let label = value["label"]?.string else { return nil }
      return Option(label: label, description: value["description"]?.string)
    }
    fields = (args["fields"]?.array ?? []).compactMap { value in
      guard let name = value["name"]?.string else { return nil }
      return Field(
        name: name, label: value["label"]?.string ?? name, type: value["type"]?.string ?? "text",
        options: (value["options"]?.array ?? []).compactMap { $0.string ?? $0["label"]?.string },
        required: value["required"]?.bool ?? false, placeholder: value["placeholder"]?.string)
    }
    kind =
      args["kind"]?.string.flatMap(Kind.init(rawValue:))
      ?? (fields.isEmpty ? (options.isEmpty ? .text : .choice) : .form)
    id = details["questionId"]?.string ?? block.callId ?? ""
    prompt = args["question"]?.string ?? ""
    allowOther = args["allow_other"]?.bool ?? false
    placeholder = args["placeholder"]?.string
    let state = details["status"]?.string
    if block.running && state != "answered" {
      status = .waiting
    } else if state == "answered" || (!block.running && !block.isError) {
      let answer = details["answer"]
      let text =
        answer?["text"]?.string
        ?? block.output.replacingOccurrences(of: "^The user answered[^:]*: ", with: "", options: .regularExpression)
      status = .answered(text: text, viaChat: answer?["via"]?.string == "chat")
      if answer?["via"]?.string != "chat", let value = answer?["value"] {
        answerValues = value.string.map { [$0] } ?? value.array?.compactMap(\.string)
      }
    } else {
      status = .closed
    }
  }
}
