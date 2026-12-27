import { StatusGlyph } from "./status.tsx"
import { createContext, useContext, type ReactNode } from "react"
import {
  NO_TIME,
  type SessionId,
  type WorkspaceId,
} from "@earendil-works/pi-roam/v1"
import type { SubagentRow } from "@earendil-works/pi-roam/v1/sessions"
import {
  createPortal,
  useLinks,
  usePageView,
  useRegistry,
} from "@earendil-works/pi-roam/v1/web"
import { useSessionAgent } from "@earendil-works/pi-roam/v1/web/sessions"
import { SubagentPane } from "@earendil-works/pi-roam/v1/web/subagents"
import { SessionParts } from "@earendil-works/pi-roam/v1/web/transcript"
import styles from "./rail.module.css"

// Read the current address once per rail, not once per background session.
const Focus = createContext<
  { workspace: WorkspaceId; piece: readonly string[] } | undefined
>(undefined)
export function SubagentFocus({ children }: { children: ReactNode }) {
  const page = usePageView()
  const value =
    page.kind === "app" && page.target
      ? { workspace: page.target.workspace, piece: page.piece }
      : undefined
  return <Focus.Provider value={value}>{children}</Focus.Provider>
}

// AgentKind.subagents is a live, read-gated server list, not a conversation
// feed. Reading a background session's registry never starts its worker.
// It names a session's children but doesn't expose deeper parentage.
export function Subagents({
  session,
  host,
  name,
}: {
  session: SessionId
  host: Element
  name: string
}) {
  const agent = useSessionAgent(session, ["subagents"])
  const rows =
    agent.kind === "ready" ? agent.held.data.subagents.rows : undefined
  if (!rows?.length) return null
  return createPortal(
    <Children session={session} rows={rows} name={name} />,
    host
  )
}
function Children({
  session,
  rows,
  name,
}: {
  session: SessionId
  rows: readonly SubagentRow[]
  name: string
}) {
  const links = useLinks()
  const page = useContext(Focus)
  const parts = useRegistry(SessionParts)
  const pane = parts?.find(
    (p) => p.slot === "side" && p.part === SubagentPane.part
  )
  if (pane?.slot !== "side") return null
  const current = page?.workspace === session ? page.piece : undefined
  return (
    <ul
      data-smith-ui=""
      className={styles.children}
      aria-label={`Subagents of ${name}`}
      data-smith-subagents={session}
    >
      {rows.map((row) => {
        // The rail lives outside the session's OpenConversationProvider. Let the
        // coding app focus (or open) its native tab, not a second transcript.
        const piece = ["~side", pane.part, ...pane.pieceOf(row.conversation)]
        const selected =
          current &&
          ((piece.length === current.length &&
            piece.every((s, i) => s === current[i])) ||
            (current[0] === "~c" &&
              current[1] === row.conversation &&
              current[2] === "~entry"))
        const status = activity(row)
        return (
          <li key={row.conversation}>
            <a
              href={links.href(
                { kind: "workspace", workspace: session },
                { kind: "piece", piece }
              )}
              className="flex min-h-9 items-center gap-1 rounded-md ps-1 pe-2 text-sm font-medium text-sidebar-foreground no-underline hover:bg-sidebar-accent/50 aria-current:bg-sidebar-accent"
              data-smith-subagent={row.conversation}
              aria-current={selected ? "page" : undefined}
              title={`${row.name} · ${status.label}`}
            >
              <span
                className="inline-flex size-4 shrink-0 items-center justify-center text-primary"
                data-state={status.dot}
                aria-hidden="true"
              >
                <StatusGlyph status={status.dot} />
              </span>
              <span className="min-w-0 flex-1 truncate" dir="auto">
                {row.name}
              </span>
              <small className="text-[11px] font-normal text-sidebar-foreground/50">
                {status.label}
              </small>
            </a>
          </li>
        )
      })}
    </ul>
  )
}
function activity({ run, lastActivityAt }: SubagentRow) {
  switch (run.kind) {
    case "busy":
      return { dot: "working", label: "Working" }
    case "failed":
      return { dot: "failed", label: "Failed" }
    case "stopped":
      return { dot: "stopped", label: "Stopped" }
    case "idle":
      return lastActivityAt === NO_TIME
        ? { dot: "working", label: "Starting" }
        : { dot: "idle", label: "Idle" }
  }
}
