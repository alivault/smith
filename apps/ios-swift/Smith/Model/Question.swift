import Foundation

nonisolated struct Question: Sendable, Equatable {
  enum Kind: String, Sendable { case choice, multi, confirm, text, form }
  enum Via: Sendable { case card, chat, agent }

  struct Option: Sendable, Equatable, Hashable {
    var label: String
    var description: String?
    var image: String?
  }

  struct Field: Sendable, Equatable, Hashable {
    var name: String
    var label: String
    var type: String
    var options: [String]
    var required: Bool
    var placeholder: String?
  }

  struct Picture: Sendable, Equatable, Identifiable {
    var id: String
    var path: String
    var label: String
    var option: String?
    var width: Double?
    var height: Double?

    var ratio: Double {
      guard let width, let height, width > 0, height > 0 else { return 4 / 3 }
      return width / height
    }
  }

  enum Status: Sendable, Equatable {
    case waiting
    case answered(text: String, via: Via)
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
  var answerValues: [String]?
  var pictures: [Picture]

  init(_ block: ToolBlock) {
    let args = block.args?.asObject ?? [:]
    let details = block.details?.object ?? [:]
    options = (args["options"]?.array ?? []).compactMap { value in
      if let label = value.string { return Option(label: label) }
      guard let label = value["label"]?.string else { return nil }
      return Option(label: label, description: value["description"]?.string, image: value["image"]?.string)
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
    pictures = Self.pictures(
      (args["images"]?.array ?? []).compactMap(\.string), options,
      files: (details["imageFiles"] ?? args["imageFiles"])?.object ?? [:])
    let state = details["status"]?.string
    if block.running && state != "answered" {
      status = .waiting
    } else if state == "answered" || (!block.running && !block.isError) {
      let answer = details["answer"]
      let via: Via = switch answer?["via"]?.string {
      case "chat": .chat
      case "agent": .agent
      default: .card
      }
      let text =
        answer?["text"]?.string
        ?? block.output.replacingOccurrences(
          of: "^(?:The user answered|Another agent answered)[^:]*: ", with: "", options: .regularExpression)
      status = .answered(text: text, via: via)
      if via == .card, let value = answer?["value"] {
        answerValues = value.string.map { [$0] } ?? value.array?.compactMap(\.string)
      }
    } else {
      status = .closed
    }
  }

  private static func pictures(_ images: [String], _ options: [Option], files: [String: JSONValue]) -> [Picture] {
    let wanted =
      images.map { (path: $0, label: $0.split(separator: "/").last.map(String.init) ?? $0, option: String?.none) }
      + options.compactMap { option in option.image.map { (path: $0, label: option.label, option: option.label) } }
    return wanted.enumerated().compactMap { index, picture in
      guard let file = files[picture.path], let url = file["url"]?.string else { return nil }
      return Picture(
        id: "picture-\(index)", path: url, label: picture.label, option: picture.option, width: file["width"]?.number,
        height: file["height"]?.number)
    }
  }

  func picture(_ option: Option) -> Picture? { pictures.first { $0.option == option.label } }

  var hasOptionPictures: Bool { pictures.contains { $0.option != nil } }

  var answered: (options: [Option], values: [String])? {
    guard let answerValues else { return nil }
    switch kind {
    case .choice, .multi: return options.isEmpty ? nil : (options, answerValues)
    case .confirm:
      let names = ["yes": "Yes", "no": "No"]
      guard let name = answerValues.first.flatMap({ names[$0] }) else { return nil }
      return (["Yes", "No"].map { Option(label: $0) }, [name])
    case .text, .form: return nil
    }
  }

  var questionPictures: [Picture] { pictures.filter { $0.option == nil } }

  var optionRatio: Double {
    min(2, max(0.5, pictures.first { $0.option != nil }?.ratio ?? 4 / 3))
  }

  func value(_ draft: QuestionDraft) -> JSONValue? {
    let other = draft.other.trimmingCharacters(in: .whitespacesAndNewlines)
    let chosen = options.map(\.label).filter(draft.selected.contains)
    if kind == .multi {
      let values = chosen + (other.isEmpty ? [] : [other])
      return values.isEmpty && draft.images.isEmpty ? nil : .array(values.map { .string($0) })
    }
    let value = chosen.first ?? other
    return value.isEmpty && draft.images.isEmpty ? nil : .string(value)
  }
}

nonisolated struct QuestionDraft: Sendable, Equatable {
  var selected: Set<String> = []
  var other = ""
  var text = ""
  var form: [String: String] = [:]
  var images: [PromptImage] = []

  mutating func choose(_ label: String, multi: Bool) {
    if multi {
      if selected.remove(label) == nil { selected.insert(label) }
    } else {
      selected = [label]
      other = ""
    }
  }

  mutating func type(_ other: String, multi: Bool) {
    self.other = other
    if !multi && !other.isEmpty { selected = [] }
  }
}
