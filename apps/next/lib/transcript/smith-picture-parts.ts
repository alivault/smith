type Chip = {
  readonly kind: string
  readonly id: string
  readonly label: string
  readonly type?: string
  readonly subject?: unknown
}
type Part = string | Chip

// What browsers draw, by name: a file has its name from the start to the end.
const drawn = /\.(png|jpe?g|gif|webp|avif|bmp|svg)$/i
// A file that was attached is in Pi's uploads folder, in its place's own. One
// that was mentioned with @ is part of what is said, and stays in the text.
const uploaded = /[\\/]pi[\\/]uploads[\\/][^\\/]+[\\/][^\\/]+$/i

/** Whether a chip is an attached picture, on its way or already there. */
export function isPicture(chip: Omit<Chip, "id">) {
  if (!drawn.test(chip.label)) return false
  if (chip.kind === "upload") return true
  if (chip.kind !== "mention" || chip.type !== "pi.files.file") return false
  const path = (chip.subject as { path?: unknown } | null)?.path
  return typeof path === "string" && uploaded.test(path)
}

type Split = {
  readonly pictures: readonly Chip[]
  readonly text: readonly Part[]
}
const known = new WeakMap<readonly Part[], Split>()

/**
 * A draft's pictures and its text. They are at its start, except in a message
 * that comes back into it: there each has a space of its own before it.
 */
export function split(value: readonly Part[]): Split {
  const before = known.get(value)
  if (before) return before
  const pictures: Chip[] = []
  const text: Part[] = []
  for (const part of value) {
    if (typeof part === "string") {
      const last = text.at(-1)
      if (typeof last === "string") text[text.length - 1] = last + part
      else text.push(part)
    } else if (isPicture(part)) {
      pictures.push(part)
      const last = text.at(-1)
      if (typeof last !== "string" || !last.endsWith(" ")) continue
      if (last === " ") text.pop()
      else text[text.length - 1] = last.slice(0, -1)
    } else text.push(part)
  }
  const now: Split = { pictures, text: pictures.length > 0 ? text : value }
  known.set(value, now)
  return now
}

/** The two as one draft, which `split` takes apart into the same again. */
export function joined(
  pictures: readonly Chip[],
  text: readonly Part[]
): readonly Part[] {
  if (pictures.length === 0) return text
  const value = [...pictures, ...text]
  known.set(value, { pictures, text })
  return value
}

type Mention = {
  readonly type: string
  readonly subject: unknown
  readonly label: string
  readonly at: number
  readonly end: number
  readonly outcome?: string | undefined
}
/**
 * A sent message's words without its attached pictures, and the pictures. One
 * the agent could not read keeps its place, where it says so.
 */
export function saidWithPictures<T extends Mention>(
  text: string,
  mentions: readonly T[]
) {
  const pictures: T[] = []
  const kept: T[] = []
  let said = ""
  let from = 0
  for (const mention of mentions) {
    const { type, subject, label, at, end, outcome } = mention
    const shown =
      at >= from &&
      text.slice(at, end) === `@${label}` &&
      (outcome === undefined || outcome === "expanded") &&
      isPicture({ kind: "mention", type, subject, label })
    if (shown) {
      pictures.push(mention)
      said += text.slice(from, at)
      from = end
      // The space that was between it and the words before it.
      if (said.endsWith(" ")) said = said.slice(0, -1)
      else if (said === "" && text[from] === " ") from++
    } else {
      const by = said.length - from
      kept.push({ ...mention, at: at + by, end: end + by })
    }
  }
  return pictures.length > 0
    ? { text: said + text.slice(from), mentions: kept, pictures }
    : { text, mentions, pictures }
}
