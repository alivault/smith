import CoreGraphics
import Foundation
import ImageIO
import Testing
import UniformTypeIdentifiers

@testable import Smith

/// An image of the given size, encoded as `type`.
private func makeImage(width: Int, height: Int, type: UTType, alpha: Bool = false, noise: Bool = false) -> Data? {
  let space = CGColorSpace(name: CGColorSpace.sRGB)!
  let info = alpha ? CGImageAlphaInfo.premultipliedLast.rawValue : CGImageAlphaInfo.noneSkipLast.rawValue
  guard let context = CGContext(
    data: nil, width: width, height: height, bitsPerComponent: 8, bytesPerRow: 0, space: space, bitmapInfo: info)
  else { return nil }
  context.setFillColor(CGColor(srgbRed: 0.2, green: 0.5, blue: 0.9, alpha: alpha ? 0.5 : 1))
  context.fill(CGRect(x: 0, y: 0, width: width, height: height))
  if noise, let pixels = context.data {
    // Random pixels do not compress, so the file gets big.
    let count = context.bytesPerRow * height
    let buffer = pixels.bindMemory(to: UInt8.self, capacity: count)
    var generator = SystemRandomNumberGenerator()
    var index = 0
    while index < count {
      let value = generator.next()
      withUnsafeBytes(of: value) { bytes in
        for (offset, byte) in bytes.enumerated() where index + offset < count { buffer[index + offset] = byte }
      }
      index += 8
    }
  }
  guard let image = context.makeImage() else { return nil }
  let output = NSMutableData()
  guard let destination = CGImageDestinationCreateWithData(output, type.identifier as CFString, 1, nil) else {
    return nil
  }
  CGImageDestinationAddImage(destination, image, nil)
  guard CGImageDestinationFinalize(destination) else { return nil }
  return output as Data
}

@Suite("Image paste processing")
struct ImageProcessingTests {
  @Test func detectsTypesFromTheirBytes() throws {
    #expect(ImageProcessing.kind(of: try #require(makeImage(width: 4, height: 4, type: .png))) == .png)
    #expect(ImageProcessing.kind(of: try #require(makeImage(width: 4, height: 4, type: .jpeg))) == .jpeg)
    #expect(ImageProcessing.kind(of: try #require(makeImage(width: 4, height: 4, type: .gif))) == .gif)
    #expect(ImageProcessing.kind(of: Data("RIFF\u{0}\u{0}\u{0}\u{0}WEBPVP8 ".utf8)) == .webp)
    var heic = Data([0, 0, 0, 0x18])
    heic.append(contentsOf: Array("ftypheic".utf8))
    #expect(ImageProcessing.kind(of: heic) == .heic)
    #expect(ImageProcessing.kind(of: Data("hello".utf8)) == .other)
    #expect(ImageProcessing.kind(of: Data()) == .other)
  }

  @Test func keepsASmallSupportedImageAsItIs() throws {
    for (type, mime) in [(UTType.png, "image/png"), (.jpeg, "image/jpeg"), (.gif, "image/gif")] {
      let data = try #require(makeImage(width: 300, height: 200, type: type))
      let image = try #require(ImageProcessing.promptImage(from: data))
      #expect(image.mimeType == mime)
      #expect(image.data == data)
    }
  }

  @Test func scalesDownALargeImage() throws {
    let data = try #require(makeImage(width: 4000, height: 1000, type: .jpeg))
    let image = try #require(ImageProcessing.promptImage(from: data))
    #expect(image.mimeType == "image/jpeg")
    let size = try #require(ImageProcessing.pixelSize(of: image.data))
    #expect(size.width == ImageProcessing.maxDimension)
    #expect(size.height == 512)
  }

  @Test func keepsTransparencyAsPNG() throws {
    let data = try #require(makeImage(width: 3000, height: 3000, type: .png, alpha: true))
    let image = try #require(ImageProcessing.promptImage(from: data))
    #expect(image.mimeType == "image/png")
    #expect(ImageProcessing.kind(of: image.data) == .png)
    #expect(ImageProcessing.pixelSize(of: image.data)?.width == ImageProcessing.maxDimension)
  }

  @Test func convertsAnUnsupportedTypeToJPEG() throws {
    // TIFF stands in for HEIC: the simulator may not encode HEIC.
    let tiff = try #require(makeImage(width: 640, height: 480, type: .tiff))
    let image = try #require(ImageProcessing.promptImage(from: tiff))
    #expect(image.mimeType == "image/jpeg")
    #expect(ImageProcessing.kind(of: image.data) == .jpeg)
    #expect(ImageProcessing.pixelSize(of: image.data)?.width == 640)

    if let heic = makeImage(width: 640, height: 480, type: .heic) {
      #expect(ImageProcessing.kind(of: heic) == .heic)
      let converted = try #require(ImageProcessing.promptImage(from: heic))
      #expect(converted.mimeType == "image/jpeg")
    }
  }

  @Test func shrinksABigFileUnderTheByteLimit() throws {
    let data = try #require(makeImage(width: 2000, height: 2000, type: .png, noise: true))
    try #require(data.count > ImageProcessing.maxBytes, "the test image must be big")
    let image = try #require(ImageProcessing.promptImage(from: data))
    #expect(image.data.count <= ImageProcessing.maxBytes)
    #expect(image.mimeType == "image/jpeg")
  }

  @Test func refusesDataThatIsNotAnImage() {
    #expect(ImageProcessing.promptImage(from: Data("not an image".utf8)) == nil)
  }
}
