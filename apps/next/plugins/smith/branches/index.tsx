import { Button } from "../ui/button.tsx"
import { Textarea } from "../ui/textarea.tsx"
import { PaneHeader, PaneNotice } from "../agent/pane-parts.tsx"
import {
  RefreshCwIcon,
  ChevronRightIcon,
  DiagramFlowVerticalIcon,
  GitBranchIcon,
  CopyIcon,
} from "../ui/icons.ts"
import { TitleTooltip } from "../ui/tooltip.tsx"
import {
  type FacetSelf,
  type SessionId,
  withAbortSignal,
} from "@earendil-works/pi-roam/v1"
import type { ConversationKey } from "@earendil-works/pi-roam/v1/harness"
import {
  command,
  plugin,
  RefreshIcon,
  type RouteShape,
  useAction,
  useCommand,
  useHeld,
  useLinks,
  usePageSlot,
  useWorkspace,
} from "@earendil-works/pi-roam/v1/web"
import {
  sidePart,
  type SideCommandsProps,
  type SidePartProps,
} from "@earendil-works/pi-roam/v1/web/transcript"
import { useEffect, useRef, useState } from "react"
import { smith } from "../plugin.ts"
import { Branches, type BranchView } from "./contract.ts"
import styles from "./branches.module.css"

const web = plugin(smith.name)
export const BranchesPane = web.sidePart<number | undefined>("branches")
const route: RouteShape<number | undefined> = {
  parse(segments) {
    if (!segments.length) return { value: undefined, inner: [] }
    const value = Number(segments[0])
    if (
      segments.length !== 1 ||
      !Number.isSafeInteger(value) ||
      value < 1 ||
      String(value) !== segments[0]
    )
      return undefined
    return { value, inner: [] }
  },
  format: (value) => (value === undefined ? [] : [String(value)]),
}
// A main switch may remount the pane during edit(). Keep the returned words
// on this page, scoped to the session, never in storage or in the tab URL.
export const branchDraft = web.pageSlot<
  { conversation: ConversationKey; text: string } | undefined
>("branch-draft", { initial: undefined })
const labels = smith.messages(
  {
    en: {
      title: "Tree",
      open: "Open conversation tree",
      clone: "Clone this agent…",
    },
  },
  "branches-pane"
)

function TreeIcon() {
  return <DiagramFlowVerticalIcon size={16} aria-hidden="true" />
}
function BranchIcon() {
  return <GitBranchIcon size={16} aria-hidden="true" />
}
const openBranches = {
  id: smith.id("open-branches"),
  title: labels.message("open"),
  icon: TreeIcon,
}
const cloneAgent = {
  id: smith.id("clone-agent"),
  title: labels.message("clone"),
  icon: BranchIcon,
}
function Commands({ open }: SideCommandsProps<number | undefined>) {
  useCommand(openBranches, () => open())
  useCommand(cloneAgent, () => open())
  return null
}
export function registerBranches(self: FacetSelf) {
  command(self, openBranches)
  command(self, cloneAgent)
  return {
    translations: labels.translations,
    part: sidePart({
      token: BranchesPane,
      route,
      title: labels.message("title"),
      icon: TreeIcon,
      commands: Commands,
      component: Pane,
      keepMounted: true,
    }),
  }
}

function Pane(props: SidePartProps<number | undefined>) {
  return <Tree key={props.session} {...props} />
}

type Target = { entry: number } | { conversation: ConversationKey }
// Keep selectable, potentially multiline text outside the button so a touch
// scroll or a text selection cannot collapse the confirmation.
function BranchRow({
  title,
  preview,
  selected,
  disabled,
  onSelect,
}: {
  title: string
  preview: string
  selected: boolean
  disabled: boolean
  onSelect: () => void
}) {
  return (
    <>
      <Button
        size="sm"
        variant="ghost"
        className={`${styles.row} h-auto py-1.5 text-sm font-normal whitespace-normal text-foreground`}
        aria-label={selected ? `${title} ${preview}` : undefined}
        aria-expanded={selected}
        disabled={disabled}
        onClick={onSelect}
      >
        <small>
          {title}
          <ChevronRightIcon aria-hidden="true" className="size-3.5" />
        </small>
        {!selected && <span dir="auto">{preview}</span>}
      </Button>
      {selected && (
        <div
          className={styles.preview}
          dir="auto"
          tabIndex={0}
          role="region"
          aria-label={`${title} preview`}
        >
          {preview}
        </div>
      )}
    </>
  )
}
function Tree({
  session,
  conversation,
  route: address,
}: SidePartProps<number | undefined>) {
  const requested = address.value
  const selectedRow = useRef<HTMLLIElement>(null)
  const hold = useHeld(Branches, { session }, [] as const)
  const api = hold.kind === "ready" ? hold.held.plain : undefined
  const { overlap } = useAction(api)
  const change = useAction(api)
  const links = useLinks()
  const workspace = useWorkspace(session, ["activity"])
  const working =
    workspace.kind === "ready" &&
    workspace.held.data.activity.attention === "working"
  const [view, setView] = useState<BranchView>()
  const [error, setError] = useState<string>()
  const [target, choose] = useState<Target>()
  const [revision, refresh] = useState(0)
  const [draft, setDraft] = usePageSlot(branchDraft, session)
  const [page, showPage] = useState<{
    conversation: ConversationKey
    maxEntry: number
  }>()
  const maxEntry =
    requested ??
    (page?.conversation === conversation ? page.maxEntry : undefined)

  useEffect(() => {
    setView(undefined)
    choose(undefined)
    setError(undefined)
    if (!api) return
    const request = new AbortController()
    void overlap((ctx) =>
      api.list(
        maxEntry === undefined ? {} : { maxEntry },
        withAbortSignal(request.signal, ctx)
      )
    ).then((result) => {
      if (request.signal.aborted) return
      if (result.kind === "done") {
        setView(result.value)
        if (
          requested !== undefined &&
          result.value.messages.some((row) => row.entry === requested)
        )
          choose({ entry: requested })
      } else setError(result.error)
    })
    return () => request.abort()
  }, [api, overlap, conversation, working, revision, requested, maxEntry])
  useEffect(() => {
    if (view && requested !== undefined)
      selectedRow.current?.scrollIntoView({ block: "center" })
  }, [view, requested])

  if (!api)
    return (
      <PaneNotice loading={hold.kind === "loading"}>
        {hold.kind === "loading"
          ? "Loading the tree…"
          : "The tree requires the owner’s account and permission to configure and message this agent."}
      </PaneNotice>
    )

  const others =
    view?.branches.filter((branch) => branch.conversation !== view.main) ?? []
  const cancel = () => {
    choose(undefined)
    if (requested !== undefined) address.replace(undefined)
  }
  const dismiss = () => {
    const trigger = selectedRow.current?.querySelector<HTMLButtonElement>(
      "button[aria-expanded]"
    )
    cancel()
    trigger?.focus()
  }
  const locked =
    change.pending || working || view?.busy || view?.main !== conversation
  const switchMain = async (mode: "edit" | "fork" | "restore") => {
    if (!target || !view || locked || (mode === "edit" && draft)) return
    const { main, head } = view
    const result = await change.run(async (ctx) => {
      if ("entry" in target) {
        if (mode === "fork") {
          await api.fork({ main, head, entry: target.entry }, ctx)
          return
        }
        const created = await api.edit({ main, head, entry: target.entry }, ctx)
        setDraft({ conversation: created.conversation, text: created.text })
      } else {
        await api.restore(
          { main, head, conversation: target.conversation },
          ctx
        )
      }
    })
    if (result.kind === "busy") return
    choose(undefined)
    if (result.kind === "done") {
      if (requested !== undefined) address.replace(undefined)
      showPage(undefined)
      refresh((n) => n + 1)
    } else {
      setView(undefined)
      setError(result.error)
    }
  }
  const confirm = (mode: "edit" | "fork" | "restore") => (
    <div className={styles.confirm}>
      {mode === "restore" ? (
        <p>Restore this branch as the main conversation?</p>
      ) : (
        <>
          <p>
            <strong>Fork after message</strong> keeps this message and
            everything before it, including attachments. Nothing is sent.
          </p>
          {mode === "edit" && (
            <p>
              <strong>Fork and edit</strong> starts just before this message and
              puts its text in an unsent draft.
            </p>
          )}
        </>
      )}
      <p>
        This changes the main conversation for everyone. The current branch
        stays available. Files are not rolled back.
      </p>
      {mode === "edit" && draft && (
        <p>Copy and dismiss the draft above before creating another.</p>
      )}
      <div className={styles.actions}>
        <Button
          size="sm"
          variant="outline"
          disabled={change.pending}
          onClick={dismiss}
        >
          Cancel
        </Button>
        {mode !== "restore" && (
          <Button
            size="sm"
            variant={mode === "fork" ? "default" : "outline"}
            disabled={locked}
            onClick={() => void switchMain("fork")}
          >
            Fork after message
          </Button>
        )}
        {mode !== "fork" && (
          <Button
            size="sm"
            disabled={locked || (mode === "edit" && !!draft)}
            onClick={() => void switchMain(mode)}
          >
            {mode === "edit" ? "Fork and edit" : "Restore branch"}
          </Button>
        )}
      </div>
    </div>
  )

  return (
    <section
      data-smith-ui=""
      className={styles.pane}
      aria-label="Conversation tree"
    >
      <PaneHeader>
        <strong className="font-medium text-foreground">
          Conversation tree
        </strong>
        <TitleTooltip title="Refresh tree">
          <Button
            size="icon-sm"
            className="pointer-coarse:size-11"
            variant="ghost"
            disabled={change.pending}
            aria-label="Refresh tree"
            onClick={() => refresh((n) => n + 1)}
          >
            <RefreshCwIcon aria-hidden="true" />
          </Button>
        </TitleTooltip>
      </PaneHeader>
      <div
        className={styles.scroll}
        onKeyDown={(event) => {
          if (
            event.key !== "Escape" ||
            event.defaultPrevented ||
            change.pending ||
            !selectedRow.current?.contains(event.target as Node)
          )
            return
          event.preventDefault()
          event.stopPropagation()
          dismiss()
        }}
      >
        {draft && (
          <Draft
            key={draft.conversation}
            current={conversation}
            session={session}
          />
        )}
        {error ? (
          <div
            role="alert"
            className="flex flex-wrap items-center gap-2 py-3 text-sm text-destructive"
          >
            {error}{" "}
            <Button
              size="sm"
              variant="outline"
              onClick={() => refresh((n) => n + 1)}
            >
              Reload
            </Button>
          </div>
        ) : !view ? (
          <p role="status" className={styles.note}>
            Loading branches…
          </p>
        ) : (
          <>
            <div className={styles.clone}>
              <p className={styles.note}>
                A clone is a new agent with this whole conversation, in the same
                folder. Only you can see it until you share it.
              </p>
              <Button
                size="sm"
                variant="outline"
                className="pointer-coarse:h-11"
                disabled={locked}
                onClick={async () => {
                  const { main, head } = view
                  const result = await change.run((ctx) =>
                    api.clone({ main, head }, ctx)
                  )
                  if (result.kind === "done")
                    links.open({
                      kind: "workspace",
                      workspace: result.value.workspace,
                    })
                  if (result.kind === "failed") setError(result.error)
                }}
              >
                <CopyIcon aria-hidden="true" />
                Clone agent
              </Button>
            </div>
            <h3>Main · {view.main}</h3>
            <p className={styles.note}>
              {working
                ? "Wait for the agent to finish before switching branches."
                : view.busy
                  ? "Switching is unavailable. Refresh after the agent finishes."
                  : view.main !== conversation
                    ? "The main conversation has changed. Refresh to continue."
                    : "Choose a message to preview a fork. Only your plain text messages can be edited."}
            </p>
            {requested !== undefined &&
              !view.messages.some((row) => row.entry === requested) && (
                <p className={styles.note}>
                  That message is not available on this branch.
                </p>
              )}
            <ol>
              {view.messages.map(({ entry, text, kind }) => {
                const selected =
                  target && "entry" in target && target.entry === entry
                return (
                  <li key={entry} ref={selected ? selectedRow : undefined}>
                    <BranchRow
                      title={`Message ${entry}`}
                      preview={`${kind === "assistant" ? "Assistant" : "You"}: ${text || "(No text)"}`}
                      selected={!!selected}
                      disabled={change.pending}
                      onSelect={() => (selected ? cancel() : choose({ entry }))}
                    />
                    {selected && confirm(kind === "editable" ? "edit" : "fork")}
                  </li>
                )
              })}
            </ol>
            {!view.messages.length && (
              <p className={styles.note}>
                No messages available to fork on this page.
              </p>
            )}
            <div className={styles.actions}>
              {maxEntry !== undefined && (
                <Button
                  size="sm"
                  variant="outline"
                  disabled={change.pending}
                  onClick={() => {
                    cancel()
                    showPage(undefined)
                  }}
                >
                  Latest messages
                </Button>
              )}
              {view.older !== undefined && (
                <Button
                  size="sm"
                  variant="outline"
                  disabled={change.pending}
                  onClick={() => {
                    if (view.older !== undefined) {
                      cancel()
                      showPage({ conversation, maxEntry: view.older })
                    }
                  }}
                >
                  Older messages
                </Button>
              )}
            </div>
            <h3>Other branches</h3>
            <ul>
              {others.map(({ conversation: key, label }) => {
                const selected =
                  target &&
                  "conversation" in target &&
                  target.conversation === key
                return (
                  <li key={key} ref={selected ? selectedRow : undefined}>
                    <BranchRow
                      title={`Branch ${key}`}
                      preview={label || "Untitled"}
                      selected={!!selected}
                      disabled={change.pending}
                      onSelect={() =>
                        selected ? cancel() : choose({ conversation: key })
                      }
                    />
                    {selected && confirm("restore")}
                  </li>
                )
              })}
            </ul>
            {!others.length && (
              <p className={styles.note}>No other branches yet.</p>
            )}
          </>
        )}
      </div>
    </section>
  )
}

function Draft({
  session,
  current,
}: {
  session: SessionId
  current: ConversationKey
}) {
  const [draft, setDraft] = usePageSlot(branchDraft, session)
  const [status, setStatus] = useState("")
  const field = useRef<HTMLTextAreaElement>(null)
  if (!draft) return null
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(draft.text)
      setStatus("Copied")
    } catch {
      field.current?.focus()
      field.current?.select()
      setStatus("Copy the selected text manually.")
    }
  }
  return (
    <div className={styles.draft}>
      <strong>Unsent draft · {draft.conversation}</strong>
      <p>
        {current === draft.conversation
          ? "Copy this text into the composer to send it."
          : "This draft belongs to a different branch."}{" "}
        Kept only on this page.
      </p>
      <Textarea
        aria-label="Unsent branch draft"
        className="min-w-0 pointer-coarse:text-base"
        ref={field}
        rows={5}
        value={draft.text}
        onChange={(event) => {
          setStatus("")
          setDraft({ ...draft, text: event.target.value })
        }}
      />
      <div className={styles.actions}>
        <span role="status">{status}</span>
        <Button
          size="sm"
          variant="outline"
          onClick={() => {
            if (window.confirm("Discard this unsent branch draft?"))
              setDraft(undefined)
          }}
        >
          Dismiss
        </Button>
        <Button size="sm" onClick={() => void copy()}>
          <CopyIcon aria-hidden="true" />
          Copy
        </Button>
      </div>
    </div>
  )
}
