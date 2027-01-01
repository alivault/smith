const END_SIGNATURE = 0x06054b50
const ENTRY_SIGNATURE = 0x02014b50
const END_LENGTH = 22
const MAX_COMMENT_LENGTH = 0xffff
const ENTRY_LENGTH = 46
const LOCAL_LENGTH = 30
const DEFLATED = 8
const PIECE_LENGTH = 256 * 1024

export type ZipEntry = {
  name: string
  stream: () => ReadableStream<Uint8Array<ArrayBuffer>>
}

export function zipEntries(data: ArrayBuffer): Array<ZipEntry> {
  const view = new DataView(data)
  const end = endOfDirectory(view)
  const count = view.getUint16(end + 10, true)
  let at = view.getUint32(end + 16, true)
  const entries: Array<ZipEntry> = []
  for (let index = 0; index < count; index += 1) {
    if (view.getUint32(at, true) !== ENTRY_SIGNATURE)
      throw new Error("The archive is damaged")
    const method = view.getUint16(at + 10, true)
    const size = view.getUint32(at + 20, true)
    const nameLength = view.getUint16(at + 28, true)
    const local = view.getUint32(at + 42, true)
    const name = new TextDecoder().decode(
      new Uint8Array(data, at + ENTRY_LENGTH, nameLength)
    )
    entries.push({
      name,
      stream: () => entryStream(data, view, local, size, method),
    })
    at +=
      ENTRY_LENGTH +
      nameLength +
      view.getUint16(at + 30, true) +
      view.getUint16(at + 32, true)
  }
  return entries
}

function endOfDirectory(view: DataView) {
  const last = view.byteLength - END_LENGTH
  const first = Math.max(0, last - MAX_COMMENT_LENGTH)
  for (let at = last; at >= first; at -= 1)
    if (view.getUint32(at, true) === END_SIGNATURE) return at
  throw new Error("This is not an archive")
}

function entryStream(
  data: ArrayBuffer,
  view: DataView,
  local: number,
  size: number,
  method: number
): ReadableStream<Uint8Array<ArrayBuffer>> {
  const start =
    local +
    LOCAL_LENGTH +
    view.getUint16(local + 26, true) +
    view.getUint16(local + 28, true)
  const stream = byteStream(new Uint8Array(data, start, size))
  return method === DEFLATED
    ? stream.pipeThrough(new DecompressionStream("deflate-raw"))
    : stream
}

function byteStream(bytes: Uint8Array<ArrayBuffer>) {
  let at = 0
  return new ReadableStream<Uint8Array<ArrayBuffer>>({
    pull(controller) {
      if (at >= bytes.length) {
        controller.close()
        return
      }
      controller.enqueue(bytes.slice(at, at + PIECE_LENGTH))
      at += PIECE_LENGTH
    },
  })
}
