import {
  type Context,
  type SessionId,
  withAbortSignal,
} from "@earendil-works/pi-roam/v1"
import type { MachineId } from "@earendil-works/pi-roam/v1/environments"
import {
  CodeText,
  codeLanguage,
  componentOf,
  plugin,
  useAction,
  useHeld,
} from "@earendil-works/pi-roam/v1/web"
import {
  useEffect,
  useEffectEvent,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react"
import { Button } from "../ui/button.tsx"
import { LoaderCircleIcon, PencilIcon } from "../ui/icons.ts"
import { Comment } from "./comment.tsx"
import { FileEdits } from "./contract.ts"
import {
  dirty,
  type Draft,
  draftKey,
  draftOf,
  follow,
  setDraft,
  useDraft,
} from "./drafts.ts"
import styles from "./edit.module.css"
import { type Change, enter, tab } from "./typing.ts"

type Props = {
  session: SessionId
  machine: MachineId
  path: string
  name: string
  /** The file was written, so the view under this reads it again. */
  onWritten: (size: number) => void
}
// From lib/conversation-patch.mjs, in the foot of the file view.
const Token = plugin("alivault.smith").component<Props>("file-edit")

export function FileEdit({ session, machine, path, name, onWritten }: Props) {
  const hold = useHeld(FileEdits, { session }, [])
  const api = hold.kind === "ready" ? hold.held : undefined
  const read = useAction(api)
  const write = useAction(api)
  const key = draftKey(machine, path)
  const draft = useDraft(key)
  const [error, setError] = useState<string>()
  const [busy, setBusy] = useState<"open" | "save">()
  const stamp = useRef<string>(undefined)
  const place = useRef<HTMLButtonElement>(null)

  const look = useEffectEvent(async (signal: AbortSignal) => {
    if (!api || document.hidden) return
    const now = await read.overlap((ctx: Context) =>
      api.plain.stamp({ machine, path }, withAbortSignal(signal, ctx))
    )
    // A file that is gone keeps showing what it held.
    if (signal.aborted || now.kind !== "done") return
    const before = stamp.current
    stamp.current = now.value
    if (before === now.value) return
    if (before) onWritten(Number(now.value.split(":")[1]))
    if (!draftOf(key)) return
    const file = await read.overlap((ctx: Context) =>
      api.plain.open({ machine, path }, withAbortSignal(signal, ctx))
    )
    if (!signal.aborted && file.kind === "done") follow(key, file.value)
  })
  useEffect(() => {
    if (!api) return
    stamp.current = undefined
    let request = new AbortController()
    const again = () => {
      request.abort()
      request = new AbortController()
      void look(request.signal)
    }
    again()
    const timer = setInterval(again, 4000)
    window.addEventListener("focus", again)
    return () => {
      request.abort()
      clearInterval(timer)
      window.removeEventListener("focus", again)
    }
  }, [api, key])

  if (!api) return null
  async function open() {
    if (!api || busy) return
    setBusy("open")
    setError(undefined)
    const file = await read.overlap((ctx: Context) =>
      api.plain.open({ machine, path }, ctx)
    )
    setBusy(undefined)
    if (file.kind === "failed") setError(file.error)
    if (file.kind === "done")
      setDraft(key, { ...file.value, saved: file.value.text, behind: false })
  }
  async function save(over = false) {
    const from = draftOf(key)
    if (!api || !from || busy || (!over && !dirty(from))) return
    setBusy("save")
    setError(undefined)
    const { text, version } = from
    const done = await write.overlap((ctx: Context) =>
      api.plain.save({ machine, path, text, version, over }, ctx)
    )
    setBusy(undefined)
    if (done.kind === "failed") return setError(done.error)
    if (done.kind !== "done") return setError("Not saved. Try again.")
    if (done.value.kind === "changed") return setDraft(key, { behind: true })
    // What was typed meanwhile stays a change.
    setDraft(key, { saved: text, version: done.value.version, behind: false })
    onWritten(new TextEncoder().encode(text).length)
  }
  async function reload() {
    setDraft(key, { version: "", text: "", saved: "" })
    await open()
  }
  return (
    <>
      {error && !draft && (
        <span role="alert" className={styles.refused}>
          {error}
        </span>
      )}
      <Comment key={key} session={session} path={path} at={place} />
      <Button
        ref={place}
        variant="ghost"
        size="sm"
        className="gap-1.5 pointer-coarse:h-10"
        aria-label={`Edit ${name}`}
        disabled={busy === "open"}
        onClick={() => void open()}
      >
        {busy === "open" ? (
          <LoaderCircleIcon className="motion-safe:animate-spin" />
        ) : (
          <PencilIcon />
        )}
        Edit
      </Button>
      {draft && (
        <Editor
          key={key}
          name={name}
          draft={draft}
          saving={busy === "save"}
          error={error}
          onText={(text) => setDraft(key, { text })}
          onSave={(over) => void save(over)}
          onReload={() => void reload()}
          onDone={() => {
            setError(undefined)
            setDraft(key, undefined)
          }}
        />
      )}
    </>
  )
}

function Editor({
  name,
  draft,
  saving,
  error,
  onText,
  onSave,
  onReload,
  onDone,
}: {
  name: string
  draft: Draft
  saving: boolean
  error: string | undefined
  onText: (text: string) => void
  onSave: (over?: boolean) => void
  onReload: () => void
  onDone: () => void
}) {
  const { text } = draft
  const changed = dirty(draft)
  const [asking, setAsking] = useState(false)
  const root = useRef<HTMLDivElement>(null)
  const scroller = useRef<HTMLDivElement>(null)
  const field = useRef<HTMLTextAreaElement>(null)
  // Tab leaves the field after Escape, for people without a mouse.
  const leaving = useRef(false)
  const lines = useMemo(() => text.split("\n").length, [text])
  const numbers = useMemo(
    () => Array.from({ length: lines }, (_, at) => at + 1).join("\n"),
    [lines]
  )
  // Editing starts where the file was being read, and reading goes on there.
  useLayoutEffect(() => {
    const view = root.current
      ?.closest("[data-files-file]")
      ?.querySelector<HTMLElement>("[data-files-shown]")
    const own = scroller.current!
    const input = field.current!
    if (view) own.scrollTop = view.scrollTop
    const height = input.clientHeight / Math.max(1, lines)
    const line = Math.min(lines - 1, Math.ceil(own.scrollTop / height))
    let at = 0
    for (let i = 0; i < line; i++) at = text.indexOf("\n", at) + 1
    input.setSelectionRange(at, at)
    input.focus({ preventScroll: true })
    return () => {
      if (view) view.scrollTop = own.scrollTop
    }
    // Once, as it opens.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  function apply(change: Change | undefined) {
    const input = field.current
    if (!input || !change) return
    input.setSelectionRange(change.from, change.to)
    // Deprecated, but the only way that stays in the field's own undo.
    const done = change.text
      ? document.execCommand("insertText", false, change.text)
      : document.execCommand("delete")
    if (!done) {
      input.setRangeText(change.text)
      onText(input.value)
    }
    input.setSelectionRange(...change.select)
  }
  function onKeyDown(event: React.KeyboardEvent<HTMLTextAreaElement>) {
    if (event.nativeEvent.isComposing) return
    const { selectionStart: from, selectionEnd: to } = event.currentTarget
    const command = event.metaKey || event.ctrlKey
    if (event.key === "Escape") {
      leaving.current = true
      return
    }
    if (event.key === "Tab" && !command && !event.altKey) {
      if (leaving.current) return
      event.preventDefault()
      apply(tab(text, from, to, event.shiftKey))
    } else if (event.key === "Enter" && !command && !event.altKey) {
      event.preventDefault()
      apply(enter(text, from, to))
    }
    if (event.key !== "Shift") leaving.current = false
  }
  return (
    <div
      ref={root}
      data-smith-ui=""
      data-smith-editor=""
      className={styles.editor}
      onKeyDown={(event) => {
        if (
          event.key.toLowerCase() === "s" &&
          (event.metaKey || event.ctrlKey) &&
          !event.altKey &&
          !event.shiftKey
        ) {
          event.preventDefault()
          event.stopPropagation()
          onSave()
        }
      }}
    >
      {(draft.behind || error) && (
        <div role="alert" className={styles.notice}>
          <span>
            {error ?? "This file changed on disk while you were editing it."}
          </span>
          {draft.behind && (
            <>
              <Button size="xs" variant="outline" onClick={onReload}>
                Use the file on disk
              </Button>
              <Button size="xs" variant="outline" onClick={() => onSave(true)}>
                Keep mine
              </Button>
            </>
          )}
        </div>
      )}
      <div ref={scroller} className={styles.scroller}>
        <div className={styles.sheet}>
          <pre aria-hidden="true" className={styles.gutter}>
            {numbers}
          </pre>
          <div className={styles.cell}>
            <pre aria-hidden="true" className={styles.code}>
              <CodeText code={text} language={codeLanguage(name)} />
            </pre>
            <textarea
              ref={field}
              className={styles.field}
              aria-label={`Text of ${name}`}
              value={text}
              wrap="off"
              spellCheck={false}
              autoCapitalize="off"
              autoComplete="off"
              autoCorrect="off"
              onChange={(event) => onText(event.currentTarget.value)}
              onKeyDown={onKeyDown}
              onBlur={() => {
                leaving.current = false
              }}
            />
          </div>
        </div>
      </div>
      <div className={styles.foot}>
        <span role="status" className={styles.state}>
          {changed ? "Not saved" : "Saved"}
        </span>
        <Button
          variant={asking ? "destructive" : "ghost"}
          size="sm"
          className="pointer-coarse:h-10"
          onBlur={() => setAsking(false)}
          onClick={() => (changed && !asking ? setAsking(true) : onDone())}
        >
          {asking ? "Discard changes?" : changed ? "Cancel" : "Done"}
        </Button>
        <Button
          size="sm"
          className="pointer-coarse:h-10"
          disabled={!changed || saving || draft.behind}
          onClick={() => onSave()}
        >
          {saving && <LoaderCircleIcon className="motion-safe:animate-spin" />}
          Save
        </Button>
      </div>
    </div>
  )
}
export const fileEdit = componentOf(Token, FileEdit)
