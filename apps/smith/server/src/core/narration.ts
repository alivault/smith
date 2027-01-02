const SIGNATURE_PREFIX_CHARS = 256

const MAX_VARINT_BYTES = 10

type Range = { start: number; end: number }

function readVarint(
  bytes: Uint8Array,
  offset: number,
  end: number
): { value: number; next: number } | undefined {
  let value = 0
  let scale = 1
  for (let index = 0; index < MAX_VARINT_BYTES; index += 1) {
    const at = offset + index
    if (at >= end) return undefined
    const byte = bytes[at]!
    value += (byte & 0x7f) * scale
    scale *= 128
    if ((byte & 0x80) === 0) return { value, next: at + 1 }
  }
  return undefined
}

function findField(
  bytes: Uint8Array,
  range: Range,
  field: number
): Range | undefined {
  let offset = range.start
  while (offset < range.end) {
    const tag = readVarint(bytes, offset, range.end)
    if (!tag) return undefined
    offset = tag.next
    const number = Math.floor(tag.value / 8)
    const wireType = tag.value % 8
    if (wireType === 0) {
      const skipped = readVarint(bytes, offset, range.end)
      if (!skipped) return undefined
      offset = skipped.next
    } else if (wireType === 1) {
      offset += 8
    } else if (wireType === 5) {
      offset += 4
    } else if (wireType === 2) {
      const length = readVarint(bytes, offset, range.end)
      if (!length) return undefined
      const start = length.next
      const end = Math.min(range.end, start + length.value)
      if (number === field) return { start, end }
      offset = end
    } else {
      return undefined
    }
  }
  return undefined
}

function base64Prefix(signature: string): Uint8Array | undefined {
  const prefix = signature.slice(0, SIGNATURE_PREFIX_CHARS)
  const usable = prefix.slice(0, prefix.length - (prefix.length % 4))
  if (!usable || !/^[A-Za-z0-9+/=_-]+$/.test(usable)) return undefined
  return Buffer.from(usable, "base64")
}

export function thinkingKind(
  signature: unknown
): "thinking" | "narration" | undefined {
  if (typeof signature !== "string" || !signature) return undefined
  try {
    const bytes = base64Prefix(signature)
    if (!bytes) return undefined
    const envelope = findField(bytes, { start: 0, end: bytes.length }, 2)
    const header = envelope && findField(bytes, envelope, 1)
    const kind = header && findField(bytes, header, 8)
    if (!kind) return undefined
    const value = Buffer.from(bytes.subarray(kind.start, kind.end)).toString(
      "latin1"
    )
    return value === "narration" || value === "thinking" ? value : undefined
  } catch {
    return undefined
  }
}

type PartLike = {
  type?: string
  text?: string
  thinking?: string
  thinkingSignature?: string
  redacted?: boolean
}

export function isNarrationPart(part: unknown): boolean {
  const value = part as PartLike | null | undefined
  return (
    value?.type === "thinking" &&
    !value.redacted &&
    thinkingKind(value.thinkingSignature) === "narration"
  )
}

export function visiblePartText(part: unknown): string | undefined {
  const value = part as PartLike | null | undefined
  if (value?.type === "text")
    return typeof value.text === "string" ? value.text : undefined
  if (isNarrationPart(value))
    return typeof value?.thinking === "string" ? value.thinking : undefined
  return undefined
}
