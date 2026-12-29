import * as React from "react"

import { CheckIcon, FolderIcon } from "lucide-react"

import { Button } from "@/components/ui/button"
import { TitleTooltip } from "@/components/ui/tooltip"
import { formatFolderName } from "@/features/smith/app-shell-common"
import { dismissFromInbox, useInboxItems } from "@/features/smith/inbox-state"
import type { InboxItem } from "@/features/smith/inbox-model"
import { useSidebarMachines } from "@/features/smith/machines"
import { ProjectIcon } from "@/features/smith/project-icon"
import {
  AgentStatusIcon,
  AGENT_ROW_STYLE,
  SidebarAgentTime,
  useOrderedAgentSources,
  type SidebarAgentSource,
} from "@/features/smith/sidebar"
import { WindowPageFrame } from "@/features/smith/window-page-frame"
import type { WindowPageProps } from "@/features/smith/window-pages"
import { MachineProvider } from "@/lib/smith/machine-context"
import { cn } from "@/lib/utils"

/**
 * The inbox: the agents of all machines that need the user. It is a page of
 * the window (`window-pages.tsx`). The agents come from the agent sources of
 * the sidebar (`inbox-feed.tsx`); `inbox-model.ts` says which of them are in
 * the list.
 */
export function InboxPage({ shownMachineId }: WindowPageProps) {
  const machines = useSidebarMachines(shownMachineId)
  const items = useInboxItems()
  const sources = useOrderedAgentSources(machines)
  const listRef = React.useRef<HTMLDivElement>(null)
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
    if (!entry) return
    source?.agentActions.onAgentClick?.(entry, {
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
  /** Done for one row. The row leaves, so the focus goes to the next one. */
  const finish = (item: InboxItem) => {
    const rows = inboxRows(listRef.current)
    const index = rows.findIndex((row) => row.dataset.inboxItem === item.id)
    const next =
      rows[index + 1] ??
      rows[index - 1] ??
      listRef.current?.closest<HTMLElement>("[data-window-page]")
    next?.focus()
    void markDone([item])
  }

  const handleKey = (event: React.KeyboardEvent<HTMLElement>) => {
    if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return
    const rows = inboxRows(listRef.current)
    const current = rows.findIndex((row) =>
      row.parentElement?.contains(document.activeElement)
    )
    if (event.key === DONE_KEY) {
      const item = items.find(
        ({ id }) => id === rows[current]?.dataset.inboxItem
      )
      if (item?.group !== "done") return
      event.preventDefault()
      finish(item)
      return
    }
    // For the list only: the page uses these keys for the sidebar rows.
    const next = {
      ArrowDown: Math.min(current + 1, rows.length - 1),
      ArrowUp: current < 0 ? rows.length - 1 : Math.max(current - 1, 0),
      Home: 0,
      End: rows.length - 1,
    }[event.key]
    if (next === undefined) return
    event.preventDefault()
    rows[next]?.focus()
  }

  const row = (item: InboxItem) => (
    <InboxRow
      key={item.id}
      item={item}
      machineLabel={machineLabels.get(item.machineId)}
      onOpen={() => openAgent(item)}
      onDone={item.group === "done" ? () => finish(item) : undefined}
    />
  )
  return (
    <WindowPageFrame
      shownMachineId={shownMachineId}
      initialFocus={() => inboxRows(listRef.current)[0]}
      onKeyDown={handleKey}
      actions={
        done.length > 0 ? (
          <Button
            variant="ghost"
            size="sm"
            onClick={(event) => {
              event.currentTarget
                .closest<HTMLElement>("[data-window-page]")
                ?.focus()
              void markDone(done)
            }}
          >
            Mark all as done
          </Button>
        ) : null
      }
      className={cn(items.length === 0 && "flex min-h-full items-center")}
    >
      {items.length === 0 ? (
        <p className="flex-1 pb-12 text-center text-sm text-muted-foreground">
          Nothing needs you.
        </p>
      ) : (
        <div
          ref={listRef}
          className="flex flex-col gap-6"
          style={AGENT_ROW_STYLE.page as React.CSSProperties}
        >
          <InboxSection title="Waiting for you">
            {waiting.map(row)}
          </InboxSection>
          <InboxSection title="Done">{done.map(row)}</InboxSection>
        </div>
      )}
    </WindowPageFrame>
  )
}

/** Takes a finished agent out of the inbox. */
const DONE_KEY = "e"

function inboxRows(root: HTMLElement | null) {
  return Array.from(
    root?.querySelectorAll<HTMLElement>("[data-inbox-item]") ?? []
  )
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

function InboxSection({
  title,
  children,
}: {
  title: string
  children: Array<React.ReactNode>
}) {
  if (children.length === 0) return null
  return (
    <section aria-label={title}>
      <h2 className="pb-1 pl-(--agent-text-left) text-xs font-medium text-muted-foreground">
        {title}
      </h2>
      <ul>{children}</ul>
    </section>
  )
}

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
  onDone?: () => void
}) {
  const place = [formatFolderName(item.project), machineLabel]
    .filter(Boolean)
    .join(" · ")
  return (
    <li className="group/inbox relative">
      <button
        type="button"
        data-inbox-item={item.id}
        className={cn(
          "flex w-full min-w-0 flex-col gap-0.5 rounded-md py-2 pr-3 pl-(--agent-text-left) text-left text-sm outline-hidden group-hover/inbox:bg-accent/50 focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset",
          onDone && "pr-12"
        )}
        onClick={onOpen}
      >
        <AgentStatusIcon
          entry={{ needsInput: item.group === "waiting", unread: item.unread }}
        />
        <span className="max-w-full truncate font-medium">{item.title}</span>
        {item.text ? (
          <span className="line-clamp-2 text-[13px] text-muted-foreground">
            {item.text}
          </span>
        ) : null}
        <span className="flex max-w-full min-w-0 items-center gap-1 text-xs text-muted-foreground/80">
          <MachineProvider machineId={item.machineId}>
            {item.project ? (
              <ProjectIcon project={item.project} className="size-3" />
            ) : (
              <FolderIcon className="size-3 shrink-0" />
            )}
          </MachineProvider>
          {place ? <span className="truncate">{place}</span> : null}
          {place ? <span aria-hidden="true">·</span> : null}
          <SidebarAgentTime className="shrink-0" value={item.time} />
        </span>
      </button>
      {onDone ? (
        <TitleTooltip title="Done" kbd={DONE_KEY.toUpperCase()} side="left">
          <Button
            variant="ghost"
            size="icon"
            aria-label={`Done: ${item.title}`}
            className="absolute top-1/2 right-2 -translate-y-1/2 text-muted-foreground opacity-0 group-hover/inbox:opacity-100 group-has-focus-visible/inbox:opacity-100 active:not-aria-[haspopup]:-translate-y-1/2 [@media(hover:none)]:opacity-100"
            onClick={onDone}
          >
            <CheckIcon />
          </Button>
        </TitleTooltip>
      ) : null}
    </li>
  )
}
