/** The width and height of an image, from the first bytes of its data. */

/** The start of a JPEG: its size comes after the metadata of the camera. */
const JPEG_HEAD_CHARS = 256 * 1024

export function imageSize(
  base64: string
): { width: number; height: number } | undefined {
  const head = Buffer.from(base64.slice(0, 64), "base64")
  if (head.length < 30) return undefined
  const size = (width: number, height: number) =>
    width > 0 && height > 0 ? { width, height } : undefined
  if (head.readUInt32BE(0) === 0x89504e47)
    return size(head.readUInt32BE(16), head.readUInt32BE(20))
  if (head.toString("latin1", 0, 4) === "GIF8")
    return size(head.readUInt16LE(6), head.readUInt16LE(8))
  if (
    head.toString("latin1", 0, 4) === "RIFF" &&
    head.toString("latin1", 8, 12) === "WEBP"
  ) {
    const format = head.toString("latin1", 12, 16)
    if (format === "VP8X")
      return size(head.readUIntLE(24, 3) + 1, head.readUIntLE(27, 3) + 1)
    if (format === "VP8 ")
      return size(
        head.readUInt16LE(26) & 0x3fff,
        head.readUInt16LE(28) & 0x3fff
      )
    if (format === "VP8L") {
      const bits = head.readUInt32LE(21)
      return size((bits & 0x3fff) + 1, ((bits >>> 14) & 0x3fff) + 1)
    }
    return undefined
  }
  if (head.readUInt16BE(0) !== 0xffd8) return undefined
  const jpeg = Buffer.from(base64.slice(0, JPEG_HEAD_CHARS), "base64")
  let at = 2
  while (at + 9 < jpeg.length) {
    if (jpeg[at] !== 0xff) return undefined
    const marker = jpeg[at + 1]!
    // Fill bytes before a marker.
    if (marker === 0xff) {
      at += 1
      continue
    }
    // SOF0 to SOF15, but not DHT, JPG and DAC, which are between them.
    if (
      marker >= 0xc0 &&
      marker <= 0xcf &&
      marker !== 0xc4 &&
      marker !== 0xc8 &&
      marker !== 0xcc
    )
      return size(jpeg.readUInt16BE(at + 7), jpeg.readUInt16BE(at + 5))
    at += 2 + jpeg.readUInt16BE(at + 2)
  }
  return undefined
}
