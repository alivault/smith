import type { EntryRecord } from "@earendil-works/pi-roam/v1/worker"

// Text a model writes between tool calls can come as a `thinking` part (Claude
// Opus 5.5 and later). Its signature tells it from reasoning: base64 of a
// protobuf, whose header has the kind at 2 > 1 > 8. As in Smith
// (apps/smith/server/src/core/narration.ts).

/** The bytes of the first field `field`, cut where the prefix ends. */
function fieldOf(bytes: Uint8Array | undefined, field: number) {
  if (!bytes) return
  let at = 0
  function varint() {
    let value = 0
    for (let i = 0; i < 10 && at < bytes!.length; i++) {
      const byte = bytes![at++]!
      value += (byte & 0x7f) * 128 ** i
      if (byte < 128) return value
    }
  }
  while (at < bytes.length) {
    const tag = varint()
    if (tag === undefined) return
    const type = tag % 8
    if (type === 0) {
      if (varint() === undefined) return
    } else if (type === 1) at += 8
    else if (type === 5) at += 4
    else if (type === 2) {
      const length = varint()
      if (length === undefined) return
      if (Math.floor(tag / 8) === field) return bytes.subarray(at, at + length)
      at += length
    } else return
  }
}

export function isNarration(signature: unknown) {
  if (typeof signature !== "string") return false
  // The header is in the first bytes.
  const start = signature.slice(0, 256)
  if (!/^[A-Za-z0-9+/=_-]+$/.test(start)) return false
  const header = fieldOf(fieldOf(Buffer.from(start, "base64"), 2), 1)
  const kind = fieldOf(header, 8)
  return !!kind && Buffer.from(kind).toString("latin1") === "narration"
}

type Part = {
  readonly type: string
  readonly thinking?: string
  readonly thinkingSignature?: string
  readonly redacted?: boolean
}
const narrates = (part: Part) =>
  part.type === "thinking" &&
  !part.redacted &&
  isNarration(part.thinkingSignature)

/**
 * A message as the page gets it, with narration as the text it is. The model
 * still gets its own part back. The same object when there is none.
 */
export function narrated(model: EntryRecord["model"]): EntryRecord["model"] {
  const has = (content: unknown): content is readonly Part[] =>
    Array.isArray(content) && (content as Part[]).some(narrates)
  if (!model?.some((message) => has(message.content))) return model
  return model.map((message) =>
    has(message.content)
      ? {
          ...message,
          content: message.content.map((part) =>
            narrates(part) ? { type: "text", text: part.thinking ?? "" } : part
          ),
        }
      : message
  ) as EntryRecord["model"]
}
