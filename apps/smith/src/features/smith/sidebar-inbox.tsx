import * as React from "react"

import { CheckIcon, FolderIcon, InboxIcon } from "lucide-react"

import { Button } from "@/components/ui/button"
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover"
import { useSidebar } from "@/components/ui/sidebar"
import { TitleTooltip } from "@/components/ui/tooltip"
import { formatFolderName } from "@/features/smith/app-shell-common"
import {
  appShortcut,
  formatShortcutLabel,
} from "@/features/smith/keyboard-shortcuts"
import type { MachineInfo } from "@/features/smith/machine-store"
import { ProjectIcon } from "@/features/smith/project-icon"
import {
  AgentStatusIcon,
  agentTreeStyle,
  SidebarAgentTime,
  SidebarRowButton,
  useOrderedAgentSources,
  type SidebarAgentSource,
} from "@/features/smith/sidebar"
import {
  inboxCountLabel,
  inboxLabel,
  type InboxItem,
} from "@/features/smith/sidebar-inbox-model"
import {
  dismissFromInbox,
  setInboxOpen,
  updateInbox,
  useInboxCount,
  useInboxItems,
  useInboxOpen,
} from "@/features/smith/sidebar-inbox-state"
import { MachineProvider } from "@/lib/smith/machine-context"
import { stripTooltips } from "@/features/smith/sidebar-strip-tooltips"
import { cn } from "@/lib/utils"

/**
 * The inbox: the agents of all machines that need the user, behind one
 * button. It is window UI, as the sidebar: the window draws the button into
 * the header of the open sidebar and into the icon strip. The agents come
 * from the agent sources of the sidebar; `sidebar-inbox-model.ts` says
 * which of them are in the list.
 */

/**
 * Keeps the inbox current. It draws nothing, so a change of an agent draws
 * only the parts of the inbox that show it. The agents of a machine that is
 * not online are out: the state can be old, and the user cannot act there.
 */
export function InboxFeed({ machines }: { machines: Array<MachineInfo> }) {
  const sources = useOrderedAgentSources(machines)
  React.useEffect(() => {
    const offline = new Set(
      machines.flatMap((machine) =>
        machine.state === "online" ? [] : [machine.id]
      )
    )
    const online = sources.filter((source) => !offline.has(source.machineId))
    let scheduled = false
    let stopped = false
    // One update after all changes of a commit: when the page opens another
    // agent, the shown agent and the read states change one after the other.
    const update = () => {
      if (scheduled) return
      scheduled = true
      queueMicrotask(() => {
        scheduled = false
        if (stopped) return
        updateInbox(
          online.map((source) => ({
            machineId: source.machineId,
            entriesByKey: source.store.state.allEntriesByKey,
            activeAgent: source.activeAgentStore.state,
          }))
        )
      })
    }
    const subscriptions = online.flatMap((source) => [
      source.store.subscribe(update),
      source.activeAgentStore.subscribe(update),
    ])
    update()
    return () => {
      stopped = true
      for (const subscription of subscriptions) subscription.unsubscribe()
    }
  }, [machines, sources])
  return null
}

/**
 * The inbox button with its list. `shown` is false for the button that the
 * sidebar hides now (the header or the icon strip): the list is at the
 * other one.
 */
export function InboxButton({
  machines,
  shown,
  iconOnly = false,
}: {
  machines: Array<MachineInfo>
  shown: boolean
  /** The button of the icon strip. */
  iconOnly?: boolean
}) {
  const { isMobile } = useSidebar()
  const open = useInboxOpen() && shown
  const count = useInboxCount()
  const buttonRef = React.useRef<HTMLButtonElement>(null)
  return (
    <Popover open={open} onOpenChange={setInboxOpen}>
      <TitleTooltip
        title="Inbox"
        side="right"
        kbd={formatShortcutLabel(appShortcut("I"))}
        openWhen={(trigger) => !trigger.hasAttribute("data-popup-open")}
        group={iconOnly ? stripTooltips : undefined}
      >
        <PopoverTrigger
          render={
            iconOnly ? (
              <Button
                ref={buttonRef}
                variant="ghost"
                size="icon"
                aria-label={inboxLabel(count)}
                className="relative hover:bg-sidebar-accent/50 hover:text-sidebar-accent-foreground aria-expanded:bg-sidebar-accent"
              />
            ) : (
              <SidebarRowButton
                ref={buttonRef}
                aria-label={inboxLabel(count)}
              />
            )
          }
        >
          <InboxIcon />
          {iconOnly ? null : "Inbox"}
          {count > 0 ? (
            <span
              aria-hidden="true"
              data-inbox-count
              className={cn(
                "pointer-events-none flex items-center justify-center rounded-full bg-primary px-1 leading-none font-semibold text-primary-foreground tabular-nums",
                iconOnly
                  ? "absolute top-0 right-0 h-3.5 min-w-3.5 text-[9px] ring-2 ring-sidebar"
                  : "ml-auto h-4 min-w-4 text-[10px]"
              )}
            >
              {inboxCountLabel(count)}
            </span>
          ) : null}
        </PopoverTrigger>
      </TitleTooltip>
      <InboxContent
        machines={machines}
        side={isMobile ? "bottom" : "right"}
        focusAfter={() => buttonRef.current}
      />
    </Popover>
  )
}

/**
 * The inbox while no button shows it: the setting "Collapsed sidebar" is
 * "Hidden" and the sidebar is closed. The shortcut and the command palette
 * open it at the sidebar button in the corner of the window.
 */
export function CornerInbox({
  machines,
  anchor,
}: {
  machines: Array<MachineInfo>
  anchor: React.RefObject<HTMLElement | null>
}) {
  return (
    <Popover open={useInboxOpen()} onOpenChange={setInboxOpen}>
      <InboxContent
        machines={machines}
        anchor={anchor}
        focusAfter={() => anchor.current}
      />
    </Popover>
  )
}

function InboxContent({
  machines,
  side = "bottom",
  anchor,
  focusAfter,
}: {
  machines: Array<MachineInfo>
  side?: "bottom" | "right"
  anchor?: React.RefObject<HTMLElement | null>
  /** The element that gets the focus when the list closes. */
  focusAfter: () => HTMLElement | null
}) {
  const popupRef = React.useRef<HTMLDivElement>(null)
  // An agent that opens takes the focus itself.
  const openingAgentRef = React.useRef(false)
  return (
    <PopoverContent
      ref={popupRef}
      side={side}
      align="start"
      anchor={anchor}
      collisionPadding={8}
      aria-label="Inbox"
      initialFocus={() => {
        openingAgentRef.current = false
        return inboxRows(popupRef.current)[0] ?? popupRef.current
      }}
      finalFocus={() => (openingAgentRef.current ? false : focusAfter())}
      onKeyDown={handleInboxKey}
      className="max-h-[min(36rem,var(--available-height))] w-[min(24rem,var(--available-width))] gap-1 bg-sidebar p-1.5 text-sidebar-foreground"
    >
      <InboxList
        machines={machines}
        onOpenAgent={() => {
          openingAgentRef.current = true
        }}
      />
    </PopoverContent>
  )
}

function inboxRows(root: HTMLElement | null | undefined) {
  return Array.from(
    root?.querySelectorAll<HTMLElement>("[data-inbox-item]") ?? []
  )
}

/** The position of the row that has the focus, or -1. */
function focusedRowIndex(rows: Array<HTMLElement>) {
  return rows.findIndex((row) =>
    row.parentElement?.contains(document.activeElement)
  )
}

/**
 * The arrow keys, Home, End and Escape are for the list only: the page uses
 * the same keys for the sidebar rows and to stop the shown agent.
 */
function handleInboxKey(event: React.KeyboardEvent<HTMLElement>) {
  if (event.key === "Escape") {
    event.preventDefault()
    event.stopPropagation()
    setInboxOpen(false)
    return
  }
  const rows = inboxRows(event.currentTarget)
  const current = focusedRowIndex(rows)
  const next = {
    ArrowDown: Math.min(current + 1, rows.length - 1),
    ArrowUp: current < 0 ? rows.length - 1 : Math.max(current - 1, 0),
    Home: 0,
    End: rows.length - 1,
  }[event.key]
  if (next === undefined || event.altKey || event.ctrlKey || event.metaKey)
    return
  event.preventDefault()
  event.stopPropagation()
  rows[next]?.focus()
}

/** The live entries of some items, for the actions of their machine. */
function itemEntries(
  source: SidebarAgentSource | undefined,
  items: ReadonlyArray<InboxItem>
) {
  return items.flatMap((item) => {
    const entry =
      item.machineId === source?.machineId
        ? source.store.state.allEntriesByKey.get(item.agentKey)
        : undefined
    return entry ? [entry] : []
  })
}

function InboxList({
  machines,
  onOpenAgent,
}: {
  machines: Array<MachineInfo>
  onOpenAgent: () => void
}) {
  const { isMobile, setOpenMobile } = useSidebar()
  const items = useInboxItems()
  const sources = useOrderedAgentSources(machines)
  const waiting = items.filter((item) => item.group === "waiting")
  const done = items.filter((item) => item.group === "done")
  const machineLabels = new Map(
    machines.length > 1
      ? machines.map((machine) => [machine.id, machine.label])
      : []
  )

  const openAgent = (item: InboxItem) => {
    const source = sources.find((entry) => entry.machineId === item.machineId)
    const [entry] = itemEntries(source, [item])
    if (!source || !entry) return
    onOpenAgent()
    setInboxOpen(false)
    if (isMobile) setOpenMobile(false)
    source.agentActions.onAgentClick?.(entry, {
      multiSelectKey: false,
      shiftKey: false,
    })
  }
  const markDone = (doneItems: ReadonlyArray<InboxItem>) =>
    dismissFromInbox(new Set(doneItems.map((item) => item.id)), async () => {
      const unread = doneItems.filter((item) => item.unread)
      const results = await Promise.all(
        sources.map(async (source) => {
          const entries = itemEntries(source, unread)
          if (entries.length === 0) return true
          return (
            source.projectActions.onMarkAgentsRead?.(entries, {
              quiet: true,
            }) ?? false
          )
        })
      )
      return results.every(Boolean)
    })
  const row = (item: InboxItem) => (
    <InboxRow
      key={item.id}
      item={item}
      machineLabel={machineLabels.get(item.machineId)}
      onOpen={() => openAgent(item)}
      onDone={
        item.group === "done"
          ? (button) => {
              // The row leaves with the focus: go to the next one.
              const list = button.closest<HTMLElement>("[data-inbox-list]")
              const rows = inboxRows(list)
              const index = focusedRowIndex(rows)
              ;(rows[index + 1] ?? rows[index - 1] ?? list)?.focus()
              void markDone([item])
            }
          : undefined
      }
    />
  )

  if (items.length === 0)
    return (
      <p className="px-2 py-6 text-center text-sidebar-foreground/60">
        Nothing needs you.
      </p>
    )
  return (
    <div
      data-inbox-list
      tabIndex={-1}
      className="no-scrollbar min-h-0 overflow-y-auto outline-none"
    >
      {waiting.length > 0 ? (
        <section aria-label="Waiting for you">
          <InboxHeading>Waiting for you</InboxHeading>
          <ul>{waiting.map(row)}</ul>
        </section>
      ) : null}
      {done.length > 0 ? (
        <section aria-label="Done" className={cn(waiting.length > 0 && "mt-1")}>
          <InboxHeading>
            Done
            <Button
              variant="ghost"
              size="sm"
              className="h-6 px-2 text-xs font-normal text-sidebar-foreground/70 hover:bg-sidebar-accent/50 hover:text-sidebar-accent-foreground"
              onClick={(event) => {
                event.currentTarget
                  .closest<HTMLElement>("[data-inbox-list]")
                  ?.focus()
                void markDone(done)
              }}
            >
              Mark all as done
            </Button>
          </InboxHeading>
          <ul>{done.map(row)}</ul>
        </section>
      ) : null}
    </div>
  )
}

function InboxHeading({ children }: { children: React.ReactNode }) {
  return (
    <div className="flex h-(--sidebar-item-size) items-center justify-between gap-2 pr-0.5 pl-(--sidebar-item-pad) text-xs font-medium text-sidebar-foreground/70">
      {children}
    </div>
  )
}

/** An agent in the inbox, with the measures of an agent row. */
function InboxRow({
  item,
  machineLabel,
  onOpen,
  onDone,
}: {
  item: InboxItem
  /** The machine of the agent, when there is more than one. */
  machineLabel?: string
  onOpen: () => void
  onDone?: (button: HTMLElement) => void
}) {
  const place = [formatFolderName(item.project), machineLabel]
    .filter(Boolean)
    .join(" · ")
  return (
    <li
      className="group/inbox relative"
      style={agentTreeStyle(0) as React.CSSProperties}
    >
      <button
        type="button"
        data-inbox-item
        aria-current={item.open || undefined}
        className={cn(
          "flex w-full min-w-0 flex-col gap-0.5 rounded-md py-2 pr-(--sidebar-item-pad) pl-(--agent-text-left) text-left text-sm outline-hidden group-hover/inbox:bg-sidebar-accent/50 focus-visible:ring-2 focus-visible:ring-sidebar-ring focus-visible:ring-inset",
          item.open && "bg-sidebar-accent text-sidebar-accent-foreground"
        )}
        onClick={onOpen}
      >
        <AgentStatusIcon
          entry={{ needsInput: item.group === "waiting", unread: item.unread }}
        />
        <span className="flex min-w-0 items-center gap-2">
          <span className="min-w-0 flex-1 truncate font-medium">
            {item.title}
          </span>
          <span className="shrink-0 text-[11px] text-sidebar-foreground/50">
            {item.open ? "Open" : <SidebarAgentTime value={item.time} />}
          </span>
        </span>
        {/* The Done button is over the end of these lines. */}
        {item.text ? (
          <span
            className={cn(
              "truncate text-xs text-sidebar-foreground/70",
              onDone && "mr-7"
            )}
          >
            {item.text}
          </span>
        ) : null}
        {place ? (
          <span
            className={cn(
              "flex min-w-0 items-center gap-1 text-[11px] text-sidebar-foreground/50",
              onDone && "mr-7"
            )}
          >
            <MachineProvider machineId={item.machineId}>
              {item.project ? (
                <ProjectIcon project={item.project} className="size-3" />
              ) : (
                <FolderIcon className="size-3 shrink-0" />
              )}
            </MachineProvider>
            <span className="truncate">{place}</span>
          </span>
        ) : null}
      </button>
      {onDone ? (
        <TitleTooltip title="Done" side="right">
          <Button
            variant="ghost"
            size="icon-sm"
            aria-label={`Done: ${item.title}`}
            className="absolute right-1 bottom-1.5 text-sidebar-foreground/70 opacity-0 group-hover/inbox:opacity-100 group-has-focus-visible/inbox:opacity-100 hover:bg-sidebar-accent hover:text-sidebar-accent-foreground [@media(hover:none)]:size-9 [@media(hover:none)]:opacity-100"
            onClick={(event) => onDone(event.currentTarget)}
          >
            <CheckIcon />
          </Button>
        </TitleTooltip>
      ) : null}
    </li>
  )
}
