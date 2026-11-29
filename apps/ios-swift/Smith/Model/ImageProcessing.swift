import Foundation
import ImageIO
import UniformTypeIdentifiers

/// Turns pasted, picked, or dropped image data into a prompt image.
///
/// The model reads PNG, JPEG, GIF, and WebP inline, like the web composer
/// (`INLINE_IMAGE_TYPES` in `apps/smith/src/features/smith/app-shell-utils.ts`).
/// Other types (HEIC from Photos, TIFF, BMP) become JPEG, or PNG when the
/// image has transparency. Images larger than `maxDimension` on their long
/// side, or larger than `maxBytes`, are scaled down. The web sends images as
/// they are, but phone photos are often 4000 px and 3 MB or more, and model
/// providers scale such images down anyway (Anthropic: about 1568 px; it
/// refuses images over 5 MB).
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
  /// 3.75 MB of bytes is 5 MB of base64.
  static let maxBytes = 3_750_000
  /// At most this many images in one message, as on the web.
  static let maxImages = 8

  /// The image type from the first bytes of the data.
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

  /// The pixel size of an image, without decoding it.
  static func pixelSize(of data: Data) -> (width: Int, height: Int)? {
    guard let source = CGImageSourceCreateWithData(data as CFData, nil),
      let properties = CGImageSourceCopyPropertiesAtIndex(source, 0, nil) as? [CFString: Any],
      let width = properties[kCGImagePropertyPixelWidth] as? Int,
      let height = properties[kCGImagePropertyPixelHeight] as? Int
    else { return nil }
    // Photos store portrait pictures as landscape pixels with an orientation.
    let orientation = properties[kCGImagePropertyOrientation] as? Int ?? 1
    return orientation >= 5 ? (height, width) : (width, height)
  }

  /// A prompt image for the data, or nil when it is not an image.
  static func promptImage(from data: Data) -> PromptImage? {
    let kind = kind(of: data)
    guard let size = pixelSize(of: data) else { return nil }
    let longest = max(size.width, size.height)
    if let mimeType = kind.mimeType, longest <= maxDimension, data.count <= maxBytes {
      return PromptImage(mimeType: mimeType, data: data)
    }
    return reencode(data, keepAlpha: kind != .jpeg)
  }

  /// Decode, scale down to `maxDimension`, and encode as JPEG (or PNG when
  /// the image has transparency). Applies the EXIF orientation.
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
      // Too big: a PNG becomes a JPEG (without transparency), a JPEG gets a
      // lower quality.
      if alpha { alpha = false } else { quality -= 0.2 }
    }
  }
}
