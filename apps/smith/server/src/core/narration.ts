/**
 * Narration: the text a model writes between tool calls, when the Anthropic
 * API returns it as a `thinking` block. Claude Opus 5.5 (and sometimes
 * Sonnet 5.5) does this. The block's signature tells it apart from real
 * reasoning.
 *
 * The signature is a base64 protobuf envelope. Its plaintext header holds the
 * block kind: field 2 → field 1 → string field 8 reads `narration` or
 * `thinking`. Clients show narration as assistant text. The model context
 * keeps the thinking block with its signature, because the API wants it back
 * unchanged.
 */

/** Base64 characters to decode: the header is in the first bytes. */
const SIGNATURE_PREFIX_CHARS = 256

/** The most bytes of a varint (64 bits). */
const MAX_VARINT_BYTES = 10

type Range = { start: number; end: number }

/** A varint at `offset`, or undefined when it is cut off or too long. */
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

/**
 * The content of the first length-delimited field `field` in `range`. A
 * length past the end is cut at the end, because only a prefix of the
 * signature is decoded. Undefined on an unknown wire type or a cut-off tag.
 */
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

/**
 * The kind of a thinking block from its signature: `narration` for text
 * between tool calls, `thinking` for reasoning, undefined when the signature
 * has no such header. It never throws.
 */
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

/** Whether a content part is a thinking block that holds narration. */
export function isNarrationPart(part: unknown): boolean {
  const value = part as PartLike | null | undefined
  return (
    value?.type === "thinking" &&
    !value.redacted &&
    thinkingKind(value.thinkingSignature) === "narration"
  )
}

/**
 * The text of a content part as the user reads it: a text part, or a
 * narration thinking part. Undefined for other parts.
 */
export function visiblePartText(part: unknown): string | undefined {
  const value = part as PartLike | null | undefined
  if (value?.type === "text")
    return typeof value.text === "string" ? value.text : undefined
  if (isNarrationPart(value))
    return typeof value?.thinking === "string" ? value.thinking : undefined
  return undefined
}
