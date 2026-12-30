import * as React from "react"

import { CheckIcon, FolderIcon } from "lucide-react"

import { Button } from "@/components/ui/button"
import {
  Command,
  CommandDialog,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
} from "@/components/ui/command"
import {
  Drawer,
  DrawerContent,
  DrawerDescription,
  DrawerTitle,
} from "@/components/ui/drawer"
import { Kbd } from "@/components/ui/kbd"
import { TitleTooltip } from "@/components/ui/tooltip"
import { formatFolderName } from "@/features/smith/app-shell-common"
import type { InboxItem } from "@/features/smith/inbox-model"
import { dismissFromInbox, useInboxItems } from "@/features/smith/inbox-state"
import {
  appShortcut,
  formatShortcutLabel,
  matchesShortcutEvent,
} from "@/features/smith/keyboard-shortcuts"
import { useSidebarMachines } from "@/features/smith/machines"
import { ProjectIcon } from "@/features/smith/project-icon"
import {
  AgentStatusIcon,
  SidebarAgentTime,
  useOrderedAgentSources,
  type SidebarAgentSource,
} from "@/features/smith/sidebar"
import { useIsMobile } from "@/hooks/use-mobile"
import { LOCAL_MACHINE_ID } from "@/lib/smith/machine"
import { MachineProvider } from "@/lib/smith/machine-context"
import { cn } from "@/lib/utils"

/**
 * The inbox, in a palette (on the phone, a sheet): the agents of all
 * machines that need the user. Enter opens one, and it leaves the list, so
 * the shortcut and Enter go from each agent to the next one.
 *
 * The agents come from the agent sources of the sidebar (`inbox-feed.tsx`);
 * `inbox-model.ts` says which of them are in the list.
 */

const INBOX_SHORTCUT = appShortcut("I")
/** Takes a finished agent out of the inbox. */
const DONE_SHORTCUT = appShortcut("E")
const ALL_DONE = "all-done"

type PaletteProps = {
  open: boolean
  onOpenChange: (open: boolean) => void
  /** The machine of the shell behind it. */
  shownMachineId: string
}

export function InboxPalette({
  open,
  onOpenChange,
  shownMachineId,
}: PaletteProps) {
  const isMobile = useIsMobile()
  const inputRef = React.useRef<HTMLInputElement>(null)
  const title = "Inbox"
  const description = "The agents that need you."
  const panel = (
    <Panel
      shownMachineId={shownMachineId}
      close={() => onOpenChange(false)}
      inputRef={inputRef}
      isMobile={isMobile}
    />
  )
  if (isMobile)
    return (
      <Drawer open={open} onOpenChange={onOpenChange} autoFocus={false}>
        <DrawerContent className="overflow-hidden">
          <DrawerTitle className="sr-only">{title}</DrawerTitle>
          <DrawerDescription className="sr-only">
            {description}
          </DrawerDescription>
          <div className="flex min-h-0 flex-col px-2 pt-2 pb-2">{panel}</div>
        </DrawerContent>
      </Drawer>
    )
  return (
    <CommandDialog
      open={open}
      onOpenChange={onOpenChange}
      title={title}
      description={description}
      // It hangs from its top, so the first row stays in place when the list
      // gets shorter.
      className="max-md:top-[12vh] max-md:translate-y-0 sm:max-w-xl"
      initialFocus={inputRef}
    >
      {panel}
    </CommandDialog>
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
        ? source.store.state.entriesByKey.get(item.agentKey)
        : undefined
    return entry ? [entry] : []
  })
}

function rowValue(item: InboxItem) {
  return encodeURIComponent(item.id)
}

function Panel({
  shownMachineId,
  close,
  inputRef,
  isMobile,
}: Pick<PaletteProps, "shownMachineId"> & {
  close: () => void
  inputRef: React.RefObject<HTMLInputElement | null>
  isMobile: boolean
}) {
  const machines = useSidebarMachines(shownMachineId)
  const sources = useOrderedAgentSources(machines)
  const items = useInboxItems()
  const [query, setQuery] = React.useState("")
  const [active, setActive] = React.useState("")

  const machineLabel = (id: string) =>
    id === LOCAL_MACHINE_ID
      ? undefined
      : machines.find((machine) => machine.id === id)?.label
  const placeOf = (item: InboxItem) =>
    [formatFolderName(item.project), machineLabel(item.machineId)]
      .filter(Boolean)
      .join(" · ")
  const words = query.toLowerCase().split(/\s+/).filter(Boolean)
  const shown = items.filter((item) => {
    const text = `${item.title} ${item.text} ${placeOf(item)}`.toLowerCase()
    return words.every((word) => text.includes(word))
  })
  const waiting = shown.filter((item) => item.group === "waiting")
  const done = shown.filter((item) => item.group === "done")
  const current = shown.find((item) => rowValue(item) === active)

  const openAgent = (item: InboxItem) => {
    const source = sources.find((entry) => entry.machineId === item.machineId)
    const [entry] = itemEntries(source, [item])
    if (!entry) return
    close()
    source?.agentActions.onAgentClick?.(entry, {
      multiSelectKey: false,
      shiftKey: false,
    })
  }
  const markDone = (doneItems: ReadonlyArray<InboxItem>) => {
    const ids = new Set(doneItems.map((item) => item.id))
    void dismissFromInbox(ids, async () => {
      const results = await Promise.all(
        sources.map(async (source) => {
          const entries = itemEntries(source, doneItems)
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
    // The highlight goes to the row that takes this place. After the rows
    // changed: cmdk then changes the highlight by itself.
    const index = shown.findIndex((item) => ids.has(item.id))
    const rest = shown.filter((item) => !ids.has(item.id))
    const next = rest[Math.min(index, rest.length - 1)]
    requestAnimationFrame(() => setActive(next ? rowValue(next) : ""))
    // Not on the phone: its keyboard would open.
    if (!isMobile) inputRef.current?.focus()
  }

  const row = (item: InboxItem) => (
    <InboxRow
      key={item.id}
      item={item}
      place={placeOf(item)}
      onOpen={() => openAgent(item)}
      onDone={item.group === "done" ? () => markDone([item]) : undefined}
    />
  )
  return (
    <div
      className="flex min-h-0 flex-col"
      onKeyDown={(event) => {
        // The shortcuts of the app, also Escape, are not for this moment.
        const { altKey, ctrlKey, metaKey, key } = event
        if (altKey || ctrlKey || metaKey) {
          event.stopPropagation()
          if (matchesShortcutEvent(event.nativeEvent, INBOX_SHORTCUT)) {
            event.preventDefault()
            close()
          } else if (matchesShortcutEvent(event.nativeEvent, DONE_SHORTCUT)) {
            event.preventDefault()
            if (current?.group === "done" && !event.repeat) markDone([current])
          }
          return
        }
        if (key !== "Escape" || event.nativeEvent.isComposing) return
        event.preventDefault()
        event.stopPropagation()
        close()
      }}
    >
      <Command
        label="Inbox"
        shouldFilter={false}
        loop
        value={active}
        onValueChange={setActive}
        className="h-auto min-h-0"
        onKeyDown={(event) => {
          // Enter on a button is not for the highlighted row.
          if (event.key === "Enter" && event.target !== inputRef.current)
            event.stopPropagation()
        }}
      >
        <CommandInput
          ref={inputRef}
          value={query}
          onValueChange={setQuery}
          placeholder="Search the inbox"
          aria-label="Search the inbox"
          className="text-base md:text-sm"
          data-1p-ignore="true"
          data-bwignore="true"
          data-form-type="other"
          data-lpignore="true"
        />
        <CommandList className="max-h-[60svh] md:max-h-[min(70vh,36rem)]">
          <CommandEmpty className="text-muted-foreground">
            {words.length > 0
              ? "No agents match your search."
              : "No other agent needs you."}
          </CommandEmpty>
          {waiting.length > 0 ? (
            <CommandGroup heading="Waiting for you">
              {waiting.map(row)}
            </CommandGroup>
          ) : null}
          {done.length > 0 ? (
            <CommandGroup heading="Done">{done.map(row)}</CommandGroup>
          ) : null}
          {done.length > 1 && words.length === 0 ? (
            <CommandGroup className="border-t">
              <CommandItem
                value={ALL_DONE}
                className="min-h-11 md:min-h-8 [&>svg:last-child]:hidden"
                onSelect={() => markDone(done)}
              >
                <CheckIcon className="text-muted-foreground" />
                Mark all as done
              </CommandItem>
            </CommandGroup>
          ) : null}
        </CommandList>
        {shown.length > 0 ? (
          <div className="hidden shrink-0 items-center gap-3 border-t px-3 py-2 text-xs text-muted-foreground md:flex">
            <span className="inline-flex items-center gap-1">
              <Kbd>Enter</Kbd> {current ? "Open" : "Select"}
            </span>
            {current?.group === "done" ? (
              <span className="inline-flex items-center gap-1">
                <Kbd>{formatShortcutLabel(DONE_SHORTCUT)}</Kbd> Done
              </span>
            ) : null}
            <span className="inline-flex items-center gap-1">
              <Kbd>Esc</Kbd> Close
            </span>
          </div>
        ) : null}
      </Command>
    </div>
  )
}

function InboxRow({
  item,
  place,
  onOpen,
  onDone,
}: {
  item: InboxItem
  /** The project, and the machine when it is not the hub. */
  place: string
  onOpen: () => void
  onDone?: () => void
}) {
  return (
    <CommandItem
      value={rowValue(item)}
      data-inbox-item={item.id}
      className={cn(
        "relative items-start gap-2 py-2 pl-8 [&>svg:last-child]:hidden",
        onDone && "pr-1"
      )}
      style={{ "--agent-slot-left": "0.5rem" } as React.CSSProperties}
      onSelect={onOpen}
    >
      <AgentStatusIcon
        entry={{
          needsInput: item.group === "waiting",
          unread: item.group === "done",
        }}
      />
      <span className="flex min-w-0 flex-1 flex-col gap-0.5">
        <span className="flex min-w-0 items-baseline gap-2">
          <span className="min-w-0 flex-1 truncate font-medium">
            {item.title}
          </span>
          <SidebarAgentTime
            className="shrink-0 text-xs text-muted-foreground"
            value={item.time}
          />
        </span>
        {item.text ? (
          <span className="line-clamp-2 text-[13px] text-muted-foreground">
            {item.text}
          </span>
        ) : null}
        {place ? (
          <span className="flex min-w-0 items-center gap-1 text-xs text-muted-foreground/80">
            <MachineProvider machineId={item.machineId}>
              {item.project ? (
                <ProjectIcon project={item.project} className="size-3" />
              ) : (
                <FolderIcon className="size-3!" />
              )}
            </MachineProvider>
            <span className="truncate">{place}</span>
          </span>
        ) : null}
      </span>
      {onDone ? (
        <TitleTooltip
          title="Done"
          kbd={formatShortcutLabel(DONE_SHORTCUT)}
          side="right"
        >
          <Button
            variant="ghost"
            size="icon"
            aria-label={`Done: ${item.title}`}
            className="-my-1 shrink-0 self-center text-muted-foreground"
            onClick={(event) => {
              event.stopPropagation()
              onDone()
            }}
          >
            <CheckIcon />
          </Button>
        </TitleTooltip>
      ) : null}
    </CommandItem>
  )
}
