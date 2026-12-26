import {
  type Context,
  type FacetSelf,
  PI_WORKSPACE,
  RequestInbox,
  type SessionId,
  sessionOf,
  type WorkspaceId,
} from "@earendil-works/pi-roam/v1"
import type { ConversationKey } from "@earendil-works/pi-roam/v1/harness"
import { ReadAt } from "@earendil-works/pi-roam/v1/sessions"
import {
  command,
  pageHold,
  useAction,
  useCommand,
  useHeld,
  useLinks,
  usePageSlot,
  usePageView,
  useSelection,
} from "@earendil-works/pi-roam/v1/web"
import { useCallback, useEffect, useEffectEvent, useRef } from "react"
import { smith } from "../plugin.ts"
import { Ask } from "../questions/contract.ts"
import { openNotificationSettings } from "../settings/open.ts"
import { SettingsIcon } from "../ui/icons.ts"
import { toast, Toaster } from "../ui/toast.tsx"
import { useDeskPresence } from "./desk.ts"
import { NotificationSessions, Waiting } from "./sessions.ts"
import { browser, inApp, sound } from "./slots.ts"
import { chimeOnce, prepareSound } from "./sound.ts"
import { DocumentTitle } from "./title.tsx"
import { Turns } from "./turns.ts"
import { openMessage, sessionOfPath, tagOf, words } from "./words.ts"

const labels = smith.messages(
  { en: { settings: "Notification settings…" } },
  "notifications"
)
const settings = {
  id: smith.id("notification-settings"),
  title: labels.message("settings"),
  icon: SettingsIcon,
}

export function registerNotifications(self: FacetSelf) {
  command(self, settings)
  pageHold(self, Notifications)
  return labels.translations
}

function Notifications() {
  useDeskPresence()
  useCommand(settings, openNotificationSettings)
  usePushClicks()
  const [audible] = usePageSlot(sound)
  useEffect(() => (audible ? prepareSound() : undefined), [audible])
  return (
    <>
      <DocumentTitle />
      <Toaster />
      <Watch />
    </>
  )
}

/** A press on a push opens its agent here, without loading the page again. */
function usePushClicks() {
  const links = useLinks()
  const open = useEffectEvent((event: MessageEvent) => {
    const data = event.data as { type?: unknown; path?: unknown } | null
    const session =
      data?.type === openMessage ? sessionOfPath(data.path) : undefined
    if (session)
      links.open({ kind: "workspace", workspace: session as WorkspaceId })
  })
  useEffect(() => {
    const worker = navigator.serviceWorker as ServiceWorkerContainer | undefined
    const listen = (event: MessageEvent) => open(event)
    worker?.addEventListener("message", listen)
    return () => worker?.removeEventListener("message", listen)
  }, [])
}

const inFront = () => !document.hidden && document.hasFocus()
type News = {
  /** One per agent and kind: a newer one takes its place. */
  tag: string
  kind: keyof typeof words
  session: SessionId
  name: string
  /** Seen already. By another screen, or by this one while it shows it. */
  read?: boolean
}

function Watch() {
  const [app] = usePageSlot(inApp)
  const [desktop] = usePageSlot(browser)
  const [audible] = usePageSlot(sound)
  const links = useLinks()
  const page = usePageView()
  const shown = page.kind === "app" ? page.target?.workspace : undefined
  const system = useRef(new Map<string, Notification>())

  const forget = useCallback((tag: string) => {
    toast.dismiss(tag)
    system.current.get(tag)?.close()
    system.current.delete(tag)
  }, [])
  useEffect(() => {
    const open = system.current
    return () => {
      for (const notification of open.values()) notification.close()
      open.clear()
    }
  }, [])

  const tell = useEffectEvent(({ tag, kind, session, name, read }: News) => {
    const front = inFront()
    const here = shown === session
    // It happened in front of the person.
    if (here ? front : read) return
    const { title, tone } = words[kind]
    const open = () => {
      forget(tag)
      links.open({ kind: "workspace", workspace: session })
    }
    if (!front && audible) void chimeOnce()
    if (
      !front &&
      desktop &&
      window.Notification?.permission === "granted" &&
      systemNotice(tag, title, name, open)
    )
      return
    // The conversation that is open says it itself once the person is back.
    if (app && !here)
      toast[tone](title, {
        id: tag,
        description: name,
        onOpen: open,
        timeout: kind === "finished" ? 5000 : 10_000,
      })
  })
  function systemNotice(
    tag: string,
    title: string,
    body: string,
    open: () => void
  ) {
    try {
      const notification = new Notification(`Smith · ${title}`, { body, tag })
      system.current.set(tag, notification)
      notification.onclick = () => {
        window.focus()
        open()
      }
      return true
    } catch {
      // Some mobile browsers expose Notification but reject its constructor.
      return false
    }
  }

  // Who opens an agent has seen what is said about it, also on the phone.
  useEffect(() => {
    if (shown === undefined) return
    const seen = () => {
      if (!inFront()) return
      for (const kind of ["turn", "ask"] as const) {
        const tag = tagOf(kind, shown)
        if (kind === "turn") forget(tag)
        void closePushed(tag)
      }
    }
    seen()
    window.addEventListener("focus", seen)
    return () => window.removeEventListener("focus", seen)
  }, [shown, forget])

  const names = useRef(new Map<string, string>())
  useTurns(tell, forget, names.current)
  useQuestions(tell, forget, names.current)
  return null
}

async function closePushed(tag: string) {
  if (window.Notification?.permission !== "granted") return
  const worker = await navigator.serviceWorker?.getRegistration("/")
  for (const each of (await worker?.getNotifications({ tag })) ?? [])
    each.close()
}

type Tell = (news: News) => void
type Forget = (tag: string) => void

function useTurns(tell: Tell, forget: Forget, names: Map<string, string>) {
  const feed = useSelection(NotificationSessions, {
    workspace: PI_WORKSPACE,
    screen: NotificationSessions.name,
  })
  const rows = feed.kind === "ready" ? feed.rows : undefined
  type Row = NonNullable<typeof rows>[number]
  const hold = useHeld(Waiting, {}, [] as const)
  const held = hold.kind === "ready" ? hold.held : undefined
  const { overlap } = useAction(held)
  const waiting = useEffectEvent(async (row: Row) => {
    const main = row.summary?.main
    if (!held || typeof main !== "string") return false
    const answer = await overlap((ctx: Context) =>
      held.plain.ask(
        { session: sessionOf(row.row), conversation: main as ConversationKey },
        ctx
      )
    )
    return answer.kind === "done" && answer.value
  })
  const said = useEffectEvent(tell)
  const read = (row: Row) => Number(row.marks[ReadAt.name] ?? 0)
  const turns = useRef<Turns<Row>>(undefined)
  useEffect(() => {
    const own = new Turns<Row>({
      waiting: (row) => waiting(row),
      tell: ({ row, outcome, at }) => {
        said({
          read: outcome === "finished" && read(row) >= at,
          tag: tagOf("turn", row.row),
          kind: outcome,
          session: sessionOf(row.row),
          name: row.name || "Agent",
        })
      },
    })
    turns.current = own
    return () => own.end()
  }, [])
  const attention = useRef(new Map<string, number>())
  useEffect(() => {
    if (!rows) return
    for (const row of rows) {
      names.set(row.row, row.name)
      const at = read(row)
      const before = attention.current.get(row.row)
      attention.current.set(row.row, at)
      if (before !== undefined && at > before) forget(tagOf("turn", row.row))
    }
    turns.current?.take(rows)
  }, [rows, forget, names])
}

/** A question of an agent, which waits for its answer. */
function useQuestions(tell: Tell, forget: Forget, names: Map<string, string>) {
  const hold = useHeld(RequestInbox, {}, ["revision"])
  const held = hold.kind === "ready" ? hold.held : undefined
  const revision = held?.data.revision
  const { overlap } = useAction(held)
  const known = useRef<Map<string, string>>(undefined)
  const said = useEffectEvent(tell)
  useEffect(() => {
    if (!held) return
    let stale = false
    void overlap((ctx) => held.plain.actionablePage({ limit: 32 }, ctx)).then(
      (result) => {
        if (stale || result.kind !== "done") return
        const before = known.current
        const now = new Map<string, string>()
        for (const row of result.value.rows) {
          const session = row.conversation?.session
          if (row.type !== Ask.name || !row.canAnswer || !session) continue
          const tag = tagOf("ask", session)
          now.set(row.request, tag)
          if (before && !before.has(row.request))
            said({
              tag,
              kind: "question",
              session,
              name: names.get(session) || "Agent",
            })
        }
        known.current = now
        const open = new Set(now.values())
        for (const tag of before?.values() ?? [])
          if (!open.has(tag)) forget(tag)
      }
    )
    return () => {
      stale = true
    }
  }, [held, revision, overlap, forget, names])
}
