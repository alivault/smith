import {
  type Context,
  type SessionId,
  withAbortSignal,
} from "@earendil-works/pi-roam/v1"
import type { Location } from "@earendil-works/pi-roam/v1/harness"
import { useAction, useHeld } from "@earendil-works/pi-roam/v1/web"
import { useSessionSide } from "@earendil-works/pi-roam/v1/web/transcript"
import { useEffect, useEffectEvent, useState } from "react"
import { Button } from "../ui/button.tsx"
import { footer, Frame } from "../ui/frame.tsx"
import { GitPullRequestIcon, LoaderCircleIcon } from "../ui/icons.ts"
import { Input } from "../ui/input.tsx"
import { ErrorLine } from "../ui/rows.tsx"
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "../ui/select.tsx"
import { Textarea } from "../ui/textarea.tsx"
import { TitleTooltip } from "../ui/tooltip.tsx"
import {
  GitHub,
  type PullDraft,
  pullBodyLimit,
  titleLimit,
} from "./contract.ts"
import { WriteButton } from "../writing/button.tsx"
import { GitHubPaneToken, useShowPull } from "./open.ts"
import { afterAct, Tick } from "./pull.tsx"

/**
 * The pull request of the branch here, or the way to make one. Asks GitHub as
 * `mark` changes: the branch, and what of it is pushed.
 */
export function BranchPull({
  session,
  location,
  mark,
}: {
  session: SessionId
  location: Location
  mark: string
}) {
  const hold = useHeld(GitHub, { session }, [])
  const api = hold.kind === "ready" ? hold.held.plain : undefined
  const reading = useAction()
  const [draft, setDraft] = useState<PullDraft>()
  const [making, setMaking] = useState(false)
  const side = useSessionSide()
  const show = useShowPull(session)
  const read = useEffectEvent((signal: AbortSignal) =>
    reading.overlap((ctx: Context) =>
      api!.draft({ at: location }, withAbortSignal(signal, ctx))
    )
  )
  useEffect(() => {
    if (!api) return
    const request = new AbortController()
    void read(request.signal).then((result) => {
      // Not on GitHub, not signed in or offline: no button, no complaint.
      if (!request.signal.aborted)
        setDraft(result.kind === "done" ? result.value : undefined)
    })
    return () => request.abort()
  }, [api, mark])
  if (!api || !draft || !draft.branch || draft.branch === draft.base)
    return null
  const { open } = draft
  const go = (number: number) => {
    show(number)
    side?.open(GitHubPaneToken, undefined)
  }
  const label = open
    ? `Pull request #${open.number}: ${open.title}`
    : "Create a pull request…"
  return (
    <>
      <TitleTooltip title={label} side="bottom">
        <Button
          variant={open ? "ghost" : "outline"}
          size="sm"
          className="shrink-0 gap-1.5 pointer-coarse:h-10"
          aria-label={label}
          onClick={() => (open ? go(open.number) : setMaking(true))}
        >
          <GitPullRequestIcon
            className={open && !open.draft ? "text-success" : ""}
          />
          {open ? (
            `#${open.number}`
          ) : (
            <span className="hidden @[27rem]/git:inline">Create PR</span>
          )}
        </Button>
      </TitleTooltip>
      {making && (
        <Create
          draft={draft}
          session={session}
          location={location}
          onClose={() => setMaking(false)}
          create={async (act) => {
            const result = await reading.overlap((ctx: Context) =>
              api.act(
                {
                  at: location,
                  repo: draft.repo,
                  account: draft.account,
                  act: { kind: "create", branch: draft.branch, ...act },
                },
                ctx
              )
            )
            if (result.kind === "failed") return result.error
            if (result.kind !== "done")
              return "The request was cut off. Look at GitHub before trying again."
            afterAct({ kind: "create", branch: draft.branch, ...act })
            if (result.value.number) go(result.value.number)
          }}
        />
      )}
    </>
  )
}

function Create({
  draft,
  session,
  location,
  create,
  onClose,
}: {
  session: SessionId
  location: Location
  draft: PullDraft
  create: (act: {
    base: string
    title: string
    body: string
    draft: boolean
  }) => Promise<string | undefined>
  onClose: () => void
}) {
  const [base, setBase] = useState(draft.base)
  const [title, setTitle] = useState("")
  const [body, setBody] = useState("")
  const [asDraft, setAsDraft] = useState(false)
  const [error, setError] = useState<string>()
  const [busy, setBusy] = useState(false)
  return (
    <Frame
      title="Create pull request"
      onClose={onClose}
      busy={busy}
      phone="full"
    >
      {(close) => (
        <>
          <div className="flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto px-4">
            <div className="flex min-w-0 flex-wrap items-center gap-2 text-muted-foreground">
              <span className="max-w-full truncate">{draft.branch}</span>
              <span>into</span>
              <Select
                value={base}
                onValueChange={(next) => next && setBase(next)}
              >
                <SelectTrigger
                  aria-label="Base branch"
                  className="max-w-60 text-foreground"
                >
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {draft.bases.map((each) => (
                    <SelectItem key={each} value={each}>
                      {each}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
              <span className="flex-1" />
              <WriteButton
                session={session}
                disabled={busy || !!title.trim() || !!body.trim()}
                write={(api, ctx) => api.pull({ at: location, base }, ctx)}
                onText={(text) => {
                  setTitle(text.title)
                  setBody(text.body)
                }}
                onError={setError}
              />
            </div>
            <Input
              autoFocus
              aria-label="Title"
              placeholder="Title"
              value={title}
              maxLength={titleLimit}
              onChange={(event) => setTitle(event.currentTarget.value)}
            />
            <Textarea
              aria-label="Description"
              placeholder="Description (optional)"
              value={body}
              rows={8}
              maxLength={pullBodyLimit}
              className="max-h-72 shrink-0"
              onChange={(event) => setBody(event.currentTarget.value)}
            />
            <Tick checked={asDraft} onChange={setAsDraft}>
              Create as a draft
            </Tick>
            <ErrorLine
              {...(error || draft.reason
                ? { text: error ?? draft.reason }
                : {})}
            />
          </div>
          <footer className={footer}>
            <Button
              className="pointer-coarse:h-10"
              disabled={busy || !title.trim() || !!draft.reason}
              onClick={async () => {
                setBusy(true)
                setError(undefined)
                const why = await create({ base, title, body, draft: asDraft })
                setBusy(false)
                if (why) setError(why)
                else close()
              }}
            >
              {busy && (
                <LoaderCircleIcon className="motion-safe:animate-spin" />
              )}
              {draft.push === "none" ? "Create" : "Push and create"}
            </Button>
          </footer>
        </>
      )}
    </Frame>
  )
}
