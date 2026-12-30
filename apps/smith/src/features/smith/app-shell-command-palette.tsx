import * as React from "react"

import {
  Command,
  CommandDialog,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
  CommandShortcut,
} from "@/components/ui/command"
import {
  Drawer,
  DrawerContent,
  DrawerDescription,
  DrawerHeader,
  DrawerTitle,
} from "@/components/ui/drawer"
import {
  readRecentCommands,
  rememberCommand,
  withRecentGroup,
} from "@/features/smith/recent-commands"
import { searchGroups } from "@/features/smith/search-rank"
import { SwitchIndicator } from "@/features/smith/settings-pages"
import { useIsMobile } from "@/hooks/use-mobile"

export type AppCommand = {
  id: string
  title: string
  description: string
  group: string
  shortcut?: string
  /** The current value of a setting, for example "On" or "Off". */
  valueLabel?: string
  /**
   * The state of an on/off setting. The row shows a switch, and choosing it
   * flips the switch and keeps the palette open.
   */
  toggled?: boolean
  keywords?: Array<string>
  /**
   * Not in "Recent": the first row there runs with Enter, so a command that
   * acts at once and is hard to undo must not be it.
   */
  notInRecent?: boolean
  onSelect: () => void | Promise<void>
}

type AppShellCommandPaletteProps = {
  open: boolean
  onOpenChange: (open: boolean) => void
  commands: Array<AppCommand>
  onCommandError?: (error: unknown) => void
  /** A command changed a setting: read the commands again. */
  onCommandsStale?: () => void
}

export type AppShellCommandPaletteHandle = {
  open: () => void
  close: () => void
  isOpen: () => boolean
}

function commandValue(command: AppCommand) {
  return [command.title, command.description, ...(command.keywords ?? [])].join(
    " "
  )
}

function AppShellCommandPalette({
  open,
  onOpenChange,
  commands,
  onCommandError,
  onCommandsStale,
}: AppShellCommandPaletteProps) {
  const [query, setQuery] = React.useState("")
  // Read when the palette opens, so a switch does not move when it flips.
  const [recentIds, setRecentIds] = React.useState(readRecentCommands)
  const isMobile = useIsMobile()
  const groups = new Map<string, Array<AppCommand>>()
  for (const command of commands) {
    const items = groups.get(command.group)
    if (items) {
      items.push(command)
    } else {
      groups.set(command.group, [command])
    }
  }
  const commandGroups = searchGroups(
    query.trim()
      ? Array.from(groups.entries())
      : withRecentGroup(Array.from(groups.entries()), recentIds),
    query,
    ([, groupCommands]) => groupCommands,
    (command) => command
  )

  // Clear the search when the palette opens, not when it closes: the list
  // must not change while the palette fades out.
  const [wasOpen, setWasOpen] = React.useState(open)
  if (open !== wasOpen) {
    setWasOpen(open)
    if (open && query) setQuery("")
    if (open) setRecentIds(readRecentCommands())
  }

  const handleSelect = (command: AppCommand) => {
    if (!command.notInRecent) rememberCommand(command.id)
    if (command.toggled !== undefined) {
      // Keep the palette open and read the commands again, so the switch
      // and the next choice use the new value.
      void Promise.resolve(command.onSelect())
        .then(() => requestAnimationFrame(() => onCommandsStale?.()))
        .catch((error: unknown) => {
          onCommandError?.(error)
        })
      return
    }
    onOpenChange(false)
    void Promise.resolve(command.onSelect()).catch((error: unknown) => {
      onCommandError?.(error)
    })
  }

  const commandPaletteBody = (
    <Command shouldFilter={false} loop className="min-h-0 flex-1">
      <CommandInput
        value={query}
        onValueChange={setQuery}
        placeholder="Search commands"
        className="text-base md:text-sm"
      />
      <CommandList className="max-h-none min-h-0 flex-1 md:max-h-[min(70vh,32rem)] md:flex-none">
        <CommandEmpty>No commands found.</CommandEmpty>
        {commandGroups.map(({ group: [group], items }) => (
          <CommandGroup key={group} heading={group}>
            {items.map((command) => (
              <CommandItem
                key={command.id}
                value={commandValue(command)}
                onSelect={() => handleSelect(command)}
              >
                <div className="flex min-w-0 flex-1 flex-col gap-0.5">
                  <span className="truncate font-medium">{command.title}</span>
                  <span className="truncate text-xs text-muted-foreground">
                    {command.description}
                  </span>
                </div>
                {command.toggled !== undefined ? (
                  <span
                    // The command item hides its check mark next to a shortcut slot.
                    data-slot="command-shortcut"
                    className="flex shrink-0 items-center self-center pl-2"
                  >
                    <span className="sr-only">
                      {command.toggled ? "On" : "Off"}
                    </span>
                    <SwitchIndicator checked={Boolean(command.toggled)} />
                  </span>
                ) : command.valueLabel ? (
                  <CommandShortcut className="inline shrink-0 tracking-normal normal-case">
                    {command.valueLabel}
                  </CommandShortcut>
                ) : null}
                {command.shortcut ? (
                  <CommandShortcut>{command.shortcut}</CommandShortcut>
                ) : null}
              </CommandItem>
            ))}
          </CommandGroup>
        ))}
      </CommandList>
    </Command>
  )

  if (isMobile) {
    return (
      <Drawer open={open} onOpenChange={onOpenChange}>
        <DrawerContent className="max-h-[90svh] overflow-hidden">
          <DrawerHeader>
            <DrawerTitle>Command palette</DrawerTitle>
            <DrawerDescription>
              Search for commands and agent actions.
            </DrawerDescription>
          </DrawerHeader>
          <div className="flex min-h-0 flex-1 flex-col overflow-hidden px-4 pb-4">
            {commandPaletteBody}
          </div>
        </DrawerContent>
      </Drawer>
    )
  }

  return (
    <CommandDialog
      open={open}
      onOpenChange={onOpenChange}
      title="Command palette"
      description="Search for commands and agent actions."
      className="sm:max-w-2xl"
      initialFocus
    >
      {commandPaletteBody}
    </CommandDialog>
  )
}

type AppShellCommandPaletteControllerProps = Omit<
  AppShellCommandPaletteProps,
  "open" | "onOpenChange" | "commands"
> & {
  ref?: React.Ref<AppShellCommandPaletteHandle>
  openStateRef?: React.RefObject<boolean>
  commands?: Array<AppCommand>
  getCommandsRef?: React.RefObject<() => Array<AppCommand>>
}

export function AppShellCommandPaletteController({
  ref,
  openStateRef,
  commands,
  getCommandsRef,
  ...props
}: AppShellCommandPaletteControllerProps) {
  const [open, setOpen] = React.useState(false)
  const [openedCommands, setOpenedCommands] = React.useState<Array<AppCommand>>(
    () => commands ?? []
  )
  const openRef = React.useRef(open)

  const readCommands = () => getCommandsRef?.current() ?? commands ?? []

  const setOpenState = (nextOpen: boolean) => {
    openRef.current = nextOpen
    if (openStateRef) {
      openStateRef.current = nextOpen
    }
    if (nextOpen) {
      setOpenedCommands(readCommands())
    }
    setOpen(nextOpen)
  }

  React.useImperativeHandle(
    ref,
    () => ({
      open: () => {
        setOpenState(true)
      },
      close: () => {
        setOpenState(false)
      },
      isOpen: () => openRef.current,
    }),
    []
  )

  return (
    <AppShellCommandPalette
      open={open}
      onOpenChange={setOpenState}
      // Keep the commands while the palette fades out, so it does not flash
      // "No commands found".
      commands={openedCommands}
      onCommandsStale={() => {
        if (openRef.current) setOpenedCommands(readCommands())
      }}
      {...props}
    />
  )
}
