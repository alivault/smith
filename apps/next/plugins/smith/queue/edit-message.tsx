import type { SessionId } from "@earendil-works/pi-roam/v1"
import type { ConversationKey } from "@earendil-works/pi-roam/v1/harness"
import {
  componentOf,
  plugin,
  useAction,
  useHeld,
} from "@earendil-works/pi-roam/v1/web"
import {
  useEffect,
  useEffectEvent,
  useLayoutEffect,
  useRef,
  useState,
} from "react"
import { Pictures } from "../composer/pictures.tsx"
import { Button } from "../ui/button.tsx"
import { PaperclipIcon } from "../ui/icons.ts"
import { Queue } from "./contract.ts"
import type { Parts } from "./edit.ts"
import { isImage, type Shot, useShots, useUpload } from "./edit-pictures.ts"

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
  readonly pictures: readonly (Mention & { readonly subject: unknown })[]
  readonly waits: () => boolean
  readonly close: () => void
  /** The agent has it, or it was taken back: keeps what was written. */
  readonly gone: (parts: Parts | undefined) => void
  readonly failed: (error: string) => void
}
// lib/queue-patch.mjs draws it in the bubble, in place of the words.
const Token = plugin("alivault.smith").component<Shown>("queue-edit")

/** The text with its mentions where their words still are, then its pictures. */
function partsOf(
  text: string,
  mentions: readonly Mention[],
  shots: readonly Shot[]
): Parts {
  const parts: Parts[number][] = []
  let from = 0
  for (const { label, index } of mentions) {
    const at = text.indexOf(`@${label}`, from)
    if (at < 0) continue
    if (at > from) parts.push(text.slice(from, at))
    parts.push(index)
    from = at + label.length + 1
  }
  if (from < text.length) parts.push(text.slice(from))
  for (const { index, subject, name } of shots) {
    const part = index ?? (subject && { ...subject, label: name })
    // One that is not there yet goes with the edit.
    if (part === undefined) continue
    parts.push(...(parts.length > 0 ? [" "] : []), part)
  }
  return parts
}

function Edit(props: Shown) {
  const { session, conversation, item, said, written, mentions } = props
  const editing = `${session}:${conversation}:${item}`
  const [shots, setShots, forget] = useShots(editing, props.pictures)
  const upload = useUpload(session, conversation, setShots, props.failed)
  const picker = useRef<HTMLInputElement>(null)
  const hold = useHeld(Queue, { session, conversation }, [])
  const held = hold.kind === "ready" ? hold.held : undefined
  const send = held?.can.send
  const holding = useAction(held)
  const saving = useAction(held)
  const [text, setText] = useState(written)
  const field = useRef<HTMLTextAreaElement>(null)
  const over = useRef(false)
  const now = useRef({ props, text, shots, send, run: holding.run })
  useLayoutEffect(() => {
    now.current = { props, text, shots, send, run: holding.run }
  })
  /** Nothing is written anew, and no picture came or went. */
  function same(text: string, shots: readonly Shot[]) {
    return (
      text === said &&
      shots.length === props.pictures.length &&
      shots.every(({ index }) => index !== undefined)
    )
  }
  function gone() {
    if (over.current) return
    over.current = true
    const { props, text, shots } = now.current
    forget()
    props.gone(
      same(text, shots) ? undefined : partsOf(text, props.mentions, shots)
    )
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
  const empty = !text.trim() && shots.length === 0
  const uploading = shots.some(({ state }) => state === "uploading")
  const broken = shots.some(({ state }) => state === "failed")
  async function end(parts: Parts | null) {
    if (!send || over.current) return
    const result = await saving.run((ctx) =>
      send.edit({ item, parts: parts && [...parts] }, ctx)
    )
    if (result.kind === "failed") props.failed(result.error)
    if (result.kind !== "done" || over.current) return
    if (result.value === "changed" && parts) return gone()
    over.current = true
    forget()
    props.close()
  }
  // Saved while a picture is on its way, it is saved when that is there.
  const [saves, setSaves] = useState(false)
  function save() {
    if (empty || broken) return
    if (uploading) return setSaves(true)
    setSaves(false)
    void end(same(text, shots) ? null : partsOf(text, mentions, shots))
  }
  const saveNow = useEffectEvent(save)
  useEffect(() => {
    if (!saves || uploading) return
    if (broken) setSaves(false)
    else saveNow()
  }, [saves, uploading, broken])
  function add(files: readonly File[]) {
    const images = files.filter(isImage)
    if (images.length < files.length)
      props.failed("Only images can be added to a waiting message.")
    if (images.length > 0) upload(images)
    field.current?.focus({ preventScroll: true })
  }
  const busy = saving.pending || saves
  return (
    <div
      data-smith-queue-edit=""
      onDragOver={(event) => {
        if (event.dataTransfer.types.includes("Files")) event.preventDefault()
      }}
      // Taken here, not by the message box, whose zone is around all of it.
      onDrop={(event) => {
        if (event.dataTransfer.files.length === 0) return
        event.preventDefault()
        add([...event.dataTransfer.files])
      }}
    >
      <textarea
        ref={field}
        aria-label="Edit message"
        rows={1}
        value={text}
        onChange={(event) => {
          setText(event.target.value)
          props.write(event.target.value)
        }}
        onPaste={(event) => {
          event.stopPropagation()
          const files = [...event.clipboardData.files]
          if (files.length === 0) return
          event.preventDefault()
          add(files)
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
      {shots.length > 0 && (
        <div className="-mx-1 mt-1.5" data-smith-ui="">
          <Pictures
            workspace={session}
            pictures={shots.map((shot) => ({ ...shot, id: shot.key }))}
            remove={(key) => {
              setShots((shots) => shots.filter((shot) => shot.key !== key))
              field.current?.focus({ preventScroll: true })
            }}
          />
        </div>
      )}
      <div data-smith-ui="" className="mt-2 flex justify-end gap-1.5">
        <input
          ref={picker}
          type="file"
          accept="image/*"
          multiple
          hidden
          onChange={(event) => {
            add([...(event.target.files ?? [])])
            event.target.value = ""
          }}
        />
        <Button
          size="icon-sm"
          variant="ghost"
          aria-label="Add images"
          title="Add images"
          className="me-auto text-inherit hover:bg-white/15 hover:text-inherit dark:hover:bg-white/15 pointer-coarse:size-9"
          disabled={busy}
          onClick={() => picker.current?.click()}
        >
          <PaperclipIcon />
        </Button>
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
          disabled={!ready || empty || broken || busy}
          onClick={save}
        >
          {saves ? "Uploading…" : "Save"}
        </Button>
      </div>
    </div>
  )
}
export const queueEdit = componentOf(Token, Edit)
