import Foundation

/// One window of a provider's usage (`GET /api/provider-usage`): "5h" or
/// "Week" for Anthropic.
nonisolated struct ProviderUsageWindow: Decodable, Sendable, Hashable {
  var label: String
  var usedPercent: Double
  var model: String?
  var resetsIn: String?
  /// How much of the window passed, for the pace mark.
  var elapsedPercent: Double?
}

nonisolated struct ProviderUsageResponse: Decodable, Sendable {
  var windows: [ProviderUsageWindow]?
}

/// The context window and the session and weekly usage of an agent, as the
/// web builds them (`features/smith/context-usage.tsx`).
nonisolated struct UsageView: Sendable, Equatable {
  struct Quota: Sendable, Equatable {
    var label: String
    var used: Double?
    var limit: Double?
    var percent: Double?
    var timeLeft: String?
  }

  struct Ring: Sendable, Equatable, Identifiable {
    var id: String
    var label: String
    var percent: Double?
    var pacePercent: Double?
  }

  var contextWindow: Double
  var tokens: Double?
  var compactAt: Double?
  var backgroundAt: Double?
  var compactions: Int
  /// The rounded percent of the context window, 0 to 100.
  var percent: Double?
  var fiveHour: Quota?
  var weekly: Quota?
  var providerWindows: [ProviderUsageWindow]
  var rings: [Ring]

  var compactAtPercent: Double? { compactAt.map { $0 / contextWindow * 100 } }
  var displayPercent: String { percent.map { "\(Int($0))%" } ?? "Pending" }

  var compactionText: String? {
    guard let compactAt else { return nil }
    guard let backgroundAt else { return "Compacts at \(Self.compact(compactAt))" }
    return "Compacts at \(Self.compact(compactAt)) · starts in the background at \(Self.compact(backgroundAt))"
  }

  var accessibilityLabel: String {
    let window = Self.compact(contextWindow)
    var text: String
    if percent == nil {
      text = "Context window. Usage estimate pending. \(window) token window."
    } else if let tokens {
      text = "Context window. \(displayPercent) used. \(Self.compact(tokens)) / \(window) tokens used."
    } else {
      text = "Context window. \(displayPercent) used. \(window) tokens available."
    }
    for ring in rings.dropFirst() {
      text +=
        ring.percent.map { " \(ring.label). \(Int($0.rounded()))% used." }
        ?? " \(ring.label). Usage estimate unavailable."
    }
    return text
  }

  // MARK: - Build

  init?(_ usage: ContextUsage?, windows: [ProviderUsageWindow], model: ModelOption? = nil, now: Date = .now) {
    guard let raw = usage?.raw, let contextWindow = raw["contextWindow"]?.number, contextWindow > 0 else {
      return nil
    }
    self.contextWindow = contextWindow
    tokens = raw["tokens"]?.number
    let rawPercent = raw["percent"]?.number ?? tokens.map { $0 / contextWindow * 100 }
    percent = rawPercent.map { min(100, max(0, $0.rounded())) }
    compactAt = raw["compactAt"]?.number
    backgroundAt = raw["backgroundAt"]?.number
    compactions = Int(raw["compactions"]?.number ?? 0)
    fiveHour = Self.quota(
      raw, label: "5h usage",
      records: ["fiveHourUsage", "fiveHour", "usage5h", "5h", "fiveHourLimit"],
      used: ["used", "tokens", "usage", "fiveHourUsed", "fiveHourTokens", "usage5h"],
      limit: ["limit", "total", "max", "fiveHourLimit", "limit5h"],
      percent: ["percent", "percentage", "fiveHourPercent", "percent5h"],
      timeLeft: ["timeLeft", "remaining", "fiveHourTimeLeft", "timeLeft5h"],
      resetAt: ["resetAt", "resetsAt", "expiresAt", "fiveHourResetAt", "resetAt5h"], now: now)
    weekly = Self.quota(
      raw, label: "Weekly usage",
      records: ["weeklyUsage", "weekly", "usageWeekly", "week", "weeklyLimit"],
      used: ["used", "tokens", "usage", "weeklyUsed", "weeklyTokens", "usageWeekly"],
      limit: ["limit", "total", "max", "weeklyLimit", "limitWeekly"],
      percent: ["percent", "percentage", "weeklyPercent", "percentWeekly"],
      timeLeft: ["timeLeft", "remaining", "weeklyTimeLeft", "timeLeftWeekly"],
      resetAt: ["resetAt", "resetsAt", "expiresAt", "weeklyResetAt", "resetAtWeekly"], now: now)
    providerWindows = windows
    rings = Self.rings(contextPercent: percent, fiveHour: fiveHour, weekly: weekly, windows: windows, model: model)
  }

  /// The keys that a quota inside the usage object itself must not read:
  /// they belong to the context.
  private static let genericKeys: Set<String> = [
    "used", "tokens", "usage", "limit", "total", "max", "percent", "percentage", "timeLeft", "remaining",
    "resetAt", "resetsAt", "expiresAt",
  ]

  private static func quota(
    _ usage: [String: JSONValue], label: String, records: [String], used: [String], limit: [String],
    percent: [String], timeLeft: [String], resetAt: [String], now: Date
  ) -> Quota? {
    let record = records.lazy.compactMap { usage[$0]?.object }.first
    let source = record ?? usage
    func keys(_ keys: [String]) -> [String] { record != nil ? keys : keys.filter { !genericKeys.contains($0) } }
    func number(_ list: [String]) -> Double? {
      keys(list).lazy.compactMap { source[$0]?.number.flatMap { $0.isFinite ? $0 : nil } }.first
    }
    let usedValue = number(used)
    let limitValue = number(limit)
    var percentValue = number(percent)
    if percentValue == nil, let usedValue, let limitValue, limitValue > 0 { percentValue = usedValue / limitValue * 100 }
    var left = keys(timeLeft).lazy.compactMap { key -> String? in
      guard let text = source[key]?.string, !text.trimmingCharacters(in: .whitespaces).isEmpty else { return nil }
      return text
    }.first
    if left == nil, let reset = keys(resetAt).lazy.compactMap({ timestamp(source[$0]) }).first {
      let remaining = reset - now.timeIntervalSince1970 * 1000
      left = remaining <= 0 ? "0m" : duration(remaining)
    }
    if usedValue == nil && limitValue == nil && percentValue == nil && left == nil { return nil }
    return Quota(
      label: label, used: usedValue, limit: limitValue, percent: percentValue.map { min(100, max(0, $0)) },
      timeLeft: left)
  }

  private static func timestamp(_ value: JSONValue?) -> Double? {
    if let number = value?.number, number.isFinite { return number < 10_000_000_000 ? number * 1000 : number }
    guard let text = value?.string?.trimmingCharacters(in: .whitespaces), !text.isEmpty else { return nil }
    if let number = Double(text) { return number < 10_000_000_000 ? number * 1000 : number }
    let formatter = ISO8601DateFormatter()
    formatter.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
    if let date = formatter.date(from: text) { return date.timeIntervalSince1970 * 1000 }
    formatter.formatOptions = [.withInternetDateTime]
    return formatter.date(from: text).map { $0.timeIntervalSince1970 * 1000 }
  }

  static func duration(_ milliseconds: Double) -> String {
    let total = max(0, Int((milliseconds / 60_000).rounded(.up)))
    let hours = total / 60
    let minutes = total % 60
    if hours > 0 && minutes > 0 { return "\(hours)h \(minutes)m" }
    if hours > 0 { return "\(hours)h" }
    return "\(minutes)m"
  }

  private static func squash(_ label: String) -> String {
    label.trimmingCharacters(in: .whitespaces).lowercased().replacingOccurrences(
      of: "\\s+", with: "", options: .regularExpression)
  }

  static func isFiveHour(_ window: ProviderUsageWindow) -> Bool {
    let label = squash(window.label)
    return label == "5h" || label == "5hr" || label.contains("five")
  }

  static func isWeekly(_ window: ProviderUsageWindow) -> Bool {
    let label = squash(window.label)
    guard window.model == nil else { return false }
    return label == "week" || label == "weekly" || label == "7d" || label.contains("seven")
  }

  private static func rings(
    contextPercent: Double?, fiveHour: Quota?, weekly: Quota?, windows: [ProviderUsageWindow], model: ModelOption?
  ) -> [Ring] {
    let fiveHourWindow = windows.first(where: isFiveHour)
    var weeklyWindow = windows.first(where: isWeekly)
    if let model, let specific = windows.first(where: { window in
      guard let name = window.model?.lowercased(), !name.isEmpty,
        window.label.lowercased().hasSuffix(" week") else { return false }
      return model.id.lowercased().contains(name) || model.name?.lowercased().contains(name) == true
    }), specific.usedPercent >= (weeklyWindow?.usedPercent ?? 0) {
      weeklyWindow = specific
    }
    var rings = [Ring(id: "context", label: "Context window", percent: contextPercent.map(clamp))]
    if let value = fiveHourWindow?.usedPercent ?? fiveHour?.percent {
      rings.append(
        Ring(
          id: "five-hour", label: fiveHourWindow.map { "\($0.label) usage" } ?? fiveHour?.label ?? "5h usage",
          percent: clamp(value), pacePercent: fiveHourWindow?.elapsedPercent))
    }
    if let value = weeklyWindow?.usedPercent ?? weekly?.percent {
      let label =
        weeklyWindow?.label == "Week"
        ? "Weekly usage" : weeklyWindow.map { "\($0.label) usage" } ?? weekly?.label ?? "Weekly usage"
      rings.append(Ring(id: "weekly", label: weeklyWindow?.model.map { "\($0) weekly usage" } ?? label,
          percent: clamp(value), pacePercent: weeklyWindow?.elapsedPercent))
    }
    return Array(rings.prefix(3))
  }

  private static func clamp(_ value: Double) -> Double { min(100, max(0, value)) }

  /// 45.2k, 200k, 1M (the web's `formatContextUsageCompactNumber`).
  static func compact(_ value: Double) -> String {
    func trim(_ text: String) -> String { text.hasSuffix(".0") ? String(text.dropLast(2)) : text }
    if value >= 1_000_000 {
      return trim(String(format: value >= 10_000_000 ? "%.0f" : "%.1f", value / 1_000_000)) + "M"
    }
    if value >= 1_000 {
      return trim(String(format: value >= 100_000 ? "%.0f" : "%.1f", value / 1_000)) + "k"
    }
    return Int(value).formatted()
  }
}

/// Token counts as the agent settings write them (the web's
/// `parseTokenCount` and `formatTokenCount`).
nonisolated enum TokenCount {
  /// "200k" or "1.5M" as tokens; empty is 0; nil when it is not a count.
  static func parse(_ text: String) -> Int? {
    let value = text.trimmingCharacters(in: .whitespacesAndNewlines)
    if value.isEmpty { return 0 }
    guard let match = value.wholeMatch(of: #/(\d+(?:\.\d+)?)\s*([kKmM]?)/#), let number = Double(match.1) else {
      return nil
    }
    let unit = match.2.lowercased()
    let factor: Double = unit == "m" ? 1_000_000 : unit == "k" ? 1_000 : 1
    return Int((number * factor).rounded())
  }

  static func format(_ value: Int) -> String {
    if value <= 0 { return "" }
    if value % 1_000_000 == 0 { return "\(value / 1_000_000)M" }
    if value % 1_000 == 0 { return "\(value / 1_000)k" }
    return String(value)
  }
}
