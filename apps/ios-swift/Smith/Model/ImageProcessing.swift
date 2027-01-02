import Foundation
import ImageIO
import UniformTypeIdentifiers

nonisolated enum ImageProcessing {
  enum Kind: String, Sendable, Equatable {
    case png, jpeg, gif, webp, heic, other

    var mimeType: String? {
      switch self {
      case .png: "image/png"
      case .jpeg: "image/jpeg"
      case .gif: "image/gif"
      case .webp: "image/webp"
      case .heic, .other: nil
      }
    }
  }

  static let maxDimension = 2048
  static let maxBytes = 3_750_000
  static let maxImages = 8

  static func kind(of data: Data) -> Kind {
    let bytes = [UInt8](data.prefix(16))
    func starts(_ prefix: [UInt8], at offset: Int = 0) -> Bool {
      bytes.count >= offset + prefix.count && Array(bytes[offset..<(offset + prefix.count)]) == prefix
    }
    if starts([0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A]) { return .png }
    if starts([0xFF, 0xD8, 0xFF]) { return .jpeg }
    if starts(Array("GIF87a".utf8)) || starts(Array("GIF89a".utf8)) { return .gif }
    if starts(Array("RIFF".utf8)) && starts(Array("WEBP".utf8), at: 8) { return .webp }
    if starts(Array("ftyp".utf8), at: 4) {
      let brand = String(decoding: bytes.dropFirst(8).prefix(4), as: UTF8.self)
      if ["heic", "heix", "hevc", "hevx", "heim", "heis", "mif1", "msf1", "avif"].contains(brand) {
        return .heic
      }
    }
    return .other
  }

  static func pixelSize(of data: Data) -> (width: Int, height: Int)? {
    guard let source = CGImageSourceCreateWithData(data as CFData, nil),
      let properties = CGImageSourceCopyPropertiesAtIndex(source, 0, nil) as? [CFString: Any],
      let width = properties[kCGImagePropertyPixelWidth] as? Int,
      let height = properties[kCGImagePropertyPixelHeight] as? Int
    else { return nil }
    let orientation = properties[kCGImagePropertyOrientation] as? Int ?? 1
    return orientation >= 5 ? (height, width) : (width, height)
  }

  static func promptImage(from data: Data) -> PromptImage? {
    let kind = kind(of: data)
    guard let size = pixelSize(of: data) else { return nil }
    let longest = max(size.width, size.height)
    if let mimeType = kind.mimeType, longest <= maxDimension, data.count <= maxBytes {
      return PromptImage(mimeType: mimeType, data: data)
    }
    return reencode(data, keepAlpha: kind != .jpeg)
  }

  static func reencode(_ data: Data, keepAlpha: Bool) -> PromptImage? {
    guard let source = CGImageSourceCreateWithData(data as CFData, nil) else { return nil }
    let options: [CFString: Any] = [
      kCGImageSourceCreateThumbnailFromImageAlways: true,
      kCGImageSourceCreateThumbnailWithTransform: true,
      kCGImageSourceThumbnailMaxPixelSize: maxDimension,
      kCGImageSourceShouldCacheImmediately: true,
    ]
    guard let image = CGImageSourceCreateThumbnailAtIndex(source, 0, options as CFDictionary) else { return nil }
    var alpha: Bool =
      switch image.alphaInfo {
      case .none, .noneSkipFirst, .noneSkipLast: false
      default: keepAlpha
      }
    var quality = 0.85
    while true {
      let type: UTType = alpha ? .png : .jpeg
      let output = NSMutableData()
      guard let destination = CGImageDestinationCreateWithData(output, type.identifier as CFString, 1, nil)
      else { return nil }
      CGImageDestinationAddImage(
        destination, image, [kCGImageDestinationLossyCompressionQuality: quality] as CFDictionary)
      guard CGImageDestinationFinalize(destination) else { return nil }
      if output.length <= maxBytes || quality < 0.4 {
        return PromptImage(mimeType: alpha ? "image/png" : "image/jpeg", data: output as Data)
      }
      if alpha { alpha = false } else { quality -= 0.2 }
    }
  }
}
