import { Composer } from "@earendil-works/elanor-react"
import type { FacetSelf, SessionId } from "@earendil-works/pi-roam/v1"
import type { ConversationKey } from "@earendil-works/pi-roam/v1/harness"
import { plugin, usePageSlot } from "@earendil-works/pi-roam/v1/web"
import { useConversationLocation } from "@earendil-works/pi-roam/v1/web/sessions"
import {
  composerPart,
  type ComposerButtonProps,
} from "@earendil-works/pi-roam/v1/web/transcript"
import { type RefObject, useEffect, useState } from "react"
import { createPortal } from "react-dom"
import { smith } from "../plugin.ts"
import { Button } from "../ui/button.tsx"
import { MessageSquarePlusIcon, XIcon } from "../ui/icons.ts"
import { Textarea } from "../ui/textarea.tsx"
import styles from "./edit.module.css"
import { remark, snippet } from "./remark.ts"

const web = plugin("alivault.smith")
/** Comments on their way into the message being written. */
type Remark = Lines & { path: string; code: string; words: string }
const waiting = web.pageSlot<readonly Remark[]>("file-remarks", {
  initial: [],
})

function Insert({ where: { session, conversation } }: ComposerButtonProps) {
  return session && conversation ? (
    <InsertInto session={session} conversation={conversation} />
  ) : null
}
function InsertInto({
  session,
  conversation,
}: {
  session: SessionId
  conversation: ConversationKey
}) {
  const [remarks, set] = usePageSlot(waiting, session)
  const where = useConversationLocation(session, conversation)
  const folder = where.kind === "ready" ? where.chosen?.folder : undefined
  const composer = Composer.useActions()
  useEffect(() => {
    if (!remarks.length || where.kind === "loading") return
    const text = remarks.map(({ path, from, to, code, words }) =>
      remark(
        // As the agent there would name it.
        folder && path.startsWith(`${folder}/`)
          ? path.slice(folder.length + 1)
          : path,
        from,
        to,
        code,
        words
      )
    )
    // After what is there already, never in the middle of it.
    composer.focus({ at: "end" })
    const before = composer.getValue().length ? "\n\n" : ""
    if (composer.insert(`${before}${text.join("\n\n")}\n\n`)) set([])
  }, [remarks, set, composer, where.kind, folder])
  return null
}
export const registerFileRemarks = (self: FacetSelf) =>
  composerPart(self, {
    slot: "footer",
    part: smith.id("file-remarks"),
    component: Insert,
  })

type Lines = { from: number; to: number }
/** Comments on lines of the file shown: its line numbers, or the button. */
export function Comment({
  session,
  path,
  at,
}: {
  session: SessionId
  path: string
  /** Something inside the file view. */
  at: RefObject<HTMLElement | null>
}) {
  const [lines, setLines] = useState<Lines>()
  const [words, setWords] = useState("")
  const [sent, setSent] = useState(false)
  const [remarks, set] = usePageSlot(waiting, session)
  const sheet = at.current?.closest<HTMLElement>("[data-files-file]")
  const shown = sheet?.querySelector<HTMLElement>(
    ":scope [data-files-shown] > :not([hidden]) [data-files-text]"
  )
  useEffect(() => {
    const view = at.current?.closest<HTMLElement>("[data-files-file]")
    if (!view) return
    const click = (event: MouseEvent) => {
      const gutter = (event.target as Element).closest<HTMLElement>(
        "[data-files-gutter]"
      )
      if (!gutter) return
      const style = getComputedStyle(gutter)
      const count = gutter.textContent.split("\n").length
      const top = parseFloat(style.paddingTop)
      const box = gutter.getBoundingClientRect()
      const height =
        (box.height - top - parseFloat(style.paddingBottom)) / count
      const line = Math.min(
        count,
        Math.max(1, Math.ceil((event.clientY - box.top - top) / height))
      )
      setSent(false)
      setLines((now) =>
        now && event.shiftKey
          ? { from: Math.min(now.from, line), to: Math.max(now.to, line) }
          : { from: line, to: line }
      )
    }
    view.addEventListener("click", click)
    return () => view.removeEventListener("click", click)
  }, [at])
  useEffect(() => {
    if (!sent) return
    const timer = setTimeout(() => setSent(false), 4000)
    return () => clearTimeout(timer)
  }, [sent])
  const text = shown?.textContent ?? ""
  const count = text.split("\n").length
  const close = () => {
    setLines(undefined)
    setWords("")
  }
  const add = () => {
    if (!lines || !words.trim()) return
    const { from, to } = lines
    const code = snippet(text, from, to)
    set([...remarks, { path, from, to, code, words }])
    close()
    setSent(true)
  }
  const number = (which: "from" | "to") => (
    <input
      type="number"
      aria-label={which === "from" ? "First line" : "Last line"}
      min={1}
      max={count}
      value={lines![which]}
      onChange={(event) => {
        const line = Math.min(
          count,
          Math.max(1, event.target.valueAsNumber || 1)
        )
        setLines(
          which === "from"
            ? { from: line, to: Math.max(line, lines!.to) }
            : { from: Math.min(line, lines!.from), to: line }
        )
      }}
    />
  )
  return (
    <>
      {sent && (
        <span role="status" className={styles.sent}>
          In your message
        </span>
      )}
      <Button
        variant="ghost"
        size="icon-sm"
        className="pointer-coarse:size-10"
        aria-label="Comment on lines"
        title="Comment on lines, or choose a line number"
        aria-expanded={!!lines}
        onClick={() => {
          setSent(false)
          setLines(lines ? undefined : { from: 1, to: 1 })
        }}
      >
        <MessageSquarePlusIcon />
      </Button>
      {lines && shown && (
        <>
          {createPortal(
            <span
              aria-hidden="true"
              className={styles.band}
              style={
                {
                  "--from": lines.from - 1,
                  "--lines": lines.to - lines.from + 1,
                } as React.CSSProperties
              }
            />,
            shown
          )}
          <div
            data-smith-ui=""
            className={styles.comment}
            role="group"
            aria-label="Comment on lines"
            onKeyDown={(event) => {
              if (event.key === "Escape") {
                event.stopPropagation()
                close()
              }
              if (event.key === "Enter" && (event.metaKey || event.ctrlKey)) {
                event.preventDefault()
                add()
              }
            }}
          >
            <div className={styles.range}>
              <span>Lines</span>
              {number("from")}
              <span>to</span>
              {number("to")}
              <span className="flex-1" />
              <Button
                variant="ghost"
                size="icon-xs"
                aria-label="Close comment"
                onClick={close}
              >
                <XIcon />
              </Button>
            </div>
            <Textarea
              autoFocus
              aria-label="Comment for the agent"
              placeholder="What should the agent know about this?"
              rows={2}
              value={words}
              onChange={(event) => setWords(event.currentTarget.value)}
            />
            <Button size="sm" disabled={!words.trim()} onClick={add}>
              Add to message
            </Button>
          </div>
        </>
      )}
    </>
  )
}
