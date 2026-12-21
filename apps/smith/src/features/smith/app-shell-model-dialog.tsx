import * as React from "react"
import { ChevronLeftIcon, ChevronRightIcon } from "lucide-react"
import { useMachineId } from "@/lib/smith/machine-context"
import {
  machineLocalStorageGetItem,
  machineLocalStorageSetItem,
} from "@/lib/smith/storage"
import {
  modelCatalog,
  modelKey,
  providerLabel,
  recentModels,
  type ModelRow,
} from "./model-picker"

import type { AgentState, ModelOption } from "@/lib/smith"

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
  DrawerHeader,
  DrawerTitle,
} from "@/components/ui/drawer"
import { useIsMobile } from "@/hooks/use-mobile"
import { useMachineReadOnly } from "@/features/smith/machine-store"
import {
  useSelector,
  type SmithStore,
} from "@/features/smith/tanstack-store-utils"

export type AppShellModelDialogHandle = {
  open: () => void
}

const TITLE = "Model"
const DESCRIPTION = "Choose a provider or search all models."
const RECENT_KEY = "smith-recent-models"

function sameModelState(
  left: Pick<AgentState, "availableModels" | "model">,
  right: Pick<AgentState, "availableModels" | "model">
) {
  return (
    left.model === right.model && left.availableModels === right.availableModels
  )
}

function ModelMenu({
  models,
  current,
  isMobile,
  select,
}: {
  models: ModelOption[]
  current: string
  isMobile: boolean
  select: (key: string) => void
}) {
  const machineId = useMachineId()
  const rows = React.useMemo(() => modelCatalog(models), [models])
  const groups = React.useMemo(() => {
    const result = new Map<string, ModelRow[]>()
    for (const row of rows) {
      const group = result.get(row.provider)
      if (group) group.push(row)
      else result.set(row.provider, [row])
    }
    return result
  }, [rows])
  const [saved] = React.useState(() =>
    machineLocalStorageGetItem(machineId, RECENT_KEY)
  )
  const recent = recentModels(rows, current, saved)
  const [query, setQuery] = React.useState("")
  const [submenu, setSubmenu] = React.useState("")
  const [active, setActive] = React.useState(
    recent.length ? `recent:${recent[0]!.key}` : ""
  )
  const input = React.useRef<HTMLInputElement>(null)
  const terms = query.trim().toLowerCase().split(/\s+/)
  const searching = !!terms[0]
  const provider = groups.has(submenu)
    ? submenu
    : (recent[0]?.provider ?? rows[0]?.provider ?? "")
  const inside = isMobile && !!submenu && !searching
  const enter = (id: string) => {
    setSubmenu(id)
    const options = groups.get(id) ?? []
    setActive(
      (options.find((row) => row.key === current) ?? options[0])?.key ?? ""
    )
  }
  const back = () => {
    setActive(`provider:${provider}`)
    if (isMobile) setSubmenu("")
  }
  const item = (row: ModelRow, shortcut = false) => (
    <CommandItem
      key={row.key}
      value={shortcut ? `recent:${row.key}` : row.key}
      data-checked={row.key === current}
      className="min-h-11 md:min-h-8"
      onSelect={() => {
        const keys = [
          ...new Set([row.key, ...recent.map((model) => model.key)]),
        ].slice(0, 5)
        machineLocalStorageSetItem(machineId, RECENT_KEY, JSON.stringify(keys))
        select(row.key)
      }}
    >
      <span className="truncate">{row.label}</span>
      {shortcut &&
      rows.some(
        (other) => other.label === row.label && other.provider !== row.provider
      ) ? (
        <span className="truncate text-xs text-muted-foreground">
          {providerLabel(row.provider)}
        </span>
      ) : null}
    </CommandItem>
  )
  return (
    <Command
      label="Models"
      shouldFilter={false}
      loop
      value={active}
      onValueChange={(value) => {
        setActive(value)
        if (!isMobile && value.startsWith("provider:"))
          setSubmenu(value.slice(9))
      }}
      className="min-h-0 flex-1"
      onKeyDownCapture={(event) => {
        if (query || event.nativeEvent.isComposing) return
        if (event.key === "ArrowRight" && active.startsWith("provider:"))
          enter(active.slice(9))
        else if (
          event.key === "ArrowLeft" &&
          (inside ||
            (!isMobile &&
              !active.startsWith("provider:") &&
              !active.startsWith("recent:")))
        )
          back()
        else return
        event.preventDefault()
        event.stopPropagation()
      }}
    >
      <CommandInput
        ref={input}
        value={query}
        onValueChange={(value) => {
          setQuery(value)
          setSubmenu("")
          if (!value.trim())
            setActive(
              recent.length
                ? `recent:${recent[0]!.key}`
                : `provider:${provider}`
            )
        }}
        placeholder="Search models"
        className="text-base md:text-sm"
      />
      {inside ? (
        <button
          type="button"
          className="flex min-h-11 items-center gap-1 px-2 text-sm font-medium"
          onClick={back}
        >
          <ChevronLeftIcon className="size-4" />
          {providerLabel(provider)}
        </button>
      ) : null}
      <CommandList
        className={
          isMobile
            ? "max-h-none min-h-0 flex-1"
            : "h-[min(60vh,26rem)] max-h-none"
        }
      >
        {searching ? (
          <>
            <CommandEmpty>No models match your search.</CommandEmpty>
            {[...groups].map(([id, options]) => {
              const matches = options.filter((row) =>
                terms.every((term) => row.search.includes(term))
              )
              return matches.length ? (
                <CommandGroup key={id} heading={providerLabel(id)}>
                  {matches.map((row) => item(row))}
                </CommandGroup>
              ) : null
            })}
          </>
        ) : (
          <div className={isMobile ? undefined : "grid grid-cols-[42%_58%]"}>
            {!inside ? (
              <div
                className={
                  isMobile
                    ? undefined
                    : "h-[min(60vh,26rem)] overflow-y-auto border-r"
                }
              >
                {recent.length ? (
                  <CommandGroup heading="Recently used">
                    {recent.map((row) => item(row, true))}
                  </CommandGroup>
                ) : null}
                <CommandGroup heading="Providers">
                  {[...groups.keys()].map((id) => (
                    <CommandItem
                      key={id}
                      value={`provider:${id}`}
                      aria-haspopup="listbox"
                      aria-expanded={!isMobile && provider === id}
                      className="min-h-11 aria-expanded:bg-muted md:min-h-8 [&>svg:last-child]:hidden"
                      onSelect={() => {
                        enter(id)
                        if (!isMobile) input.current?.focus()
                      }}
                    >
                      <span className="truncate">{providerLabel(id)}</span>
                      <ChevronRightIcon className="ml-auto text-muted-foreground" />
                    </CommandItem>
                  ))}
                </CommandGroup>
              </div>
            ) : null}
            {!isMobile || inside ? (
              <div
                key={provider}
                className={
                  isMobile
                    ? "motion-safe:animate-in motion-safe:slide-in-from-right-2"
                    : "h-[min(60vh,26rem)] overflow-y-auto"
                }
              >
                <CommandGroup
                  heading={isMobile ? undefined : providerLabel(provider)}
                  value={provider}
                >
                  {groups.get(provider)?.map((row) => item(row))}
                </CommandGroup>
              </div>
            ) : null}
          </div>
        )}
      </CommandList>
    </Command>
  )
}

export function AppShellModelDialog({
  agentStore,
  openRef,
  onSelectModel,
  ref,
}: {
  agentStore: SmithStore<AgentState>
  /** True while the dialog is open, so the app shortcuts stay off. */
  openRef: React.RefObject<boolean>
  onSelectModel: (value: string) => void
  ref?: React.Ref<AppShellModelDialogHandle>
}) {
  const isMobile = useIsMobile()
  // An offline machine is read-only until it is back.
  const disabled = useMachineReadOnly()
  const [open, setOpen] = React.useState(false)
  const { availableModels, model } = useSelector(
    agentStore,
    (state) => ({
      availableModels: state.availableModels,
      model: state.model,
    }),
    { compare: sameModelState }
  )

  const handleOpenChange = (next: boolean) => {
    if (next && disabled) return
    openRef.current = next
    setOpen(next)
  }

  React.useImperativeHandle(ref, () => ({
    open: () => handleOpenChange(true),
  }))

  const shown = open && !disabled

  const body = (
    <ModelMenu
      models={availableModels.length ? availableModels : model ? [model] : []}
      current={model ? modelKey(model) : ""}
      isMobile={isMobile}
      select={(key) => {
        if (disabled) return
        onSelectModel(key)
        handleOpenChange(false)
      }}
    />
  )

  if (isMobile) {
    return (
      <Drawer open={shown} onOpenChange={handleOpenChange}>
        <DrawerContent className="max-h-[90svh] overflow-hidden">
          <DrawerHeader>
            <DrawerTitle>{TITLE}</DrawerTitle>
            <DrawerDescription className="sr-only">
              {DESCRIPTION}
            </DrawerDescription>
          </DrawerHeader>
          <div className="flex min-h-0 flex-1 flex-col overflow-hidden px-4 pb-4">
            {body}
          </div>
        </DrawerContent>
      </Drawer>
    )
  }

  return (
    <CommandDialog
      open={shown}
      onOpenChange={handleOpenChange}
      title={TITLE}
      description={DESCRIPTION}
      className="sm:max-w-xl"
      initialFocus
    >
      {body}
    </CommandDialog>
  )
}
