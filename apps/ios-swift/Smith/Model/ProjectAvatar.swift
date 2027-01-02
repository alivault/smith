import CoreGraphics
import Foundation

nonisolated struct ProjectAvatar: Equatable, Sendable {
  enum Shape: Equatable, Sendable {
    case square, curveTopLeft, curveTopRight, curveBottomRight, curveBottomLeft, circle
  }

  enum Part: Equatable, Sendable {
    case tile(Shape, x: Int, y: Int)
    case bar(x: Int, y: Int, width: Int, height: Int)
  }

  struct Layer: Equatable, Sendable {
    var color: UInt32
    var parts: [Part]
  }

  static let side = 64
  static let cell = 16

  let field: UInt32
  let layers: [Layer]

  private static let palettes: [[UInt32]] = [
    [0x5dd3ee, 0xe63471, 0x30194e],
    [0x5dd3ee, 0xee7d2b, 0x2e223c],
    [0x85c6f4, 0xe63471, 0x3c1044],
    [0x85c6f4, 0x355be6, 0x111b4d],
    [0xcaec4a, 0x355be6, 0x111b4d],
    [0xc6eb1f, 0xe63471, 0x3c1044],
    [0x6eecbb, 0x7850e7, 0x2b1455],
    [0x4ed987, 0xc81972, 0x23272a],
    [0xee73ae, 0x31b3dc, 0x202354],
    [0xf18ebf, 0x7850e7, 0x2b1455],
    [0xf19c40, 0x355be6, 0x131d59],
    [0xee786e, 0x139d8a, 0x053c3b],
    [0xf7d046, 0x7850e7, 0x28124e],
    [0xf9e05f, 0x355be6, 0x111b4d],
    [0xb49df2, 0xee7d2b, 0x3d1b39],
    [0x4ed987, 0x355be6, 0x111b4d],
  ]

  init(seed: String) {
    var stream = SeedStream(seed: "tiles:" + seed)
    let palette = Self.palettes[stream.below(Self.palettes.count)]
    let accent = Self.palettes[stream.below(Self.palettes.count)][1]
    let (field, shape, ink) = (palette[0], palette[1], palette[2])
    let fills = [shape, ink, 0xffffff, accent]
    var parts = fills.map { _ in [Part]() }
    for row in 0..<4 {
      for column in 0..<2 {
        let isBehindEyes = row == 1 && column == 1
        let kind = isBehindEyes ? 0 : stream.below(7)
        let fill = isBehindEyes ? 0 : [0, 0, 1, 2, 3][stream.below(5)]
        parts[fill] += [
          Self.tile(kind, column: column, row: row, mirrored: false),
          Self.tile(kind, column: 3 - column, row: row, mirrored: true),
        ].compactMap { $0 }
      }
    }
    var layers = zip(fills, parts).filter { !$0.1.isEmpty }.map { Layer(color: $0, parts: $1) }
    switch stream.below(3) {
    case 0:
      layers.append(Layer(color: ink, parts: [
        .bar(x: 19, y: 20, width: 10, height: 8), .bar(x: 35, y: 20, width: 10, height: 8),
      ]))
      layers.append(Layer(color: field, parts: [
        .bar(x: 22, y: 22, width: 4, height: 4), .bar(x: 38, y: 22, width: 4, height: 4),
      ]))
    case 1:
      layers.append(Layer(color: ink, parts: [.bar(x: 18, y: 21, width: 28, height: 6)]))
      layers.append(Layer(color: field, parts: [.bar(x: 20 + stream.below(4) * 5, y: 23, width: 8, height: 2)]))
    default:
      layers.append(Layer(color: ink, parts: [
        .bar(x: 18, y: 22, width: 10, height: 4), .bar(x: 36, y: 22, width: 10, height: 4),
      ]))
    }
    self.field = field
    self.layers = layers
  }

  private static func tile(_ kind: Int, column: Int, row: Int, mirrored: Bool) -> Part? {
    let shapes: [Shape?] =
      mirrored
      ? [.square, .curveTopRight, .curveTopLeft, .curveBottomLeft, .curveBottomRight, .circle, nil]
      : [.square, .curveTopLeft, .curveTopRight, .curveBottomRight, .curveBottomLeft, .circle, nil]
    return shapes[kind].map { .tile($0, x: column * cell, y: row * cell) }
  }

  static func seed(machine: String, project: String) -> String {
    let end = project.lastIndex { $0 != "/" && $0 != "\\" }.map(project.index(after:)) ?? project.startIndex
    return "\(machine):\(project[..<end])"
  }

  static func seed(machine: String, agent id: String, family: String?) -> String? {
    let id = family ?? id
    return id.isEmpty || id.contains(":") ? nil : "\(machine):\(id)"
  }

  func draw(in context: CGContext) {
    context.setFillColor(Self.color(field))
    context.fill(CGRect(x: 0, y: 0, width: Self.side, height: Self.side))
    for layer in layers {
      context.setFillColor(Self.color(layer.color))
      for part in layer.parts { context.addPath(Self.path(part)) }
      context.fillPath()
    }
  }

  private static func color(_ hex: UInt32) -> CGColor {
    let part = { (shift: UInt32) in CGFloat((hex >> shift) & 0xff) / 255 }
    return CGColor(srgbRed: part(16), green: part(8), blue: part(0), alpha: 1)
  }

  private static func path(_ part: Part) -> CGPath {
    switch part {
    case .bar(let x, let y, let width, let height):
      return CGPath(rect: CGRect(x: x, y: y, width: width, height: height), transform: nil)
    case .tile(.square, let x, let y):
      return CGPath(rect: CGRect(x: x, y: y, width: cell, height: cell), transform: nil)
    case .tile(.circle, let x, let y):
      return CGPath(ellipseIn: CGRect(x: x, y: y, width: cell, height: cell), transform: nil)
    case .tile(.curveTopLeft, let x, let y): return quarter(x + cell, y + cell, from: .pi)
    case .tile(.curveTopRight, let x, let y): return quarter(x, y + cell, from: 1.5 * .pi)
    case .tile(.curveBottomRight, let x, let y): return quarter(x, y, from: 0)
    case .tile(.curveBottomLeft, let x, let y): return quarter(x + cell, y, from: 0.5 * .pi)
    }
  }

  private static func quarter(_ x: Int, _ y: Int, from start: CGFloat) -> CGPath {
    let path = CGMutablePath()
    let center = CGPoint(x: x, y: y)
    path.move(to: center)
    path.addArc(center: center, radius: CGFloat(cell), startAngle: start, endAngle: start + .pi / 2, clockwise: false)
    path.closeSubpath()
    return path
  }
}

private nonisolated struct SeedStream {
  private var a, b, c, d: UInt32

  init(seed: String) {
    var h1: UInt32 = 1_779_033_703
    var h2: UInt32 = 3_144_134_277
    var h3: UInt32 = 1_013_904_242
    var h4: UInt32 = 2_773_480_762
    for unit in seed.utf16 {
      let k = UInt32(unit)
      h1 = h2 ^ ((h1 ^ k) &* 597_399_067)
      h2 = h3 ^ ((h2 ^ k) &* 2_869_860_233)
      h3 = h4 ^ ((h3 ^ k) &* 951_274_213)
      h4 = h1 ^ ((h4 ^ k) &* 2_716_044_179)
    }
    a = (h3 ^ (h1 >> 18)) &* 597_399_067
    b = (h4 ^ (h2 >> 22)) &* 2_869_860_233
    c = (h1 ^ (h3 >> 17)) &* 951_274_213
    d = (h2 ^ (h4 >> 19)) &* 2_716_044_179
    for _ in 0..<12 { _ = next() }
  }

  mutating func next() -> Double {
    let t = a &+ b &+ d
    d = d &+ 1
    a = b ^ (b >> 9)
    b = c &+ (c << 3)
    c = (c << 21) | (c >> 11)
    c = c &+ t
    return Double(t) / 4_294_967_296
  }

  mutating func below(_ count: Int) -> Int { Int(next() * Double(count)) }
}
