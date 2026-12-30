import * as React from "react"
import { Slider } from "@base-ui/react/slider"
import {
  CheckIcon,
  ChevronLeftIcon,
  ChevronRightIcon,
  RefreshCwIcon,
} from "lucide-react"

import type { AgentState } from "@/lib/smith"

import { Button } from "@/components/ui/button"
import {
  Command,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
  showCommandItem,
} from "@/components/ui/command"
import {
  Drawer,
  DrawerContent,
  DrawerDescription,
  DrawerTitle,
} from "@/components/ui/drawer"
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover"
import { TitleTooltip } from "@/components/ui/tooltip"
import { IconAction } from "@/features/smith/agent/shared"
import { useAgentSettings } from "@/features/smith/agent/use-agent-settings"
import {
  appShortcut,
  formatShortcutLabel,
  matchesShortcutEvent,
} from "@/features/smith/keyboard-shortcuts"
import { useMachineFeature } from "@/features/smith/machine-store"
import { shortModelLabel, thinkingLabel } from "@/features/smith/model-label"
import {
  firstModels,
  modelCatalog,
  modelKey,
  providerLabel,
  savedModels,
  stepLevel,
  type ModelRow,
} from "@/features/smith/model-picker"
import {
  shallow,
  useSelector,
  type SmithStore,
} from "@/features/smith/tanstack-store-utils"
import { useIsMobile } from "@/hooks/use-mobile"
import { useMachineId } from "@/lib/smith/machine-context"
import {
  machineLocalStorageGetItem,
  machineLocalStorageSetItem,
} from "@/lib/smith/storage"
import { cn } from "@/lib/utils"

const RECENT_KEY = "smith-recent-models"
/** The start of the value of a provider's row. */
const PROVIDER = "provider:"
const ROW_CLASS = "min-h-11 rounded-lg! md:min-h-8"

export type ModelPickerActions = {
  onSelectModel: (key: string) => void
  onSelectThinkingLevel: (level: string) => void
  /** Reads the models again; `force` also asks the providers. */
  onRefreshModels: (force: boolean) => Promise<void>
  /** The app shortcuts stay off while the picker is open. */
  onModelPickerOpenChange: (open: boolean) => void
}

export type ModelPickerHandle = { open: () => void }

type PickerProps = ModelPickerActions & {
  agentStore: SmithStore<AgentState>
  viewerContextId: string
}

/**
 * One button for the model and its effort. Its panel (on the phone, a sheet)
 * shows the recent models, the models of each provider, and the effort. A click
 * on a model keeps it open, so the user can also set the effort; Enter closes
 * it.
 */
export function ComposerModelPicker({
  disabled,
  promptRef,
  ref,
  ...props
}: PickerProps & {
  disabled: boolean
  /** Gets the focus when the panel closes. */
  promptRef: React.RefObject<HTMLTextAreaElement | null>
  ref?: React.Ref<ModelPickerHandle>
}) {
  const { agentStore, onModelPickerOpenChange, onRefreshModels } = props
  const isMobile = useIsMobile()
  const [open, setOpen] = React.useState(false)
  const inputRef = React.useRef<HTMLInputElement>(null)
  const { effort, model } = useSelector(
    agentStore,
    (state) => ({
      effort:
        state.availableThinkingLevels.length > 1
          ? thinkingLabel(state.thinkingLevel)
          : "",
      model: shortModelLabel(state.model, state.availableModels),
    }),
    { compare: shallow }
  )
  const shown = open && !disabled

  const change = (next: boolean) => {
    if (next && disabled) return
    if (next && !shown) void onRefreshModels(false)
    onModelPickerOpenChange(next)
    setOpen(next)
  }
  React.useImperativeHandle(ref, () => ({ open: () => change(true) }))

  // The shortcuts must come back when the picker goes away while it is open.
  const closed = React.useEffectEvent(() => onModelPickerOpenChange(false))
  React.useEffect(() => (shown ? () => closed() : undefined), [shown])

  const button = (
    <Button
      type="button"
      variant="ghost"
      size="xs"
      className="min-w-0 cursor-pointer gap-1.5"
      aria-label={`Model: ${model}${effort ? `, effort: ${effort}` : ""}`}
      disabled={disabled}
      onClick={isMobile ? () => change(true) : undefined}
    >
      <span className="truncate">{model}</span>
      {effort ? (
        <span className="shrink-0 text-muted-foreground">{effort}</span>
      ) : null}
    </Button>
  )
  const panel = (
    <ModelPickerPanel
      {...props}
      inputRef={inputRef}
      isMobile={isMobile}
      close={() => change(false)}
    />
  )

  if (isMobile) {
    return (
      <>
        {button}
        <Drawer open={shown} onOpenChange={change}>
          <DrawerContent className="overflow-hidden">
            <DrawerTitle className="sr-only">Model and effort</DrawerTitle>
            <DrawerDescription className="sr-only">
              Choose the model and how long it thinks.
            </DrawerDescription>
            <div className="flex min-h-0 flex-col px-2 pt-2 pb-2">{panel}</div>
          </DrawerContent>
        </Drawer>
      </>
    )
  }

  return (
    <Popover open={shown} onOpenChange={change}>
      <TitleTooltip
        title="Model and effort"
        kbd={formatShortcutLabel(appShortcut("M"))}
      >
        <PopoverTrigger render={button} />
      </TitleTooltip>
      <PopoverContent
        side="top"
        align="start"
        sideOffset={6}
        className="w-72 gap-0 rounded-xl p-0"
        aria-label="Model and effort"
        initialFocus={inputRef}
        finalFocus={promptRef}
      >
        {panel}
      </PopoverContent>
    </Popover>
  )
}

function ModelPickerPanel({
  agentStore,
  close,
  inputRef,
  isMobile,
  onRefreshModels,
  onSelectModel,
  onSelectThinkingLevel,
  viewerContextId,
}: PickerProps & {
  close: () => void
  inputRef: React.RefObject<HTMLInputElement | null>
  isMobile: boolean
}) {
  const { levels, level } = useSelector(
    agentStore,
    (state) => ({
      levels: state.availableThinkingLevels,
      level: state.thinkingLevel,
    }),
    { compare: shallow }
  )
  const hasDefaultModel = useMachineFeature("default-model")
  const stepEffort = (step: -1 | 1) => {
    const next = levels.length > 1 ? stepLevel(levels, level, step) : null
    if (next) onSelectThinkingLevel(next)
  }

  return (
    <div
      className="flex min-h-0 flex-col"
      onKeyDown={(event) => {
        // The app shortcuts are off while the picker is open.
        const native = event.nativeEvent
        if (matchesShortcutEvent(native, appShortcut("M"))) close()
        else if (matchesShortcutEvent(native, appShortcut("R"))) stepEffort(1)
        else if (matchesShortcutEvent(native, appShortcut("Shift+R")))
          stepEffort(-1)
        else return
        event.preventDefault()
        event.stopPropagation()
      }}
    >
      <ModelList
        agentStore={agentStore}
        close={close}
        inputRef={inputRef}
        isMobile={isMobile}
        onRefreshModels={onRefreshModels}
        onSelectModel={onSelectModel}
        stepEffort={stepEffort}
      />
      {levels.length > 1 ? (
        <EffortSlider
          levels={levels}
          level={level}
          onChange={onSelectThinkingLevel}
        />
      ) : null}
      {hasDefaultModel ? (
        <DefaultModelRow
          agentStore={agentStore}
          viewerContextId={viewerContextId}
        />
      ) : null}
    </div>
  )
}

function ModelList({
  agentStore,
  close,
  inputRef,
  isMobile,
  onRefreshModels,
  onSelectModel,
  stepEffort,
}: Pick<PickerProps, "agentStore" | "onRefreshModels" | "onSelectModel"> & {
  close: () => void
  inputRef: React.RefObject<HTMLInputElement | null>
  isMobile: boolean
  stepEffort: (step: -1 | 1) => void
}) {
  const machineId = useMachineId()
  const { availableModels, model } = useSelector(
    agentStore,
    (state) => ({
      availableModels: state.availableModels,
      model: state.model,
    }),
    { compare: shallow }
  )
  const rows = React.useMemo(
    () =>
      modelCatalog(
        availableModels.length ? availableModels : model ? [model] : []
      ),
    [availableModels, model]
  )
  const current = model ? modelKey(model) : ""
  const [opened] = React.useState(() => ({
    current,
    saved: machineLocalStorageGetItem(machineId, RECENT_KEY),
  }))
  const first = firstModels(rows, current, opened)
  /** The provider whose models show; empty: the recent models. */
  const [provider, setProvider] = React.useState("")
  const [query, setQuery] = React.useState("")
  const [active, setActive] = React.useState(current)
  const [refreshing, setRefreshing] = React.useState(false)
  // Enter chooses and closes; a click only chooses.
  const byKeyboardRef = React.useRef(false)

  // After the slider had it. Not on the phone: its keyboard would open.
  const focusInput = () => {
    if (!isMobile) inputRef.current?.focus()
  }
  // After the rows changed: when the highlighted row goes, cmdk highlights
  // the first one by itself.
  const highlight = (value: string) =>
    requestAnimationFrame(() => {
      setActive(value)
      showCommandItem(inputRef.current, value)
    })
  /** The row to start at: the current model, or the first of the provider. */
  const startOf = (id: string) => {
    const models = rows.filter((row) => !id || row.provider === id)
    return (models.find((row) => row.key === current) ?? models[0])?.key ?? ""
  }
  const showProvider = (id: string) => {
    focusInput()
    setProvider(id)
    highlight(startOf(id))
  }
  const showFirst = () => {
    setProvider("")
    setQuery("")
    highlight(provider ? PROVIDER + provider : current)
    focusInput()
  }

  const terms = query.trim().toLowerCase().split(/\s+/).filter(Boolean)
  // A search is in all models, also inside a provider.
  const searching = terms.length > 0
  const inside = searching || !!provider
  const groups = new Map<string, ModelRow[]>()
  for (const row of rows) {
    if (searching && !terms.every((term) => row.search.includes(term))) continue
    if (!searching && provider && row.provider !== provider) continue
    const group = groups.get(row.provider)
    if (group) group.push(row)
    else groups.set(row.provider, [row])
  }

  const item = (row: ModelRow) => (
    <CommandItem
      key={row.key}
      value={row.key}
      data-checked={row.key === current}
      className={ROW_CLASS}
      onSelect={() => {
        const saved = machineLocalStorageGetItem(machineId, RECENT_KEY)
        machineLocalStorageSetItem(
          machineId,
          RECENT_KEY,
          savedModels(rows, row.key, saved)
        )
        if (row.key !== current) onSelectModel(row.key)
        if (byKeyboardRef.current) close()
        else focusInput()
      }}
    >
      <span className="truncate">{row.label}</span>
      {!inside &&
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
      onValueChange={setActive}
      className="relative h-auto min-h-0 bg-transparent p-0"
      onPointerDownCapture={() => {
        byKeyboardRef.current = false
      }}
      onKeyDownCapture={(event) => {
        byKeyboardRef.current = event.key === "Enter"
        if (query || event.nativeEvent.isComposing) return
        if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey)
          return
        if (event.key === "ArrowRight" && active.startsWith(PROVIDER))
          showProvider(active.slice(PROVIDER.length))
        else if (event.key === "ArrowRight" && !provider) stepEffort(1)
        else if (event.key === "ArrowLeft" && !provider) stepEffort(-1)
        else if (
          provider &&
          (event.key === "ArrowLeft" || event.key === "Backspace")
        )
          showFirst()
        else return
        event.preventDefault()
        event.stopPropagation()
      }}
    >
      {/* The input is there from the start, so typing starts a search. */}
      <div
        className={
          inside
            ? "flex shrink-0 items-center gap-0.5 p-1 pb-0 [&>[data-slot=command-input-wrapper]]:min-w-0 [&>[data-slot=command-input-wrapper]]:flex-1 [&>[data-slot=command-input-wrapper]]:p-0"
            : "sr-only"
        }
        onKeyDown={(event) => {
          // Enter on a button must not also choose a model.
          if (event.key === "Enter" && event.target !== inputRef.current)
            event.stopPropagation()
        }}
      >
        {inside ? (
          <IconAction
            icon={<ChevronLeftIcon />}
            label="Back to recent models"
            onClick={showFirst}
          />
        ) : null}
        <CommandInput
          ref={inputRef}
          value={query}
          tabIndex={isMobile && !inside ? -1 : undefined}
          onValueChange={(value) => {
            setQuery(value)
            if (!value.trim()) highlight(startOf(provider))
          }}
          placeholder="Search all models"
          className="text-base md:text-sm"
        />
        {inside ? (
          <IconAction
            icon={
              <RefreshCwIcon
                className={refreshing ? "motion-safe:animate-spin" : undefined}
              />
            }
            label="Refresh models"
            disabled={refreshing}
            onClick={() => {
              setRefreshing(true)
              void onRefreshModels(true).finally(() => setRefreshing(false))
              focusInput()
            }}
          />
        ) : null}
      </div>
      <CommandList
        // A click keeps the focus in the input, so typing still searches.
        onMouseDown={(event) => event.preventDefault()}
        className={cn(
          isMobile
            ? "max-h-[50svh]"
            : "max-h-[min(20rem,calc(var(--available-height)-10rem))]",
          // The panel must not change its height with each letter.
          searching && "h-80"
        )}
      >
        {inside ? (
          <>
            <CommandEmpty>No models match your search.</CommandEmpty>
            {[...groups].map(([id, models]) => (
              <CommandGroup key={id} heading={providerLabel(id)}>
                {models.map(item)}
              </CommandGroup>
            ))}
          </>
        ) : (
          <>
            <CommandGroup>{first.rows.map(item)}</CommandGroup>
            {first.hasMore ? (
              <CommandGroup className="border-t">
                {[...groups.keys()].map((id) => (
                  <CommandItem
                    key={id}
                    value={PROVIDER + id}
                    className={cn(ROW_CLASS, "[&>svg:last-child]:hidden")}
                    onSelect={() => showProvider(id)}
                  >
                    <span className="truncate">{providerLabel(id)}</span>
                    <ChevronRightIcon className="ml-auto text-muted-foreground" />
                  </CommandItem>
                ))}
              </CommandGroup>
            ) : null}
          </>
        )}
      </CommandList>
    </Command>
  )
}

/** The effort as a scale: a stop for each level that the model has. */
function EffortSlider({
  levels,
  level,
  onChange,
}: {
  levels: string[]
  level: string
  onChange: (level: string) => void
}) {
  const last = levels.length - 1
  const value = Math.max(0, levels.indexOf(level))
  return (
    <Slider.Root
      data-effort
      // A finger on the slider must not drag the sheet.
      data-vaul-no-drag
      className="shrink-0 border-t px-3 pt-2 pb-3"
      value={value}
      min={0}
      max={last}
      step={1}
      onValueChange={(next) => {
        const chosen = levels[next]
        if (chosen && chosen !== level) onChange(chosen)
      }}
    >
      <div className="flex justify-between gap-3">
        <Slider.Label className="text-muted-foreground">Effort</Slider.Label>
        <span aria-hidden>{thinkingLabel(level)}</span>
      </div>
      {/* The bar is half a thumb longer at each end, so the thumb and the
          stops at the ends stay inside it. */}
      <Slider.Control className="mt-2 cursor-pointer rounded-full bg-foreground/10 px-3.5 md:px-2.5">
        <Slider.Track className="h-7 w-full touch-none md:h-5">
          <Slider.Indicator className="rounded-r-none bg-primary transition-[width] duration-150 before:absolute before:inset-y-0 before:-left-3.5 before:w-3.5 before:rounded-l-full before:bg-primary before:corner-round motion-reduce:transition-none md:before:-left-2.5 md:before:w-2.5" />
          {levels.map((stop, index) => (
            <span
              key={stop}
              aria-hidden
              className={cn(
                "absolute top-1/2 size-1 -translate-1/2 rounded-full",
                index < value ? "bg-white/60" : "bg-foreground/35"
              )}
              style={{ left: `${(index / last) * 100}%` }}
            />
          ))}
          <Slider.Thumb
            getAriaValueText={(_, index) =>
              thinkingLabel(levels[index] ?? level)
            }
            className="size-7 rounded-full bg-white shadow-sm ring-1 ring-black/10 transition-[inset-inline-start] duration-150 outline-none has-focus-visible:ring-3 has-focus-visible:ring-ring/50 motion-reduce:transition-none md:size-5"
          />
        </Slider.Track>
      </Slider.Control>
    </Slider.Root>
  )
}

/**
 * Makes this choice the start of new agents. The row is always there: when it
 * came and went, the slider above it would move below the pointer.
 */
function DefaultModelRow({
  agentStore,
  viewerContextId,
}: {
  agentStore: SmithStore<AgentState>
  viewerContextId: string
}) {
  const { settings, save } = useAgentSettings(viewerContextId)
  const { levels, model, thinkingLevel } = useSelector(
    agentStore,
    (state) => ({
      levels: state.availableThinkingLevels,
      model: state.model,
      thinkingLevel: state.thinkingLevel,
    }),
    { compare: shallow }
  )
  const provider = model?.provider
  // A model without effort says nothing about the effort of others.
  const level = levels.length > 1 ? thinkingLevel : undefined
  const isDefault =
    !!settings &&
    settings.defaultModel?.provider === provider &&
    settings.defaultModel?.modelId === model?.id &&
    (!level || level === settings.defaultThinkingLevel)
  return (
    <div className="shrink-0 border-t p-1">
      <button
        type="button"
        data-default-model={isDefault}
        onMouseDown={(event) => event.preventDefault()}
        disabled={!settings || !provider || isDefault}
        className="flex min-h-11 w-full items-center gap-2 rounded-lg px-2 text-left text-muted-foreground outline-none not-disabled:hover:bg-accent not-disabled:hover:text-foreground focus-visible:bg-accent focus-visible:text-foreground md:min-h-8"
        onClick={() => {
          if (!provider) return
          save({
            defaultModel: { provider, modelId: model.id },
            ...(level ? { defaultThinkingLevel: level } : {}),
          })
        }}
      >
        {isDefault ? "Default for new agents" : "Use as default"}
        {isDefault ? <CheckIcon className="ml-auto size-4" /> : null}
      </button>
    </div>
  )
}
