import Foundation

nonisolated enum ProjectInitials {
  static let hues = [22, 55, 115, 155, 195, 290, 330]

  static func letters(_ name: String) -> String {
    let words = name.unicodeScalars.split { !isLetterOrNumber($0) }.map(Array.init)
    guard let first = words.first else { return "?" }
    if words.count > 1 { return (String(first[0]) + String(words[1][0])).uppercased() }
    return String(first[0]).uppercased() + (first.count > 1 ? String(first[1]).lowercased() : "")
  }

  private static func isLetterOrNumber(_ scalar: Unicode.Scalar) -> Bool {
    switch scalar.properties.generalCategory {
    case .uppercaseLetter, .lowercaseLetter, .titlecaseLetter, .modifierLetter, .otherLetter, .decimalNumber,
      .letterNumber, .otherNumber:
      true
    default: false
    }
  }

  static func hue(machine: String, project: String) -> Int {
    var hash: UInt32 = 0x811c_9dc5
    for unit in "\(machine):\(project)".utf16 { hash = (hash ^ UInt32(unit)) &* 0x0100_0193 }
    hash = (hash ^ (hash >> 16)) &* 0x85eb_ca6b
    hash = (hash ^ (hash >> 13)) &* 0xc2b2_ae35
    hash ^= hash >> 16
    return hues[Int(hash % UInt32(hues.count))]
  }
}

nonisolated struct OKLCH {
  var lightness: Double
  var chroma: Double
  var hue: Double

  var rgb: (red: Double, green: Double, blue: Double) {
    let angle = hue * .pi / 180
    let a = chroma * cos(angle)
    let b = chroma * sin(angle)
    let l = pow(lightness + 0.3963377774 * a + 0.2158037573 * b, 3)
    let m = pow(lightness - 0.1055613458 * a - 0.0638541728 * b, 3)
    let s = pow(lightness - 0.0894841775 * a - 1.2914855480 * b, 3)
    return (
      Self.encoded(4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s),
      Self.encoded(-1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s),
      Self.encoded(-0.0041960863 * l - 0.7034186147 * m + 1.7076147010 * s)
    )
  }

  private static func encoded(_ value: Double) -> Double {
    let size = abs(value)
    let result = size <= 0.0031308 ? 12.92 * size : 1.055 * pow(size, 1 / 2.4) - 0.055
    return value < 0 ? -result : result
  }
}
