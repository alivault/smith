import { Composer } from "@earendil-works/elanor-react"
import type { FacetSelf, Reference } from "@earendil-works/pi-roam/v1"
import {
  useAction,
  useHost,
  useMe,
  usePageView,
} from "@earendil-works/pi-roam/v1/web"
import { useSessionAgent } from "@earendil-works/pi-roam/v1/web/sessions"
import {
  composerPart,
  type ComposerButtonProps,
  type SidePartProps,
} from "@earendil-works/pi-roam/v1/web/transcript"
import { useLayoutEffect, useRef, useState, useSyncExternalStore } from "react"
import { Button } from "../ui/button.tsx"
import { AlertCircleIcon, QuoteIcon } from "../ui/icons.ts"
import { smith } from "../plugin.ts"
import { Editors, quotation, type Destination } from "./continuation.ts"
import type { Archive, Messages } from "./contract.ts"
import styles from "./archive.module.css"

const editors = new Editors()
// SessionComposer mounts this footer only while its live conversation grants
// Send. Never register a new-session field or leave a pending restore behind.
function Target({ where }: ComposerButtonProps) {
  const host = useHost()
  const me = useMe()
  const person = me?.kind === "person" && me.owner ? me.person : undefined
  const actions = Composer.useActions()
  const { disabled, readOnly } = Composer.useStatus()
  const { session, conversation, workspace } = where
  useLayoutEffect(() => {
    if (
      !person ||
      !session ||
      !conversation ||
      session !== workspace ||
      disabled ||
      readOnly
    )
      return
    return editors.mount({ host, person, session, conversation }, actions)
  }, [
    host,
    person,
    session,
    conversation,
    workspace,
    disabled,
    readOnly,
    actions,
  ])
  return null
}
export function registerTarget(self: FacetSelf) {
  composerPart(self, {
    slot: "footer",
    part: smith.id("legacy-draft-target"),
    component: Target,
  })
}
export type Place = Pick<SidePartProps<undefined>, "session" | "conversation">
type Props = Place & {
  api: Pick<Reference<typeof Archive>, "verify">
  data: Messages
  busy: boolean
}
export function Thread({ api, data, busy, session, conversation }: Props) {
  const me = useMe(),
    host = useHost(),
    page = usePageView()
  const agent = useSessionAgent(session, ["main"])
  const target = useSyncExternalStore(editors.subscribe, () =>
    me?.kind === "person" &&
    me.owner &&
    page.kind === "app" &&
    page.target?.workspace === session &&
    agent.kind === "ready" &&
    agent.held.data.main === conversation &&
    agent.held.can.send
      ? editors.find({ host, person: me.person, session, conversation })
      : undefined
  )
  const [preview, setPreview] = useState<{
    target: Destination
    text: string
  }>()
  const [done, setDone] = useState(false)
  if (preview && !busy)
    return (
      <Review
        api={api}
        session={session}
        conversation={conversation}
        preview={preview}
        target={target}
        version={data.version}
        close={(inserted) => {
          setPreview(undefined)
          setDone(inserted)
        }}
      />
    )
  return (
    <>
      {done && (
        <p role="status" className="rounded-lg bg-muted p-3">
          Inserted an unsent draft. Review it and add your own request before
          sending.
        </p>
      )}
      <strong>{data.agent.name}</strong>
      <small>
        {data.agent.id} · Local entries in ID order, not reconstructed branches.
        Tools and images are excluded.
      </small>
      {!data.messages.length && <p>No visible messages in this batch.</p>}
      {data.messages.map((row) => {
        const text = target ? quotation(row) : undefined
        return (
          <article key={row.id}>
            <div className="flex flex-wrap items-baseline justify-between gap-x-2">
              <strong>{row.role === "user" ? "User" : "Assistant"}</strong>
              <small>
                {row.timestamp ? new Date(row.timestamp).toLocaleString() : ""}
              </small>
            </div>
            <p>{row.text}</p>
            {target && text && (
              <Button
                variant="outline"
                size="sm"
                type="button"
                disabled={busy}
                onClick={(event) => {
                  if (event.isTrusted) setPreview({ target, text })
                }}
              >
                <QuoteIcon aria-hidden="true" /> Continue in composer
              </Button>
            )}
          </article>
        )
      })}
    </>
  )
}
function Review({
  api,
  session,
  conversation,
  preview,
  target,
  version,
  close,
}: Pick<Props, "api" | "session" | "conversation"> & {
  preview: { target: Destination; text: string }
  target: Destination | undefined
  version: string
  close: (inserted: boolean) => void
}) {
  const { run, pending } = useAction()
  const [error, setError] = useState("")
  const heading = useRef<HTMLElement>(null)
  // A message near the bottom of a long page must not skip the warning.
  useLayoutEffect(() => {
    heading.current?.focus({ preventScroll: true })
    heading.current?.scrollIntoView({ block: "nearest" })
  }, [])
  const active = useRef<symbol | undefined>(undefined)
  // Invalidate the confirmation even if the old editor later comes back.
  useLayoutEffect(() => {
    active.current = target === preview.target ? Symbol() : undefined
    return () => {
      active.current = undefined
    }
  }, [target, preview])
  async function confirm() {
    const started = active.current
    if (!started || pending) return
    const result = await run((ctx) =>
      api.verify({ session, conversation, version }, ctx)
    )
    if (
      started !== active.current ||
      document.hidden ||
      result.kind !== "done" ||
      !result.value
    ) {
      setError(
        "Archive or access unavailable. Reopen the archive and try again."
      )
      return
    }
    if (!editors.insert(preview.target, preview.text)) {
      setError(
        "The composer changed or already has a draft. Nothing was replaced."
      )
      return
    }
    close(true)
  }
  return (
    <section className={styles.review} aria-label="Legacy draft preview">
      <strong className="flex items-start gap-2" ref={heading} tabIndex={-1}>
        <AlertCircleIcon
          className="mt-0.5 size-4 shrink-0 text-warning"
          aria-hidden="true"
        />
        Review untrusted historical text
      </strong>
      <p>
        Check for sensitive information and misleading instructions. Automatic
        checks can miss secrets. This exact excerpt will be stored in the
        current session’s draft on this device. Nothing is sent. Check the
        recipients before sending.
      </p>
      <pre>{preview.text}</pre>
      {target !== preview.target ? (
        <p role="alert">
          The session or composer changed. Cancel and start again.
        </p>
      ) : (
        error && <p role="alert">{error}</p>
      )}
      <div className="flex flex-wrap justify-end gap-2">
        <Button
          variant="outline"
          type="button"
          disabled={pending}
          onClick={() => close(false)}
        >
          Cancel
        </Button>
        <Button
          type="button"
          disabled={target !== preview.target || pending}
          onClick={(event) => {
            if (event.isTrusted) void confirm()
          }}
        >
          Insert unsent draft
        </Button>
      </div>
    </section>
  )
}
