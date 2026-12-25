import {
  type FacetSelf,
  PI_WORKSPACE,
  type WorkspaceId,
} from "@earendil-works/pi-roam/v1"
import {
  command,
  createPortal,
  pageHold,
  useCommand,
  useAction,
  useHeld,
  useLinks,
  usePageSlot,
  useSelection,
} from "@earendil-works/pi-roam/v1/web"
import { useCallback, useEffect, useRef, useState } from "react"
import { Button } from "../ui/button.tsx"
import {
  CircleCheckIcon,
  ChevronRightIcon,
  XIcon,
  SettingsIcon,
} from "../ui/icons.ts"
import { openNotificationSettings } from "../settings/open.ts"
import { smith } from "../plugin.ts"
import { browser, inApp, sound } from "./slots.ts"
import { chimeOnce, prepareSound } from "./sound.ts"
import { Desk, NotificationSessions } from "./sessions.ts"
import styles from "./notifications.module.css"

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

type Answer = { session: WorkspaceId; name: string; at: number }

function Notifications() {
  useDeskPresence()
  useCommand(settings, openNotificationSettings)
  const [app] = usePageSlot(inApp)
  const [desktop] = usePageSlot(browser)
  const [audible] = usePageSlot(sound)
  useEffect(() => (audible ? prepareSound() : undefined), [audible])
  return app || desktop || audible ? (
    <WatchAnswers app={app} desktop={desktop} audible={audible} />
  ) : null
}

function WatchAnswers({
  app,
  desktop,
  audible,
}: {
  app: boolean
  desktop: boolean
  audible: boolean
}) {
  const feed = useSelection(NotificationSessions, {
    workspace: PI_WORKSPACE,
    screen: NotificationSessions.name,
  })
  const rows = feed.kind === "ready" ? feed.rows : undefined
  const previous = useRef<Map<WorkspaceId, number> | undefined>(undefined)
  const [notices, setNotices] = useState<Answer[]>([])
  const dismiss = useCallback(
    (answer: Answer) =>
      setNotices((old) => old.filter((item) => item !== answer)),
    []
  )
  const links = useLinks()
  const system = useRef(new Set<Notification>())
  const [visible, setVisible] = useState(!document.hidden)

  useEffect(() => {
    const change = () => setVisible(!document.hidden)
    document.addEventListener("visibilitychange", change)
    return () => document.removeEventListener("visibilitychange", change)
  }, [])

  useEffect(() => {
    const open = system.current
    return () => {
      for (const notification of open) notification.close()
      open.clear()
    }
  }, [desktop])

  useEffect(() => {
    if (!rows) return
    const before = previous.current
    const next = new Map<WorkspaceId, number>()
    previous.current = next
    // The initial snapshot is history. A session arriving from outside the
    // first page must have a newer answer, not just an old one moving up.
    const newest = before ? Math.max(0, ...before.values()) : Infinity
    const received: Answer[] = []
    let news = false
    for (const row of rows) {
      const at = row.summary?.answeredAt
      if (typeof at !== "number") continue
      next.set(row.row, at)
      if (at <= (before?.get(row.row) ?? newest)) continue
      const answer = { session: row.row, name: row.name || "Smith", at }
      news = true
      // It just happened in front of the person.
      if (
        !document.hidden &&
        document.hasFocus() &&
        location.pathname.split("/").includes(answer.session)
      )
        continue
      if (
        desktop &&
        (document.hidden || !document.hasFocus()) &&
        window.Notification?.permission === "granted"
      ) {
        try {
          const notification = new Notification("Smith · Turn complete", {
            body: answer.name,
            tag: `${NotificationSessions.name}:${answer.session}`,
          })
          system.current.add(notification)
          notification.onclose = () => system.current.delete(notification)
          notification.onclick = () => {
            notification.close()
            window.focus()
            links.open({ kind: "workspace", workspace: answer.session })
          }
          notification.onerror = () => {
            system.current.delete(notification)
            if (app) setNotices((old) => [...old, answer].slice(-3))
          }
          continue
        } catch {
          // Some mobile browsers expose Notification but reject its constructor.
        }
      }
      if (app) received.push(answer)
    }
    // Someone looking at Smith sees it happen.
    if (news && audible && (document.hidden || !document.hasFocus()))
      void chimeOnce()
    if (received.length)
      setNotices((old) => [...old, ...received.toReversed()].slice(-3))
  }, [rows, app, desktop, audible, links])

  if (!app || !visible || notices.length === 0) return null
  return createPortal(
    <Notice notices={notices} dismiss={dismiss} />,
    document.body
  )
}

type Dismiss = (answer: Answer) => void

// Keep independent lifetimes, even for completions not currently on screen.
// Paging through them shouldn't restart a timer or take focus from a pane.
function Expiry({
  answer,
  dismiss,
  paused,
}: {
  answer: Answer
  dismiss: Dismiss
  paused: boolean
}) {
  useEffect(() => {
    if (paused) return
    const timer = setTimeout(() => dismiss(answer), 8000)
    return () => clearTimeout(timer)
  }, [dismiss, answer, paused])
  return null
}

// A single, stable set of controls, not a pile over the active pane. Allow
// browsing every remaining completion, including repeats from one agent.
function Notice({ notices, dismiss }: { notices: Answer[]; dismiss: Dismiss }) {
  const links = useLinks()
  const [selected, select] = useState<Answer>()
  const [hovered, hover] = useState(false)
  const [focused, focus] = useState(false)
  const previous = useRef<HTMLElement | null>(null)
  const dismissButton = useRef<HTMLButtonElement>(null)
  const index = selected ? Math.max(0, notices.indexOf(selected)) : 0
  const answer = notices[index]!
  const count = notices.length
  function close() {
    if (count === 1 && focused) previous.current?.focus({ preventScroll: true })
    dismiss(answer)
  }
  return (
    <div
      data-smith-ui=""
      className={styles.notice}
      data-smith-turn-notice=""
      role="group"
      aria-label="Turn notifications"
      onPointerEnter={(event) => {
        if (event.pointerType === "mouse") hover(true)
      }}
      onPointerLeave={() => hover(false)}
      onFocusCapture={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget))
          previous.current =
            event.relatedTarget instanceof HTMLElement
              ? event.relatedTarget
              : null
        focus(true)
      }}
      onBlurCapture={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget)) focus(false)
      }}
      onKeyDown={(event) => {
        if (event.key === "Escape") {
          event.stopPropagation()
          // The pager disappears as two notifications become one.
          if (count === 2) dismissButton.current?.focus({ preventScroll: true })
          close()
        }
      }}
    >
      {notices.map((item) => (
        <Expiry
          key={`${item.session}:${item.at}`}
          answer={item}
          dismiss={dismiss}
          paused={focused || hovered}
        />
      ))}
      <Button
        variant="ghost"
        className={styles.open}
        type="button"
        title={answer.name}
        onClick={() => {
          dismiss(answer)
          links.open({ kind: "workspace", workspace: answer.session })
        }}
      >
        <CircleCheckIcon className="size-4 text-success" aria-hidden="true" />
        <span className={styles.message} aria-live="polite" aria-atomic="true">
          <span className="text-sm font-medium text-foreground">
            {count === 1 ? (
              "Turn complete"
            ) : (
              <>
                {count} <span className={styles.turns}>turns </span>complete
              </>
            )}
          </span>
          <span
            className="truncate text-xs font-normal text-muted-foreground"
            dir="auto"
          >
            {answer.name}
          </span>
        </span>
      </Button>
      {count > 1 && (
        <Button
          variant="ghost"
          size="sm"
          className="gap-1 px-1.5 text-xs tabular-nums"
          type="button"
          aria-label={`Next notification, ${index + 1} of ${count}`}
          title="Next notification"
          onClick={() => select(notices[(index + 1) % count])}
        >
          {index + 1}/{count}
          <ChevronRightIcon aria-hidden="true" />
        </Button>
      )}
      <Button
        variant="ghost"
        size="icon"
        className="me-1"
        type="button"
        ref={dismissButton}
        aria-label="Dismiss notification"
        onClick={close}
      >
        <XIcon aria-hidden="true" />
      </Button>
    </div>
  )
}

// An open or focused tab isn't evidence that the owner is at the desk. Record
// trusted input on a desktop and coalesce it to at most one call per 30s.
function useDeskPresence() {
  const hold = useHeld(Desk, {}, [] as const)
  const held = hold.kind === "ready" ? hold.held : undefined
  const { overlap } = useAction(held)
  useEffect(() => {
    if (!held || !matchMedia("(pointer: fine)").matches) return
    let last = -Infinity
    let pending: ReturnType<typeof setTimeout> | undefined
    let at = 0
    function report() {
      pending = undefined
      last = performance.now()
      const age = Math.floor(last - at)
      if (held && age < 600000)
        void overlap((ctx) => held.plain.input({ age }, ctx))
    }
    function input(e: Event) {
      if (!e.isTrusted || document.hidden) return
      at = performance.now()
      if (pending !== undefined) return
      if (at - last >= 30000) report()
      else pending = setTimeout(report, 30000 - (at - last))
    }
    const types = ["keydown", "pointerdown", "wheel"]
    for (const type of types)
      window.addEventListener(type, input, { capture: true, passive: true })
    return () => {
      clearTimeout(pending)
      for (const type of types) window.removeEventListener(type, input, true)
    }
  }, [held, overlap])
}
