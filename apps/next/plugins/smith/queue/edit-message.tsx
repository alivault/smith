import type { SessionId } from "@earendil-works/pi-roam/v1"
import type { ConversationKey } from "@earendil-works/pi-roam/v1/harness"
import {
  componentOf,
  plugin,
  useAction,
  useHeld,
} from "@earendil-works/pi-roam/v1/web"
import { useEffect, useLayoutEffect, useRef, useState } from "react"
import { Button } from "../ui/button.tsx"
import { Queue } from "./contract.ts"
import type { Parts } from "./edit.ts"

type Mention = { readonly label: string; readonly index: number }
type Shown = {
  readonly session: SessionId
  readonly conversation: ConversationKey
  readonly item: number
  /** What it says, and what is written now: rows go and come in a scroll. */
  readonly said: string
  readonly written: string
  readonly write: (text: string) => void
  /** In its words, and its pictures, which stand below them. */
  readonly mentions: readonly Mention[]
  readonly pictures: readonly Mention[]
  readonly waits: () => boolean
  readonly close: () => void
  /** The agent has it, or it was taken back: keeps what was written. */
  readonly gone: (parts: Parts | undefined) => void
  readonly failed: (error: string) => void
}
// lib/queue-patch.mjs draws it in the bubble, in place of the words.
const Token = plugin("alivault.smith").component<Shown>("queue-edit")

/** The text with its mentions where their words still are, then its pictures. */
function partsOf(text: string, { mentions, pictures }: Shown): Parts {
  const parts: (string | number)[] = []
  let from = 0
  for (const { label, index } of mentions) {
    const at = text.indexOf(`@${label}`, from)
    if (at < 0) continue
    if (at > from) parts.push(text.slice(from, at))
    parts.push(index)
    from = at + label.length + 1
  }
  if (from < text.length) parts.push(text.slice(from))
  for (const { index } of pictures)
    parts.push(...(parts.length > 0 ? [" "] : []), index)
  return parts
}

function Edit(props: Shown) {
  const { session, conversation, item, said, written, pictures } = props
  const hold = useHeld(Queue, { session, conversation }, [])
  const held = hold.kind === "ready" ? hold.held : undefined
  const send = held?.can.send
  const holding = useAction(held)
  const saving = useAction(held)
  const [text, setText] = useState(written)
  const field = useRef<HTMLTextAreaElement>(null)
  const over = useRef(false)
  const now = useRef({ props, text, send, run: holding.run })
  useLayoutEffect(() => {
    now.current = { props, text, send, run: holding.run }
  })
  function gone() {
    if (over.current) return
    over.current = true
    const { props, text } = now.current
    props.gone(text === props.said ? undefined : partsOf(text, props))
  }
  useLayoutEffect(() => {
    const { length } = field.current!.value
    field.current!.focus({ preventScroll: true })
    field.current!.setSelectionRange(length, length)
    field.current!.scrollIntoView({ block: "nearest" })
    return () => {
      if (!now.current.props.waits()) gone()
    }
  }, [])
  const ready = !!send
  useEffect(() => {
    if (!ready) return
    async function renew() {
      const { send, run, props } = now.current
      if (!send || over.current) return
      const result = await run((ctx) => send.hold({ item: props.item }, ctx))
      if (over.current) return
      if (result.kind === "failed") props.failed(result.error)
      else if (result.kind === "done" && result.value === "changed") gone()
    }
    void renew()
    const timer = setInterval(() => void renew(), 30_000)
    return () => clearInterval(timer)
  }, [ready])
  const empty = !text.trim() && pictures.length === 0
  async function end(parts: Parts | null) {
    if (!send || over.current) return
    const result = await saving.run((ctx) =>
      send.edit({ item, parts: parts && [...parts] }, ctx)
    )
    if (result.kind === "failed") props.failed(result.error)
    if (result.kind !== "done" || over.current) return
    if (result.value === "changed" && parts) return gone()
    over.current = true
    props.close()
  }
  const save = () => {
    if (!empty) void end(text === said ? null : partsOf(text, props))
  }
  return (
    <div data-smith-queue-edit="">
      <textarea
        ref={field}
        aria-label="Edit message"
        rows={1}
        value={text}
        onChange={(event) => {
          setText(event.target.value)
          props.write(event.target.value)
        }}
        onKeyDown={(event) => {
          // The conversation's keys, as Esc to stop the agent, are not for here.
          event.stopPropagation()
          if (event.nativeEvent.isComposing) return
          const enter =
            event.key === "Enter" &&
            !event.shiftKey &&
            (event.metaKey ||
              event.ctrlKey ||
              !matchMedia("(pointer: coarse)").matches)
          if (!enter && event.key !== "Escape") return
          event.preventDefault()
          if (enter) save()
          else void end(null)
        }}
      />
      <div data-smith-ui="" className="mt-2 flex justify-end gap-1.5">
        <Button
          size="sm"
          variant="ghost"
          className="text-inherit hover:bg-white/15 hover:text-inherit dark:hover:bg-white/15 pointer-coarse:h-9"
          disabled={saving.pending}
          onClick={() => void end(null)}
        >
          Cancel
        </Button>
        <Button
          size="sm"
          className="bg-white text-black hover:bg-white/90 pointer-coarse:h-9"
          disabled={!ready || empty || saving.pending}
          onClick={save}
        >
          Save
        </Button>
      </div>
    </div>
  )
}
export const queueEdit = componentOf(Token, Edit)
