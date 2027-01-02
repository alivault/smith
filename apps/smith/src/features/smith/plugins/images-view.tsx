import * as React from "react"
import {
  keepPreviousData,
  useQuery,
  useQueryClient,
} from "@tanstack/react-query"
import {
  ChevronDownIcon,
  ChevronLeftIcon,
  ChevronRightIcon,
  SearchIcon,
  StarIcon,
  XIcon,
} from "lucide-react"

import { Button } from "@/components/ui/button"
import {
  Command,
  CommandDialog,
  CommandEmpty,
  CommandInput,
  CommandItem,
  CommandList,
} from "@/components/ui/command"
import {
  InputGroup,
  InputGroupAddon,
  InputGroupButton,
  InputGroupInput,
} from "@/components/ui/input-group"
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover"
import { useSmithEvent } from "@/features/smith/agent/events"
import { IconAction } from "@/features/smith/agent/shared"
import type { RightSidebarPluginProps } from "@/features/smith/plugins/contract"
import { dayTime } from "@/features/smith/agent/day-time"
import {
  useImagesApi,
  type ImagesScope,
} from "@/features/smith/plugins/images-data"
import {
  ImageResults,
  LoadFailed,
  LoadingImages,
} from "@/features/smith/plugins/images-results"
import { turnsWith, type Turn } from "@/features/smith/plugins/images-state"
import { TurnView } from "@/features/smith/plugins/images-turn"
import { useIsMobile } from "@/hooks/use-mobile"
import { cn } from "@/lib/utils"

const SEARCH_MS = 200
const TURN_ROWS = 50
const TURN_LIMIT = "2000"

export function ImagesTab({
  active,
  agentId,
  viewerContextId,
}: RightSidebarPluginProps) {
  if (!agentId) return null
  return (
    <ImagesPanel
      key={agentId}
      active={active}
      scope={{ agentId, viewerContextId }}
    />
  )
}

function ImagesPanel({
  active,
  scope,
}: {
  active: boolean
  scope: ImagesScope
}) {
  const { agentId } = scope
  const api = useImagesApi(scope)
  const queryClient = useQueryClient()
  const turnsKey = [...api.key, "turns"]
  const turnQuery = (id: string | undefined) => ({
    queryKey: [...api.key, "turn", id],
    queryFn: () => api.list({ request: id ?? "", limit: TURN_LIMIT }),
    staleTime: Infinity,
  })

  const turnsRead = useQuery({
    queryKey: turnsKey,
    queryFn: api.turns,
    enabled: active,
    staleTime: Infinity,
  })
  const turns = turnsRead.data?.turns ?? []
  const [turnId, setTurnId] = React.useState<string | null>(null)
  const index = Math.max(
    0,
    turns.findIndex(({ id }) => id === turnId)
  )
  const turn = turns.at(index)
  const shown = useQuery({
    ...turnQuery(turn?.id),
    enabled: active && turn !== undefined,
    placeholderData: keepPreviousData,
  })
  const ready = shown.isSuccess && !shown.isPlaceholderData
  const readNeighbors = React.useEffectEvent(() => {
    for (const neighbor of [turns[index - 1], turns[index + 1]])
      if (neighbor) void queryClient.prefetchQuery(turnQuery(neighbor.id))
  })
  React.useEffect(() => {
    if (active && ready) readNeighbors()
  }, [active, ready, turn?.id])

  const refresh = () => {
    for (const part of ["turns", "turn"])
      void queryClient.invalidateQueries({ queryKey: [...api.key, part] })
  }
  const onShow = React.useEffectEvent(() => {
    if (turnsRead.data) refresh()
  })
  React.useEffect(() => {
    if (active) onShow()
  }, [active])
  useSmithEvent("smith:agent-extensions", (detail) => {
    if (active && detail.agentId === agentId && detail.kind === "images")
      refresh()
  })

  const [searchText, setSearchText] = React.useState("")
  const [searchOpen, setSearchOpen] = React.useState(false)
  const [search, setSearch] = React.useState("")
  const [starred, setStarred] = React.useState(false)
  const [total, setTotal] = React.useState<number>()
  React.useEffect(() => {
    const timer = window.setTimeout(
      () => setSearch(searchText.trim()),
      searchText ? SEARCH_MS : 0
    )
    return () => window.clearTimeout(timer)
  }, [searchText])
  const closeSearch = () => {
    setSearchText("")
    setSearch("")
    setSearchOpen(false)
  }
  const goTo = (id: string) => setTurnId(id === turns.at(0)?.id ? null : id)

  const results = search !== "" || starred
  return (
    <div className="flex h-full min-h-0 flex-col bg-background">
      {turnsRead.data?.all === 0 ? null : (
        <header className="flex h-11 shrink-0 items-center gap-1 border-b border-border/60 px-1.5">
          {searchOpen ? (
            <SearchField
              count={results ? total : undefined}
              onChange={setSearchText}
              onClose={closeSearch}
              value={searchText}
            />
          ) : starred ? (
            <span className="min-w-0 flex-1 truncate px-2 text-sm font-semibold">
              Starred{" "}
              <span className="font-normal text-muted-foreground tabular-nums">
                {total}
              </span>
            </span>
          ) : (
            <TurnPager index={index} onChoose={goTo} turns={turns} />
          )}
          {searchOpen ? null : (
            <HeaderAction
              label="Search all images"
              icon={<SearchIcon />}
              onClick={() => setSearchOpen(true)}
            />
          )}
          <HeaderAction
            label="Starred only"
            icon={
              <StarIcon
                className={cn(starred && "fill-amber-400 text-amber-500")}
              />
            }
            pressed={starred}
            className={cn(starred && "bg-amber-500/15")}
            onClick={() => setStarred(!starred)}
          />
        </header>
      )}
      <div className="relative min-h-0 flex-1">
        {results ? (
          <ImageResults
            active={active}
            filter={{ search, starred }}
            onOpenTurn={(id) => {
              closeSearch()
              setStarred(false)
              goTo(id)
            }}
            onTotal={setTotal}
            scope={scope}
          />
        ) : turnsRead.data?.all === 0 ? (
          <p className="px-4 py-8 text-center text-sm text-balance text-muted-foreground">
            No images yet. The screenshots that the agent looks at, and the
            images that you send, appear here.
          </p>
        ) : shown.data ? (
          <TurnView
            key={shown.data.requests.at(0)?.id}
            active={active}
            agentId={agentId}
            catalog={shown.data}
            onReading={(reading) => {
              if (!turn) return
              if (reading) setTurnId(turn.id)
              else if (index === 0) setTurnId(null)
            }}
            onStar={api.star}
          />
        ) : turnsRead.isError || shown.isError ? (
          <LoadFailed onRetry={refresh} />
        ) : (
          <LoadingImages />
        )}
      </div>
    </div>
  )
}

function HeaderAction({
  className,
  ...props
}: React.ComponentProps<typeof IconAction>) {
  const isMobile = useIsMobile()
  return (
    <IconAction
      {...props}
      className={cn("shrink-0", isMobile && "size-8", className)}
    />
  )
}

function SearchField({
  count,
  onChange,
  onClose,
  value,
}: {
  count: number | undefined
  onChange: (value: string) => void
  onClose: () => void
  value: string
}) {
  return (
    <InputGroup className="h-8 min-w-0 flex-1">
      <InputGroupAddon>
        <SearchIcon />
      </InputGroupAddon>
      <InputGroupInput
        type="search"
        autoFocus
        autoComplete="off"
        className="[&::-webkit-search-cancel-button]:appearance-none"
        aria-label="Search all images"
        placeholder="Search all images"
        value={value}
        onChange={(event) => onChange(event.target.value)}
        onKeyDown={(event) => {
          if (event.key !== "Escape") return
          event.preventDefault()
          event.stopPropagation()
          onClose()
        }}
      />
      <InputGroupAddon align="inline-end">
        {count === undefined ? null : (
          <span role="status" className="text-xs tabular-nums">
            {count.toLocaleString()}
          </span>
        )}
        <InputGroupButton
          size="icon-xs"
          aria-label="Close the search"
          onClick={onClose}
        >
          <XIcon />
        </InputGroupButton>
      </InputGroupAddon>
    </InputGroup>
  )
}

function turnTitle(turns: Array<Turn>, index: number) {
  const at = turns.at(index)?.at
  return at ? dayTime(at) : `Turn ${turns.length - index}`
}

function TurnPager({
  index,
  onChoose,
  turns,
}: {
  index: number
  onChoose: (id: string) => void
  turns: Array<Turn>
}) {
  const [open, setOpen] = React.useState(false)
  const older = turns.at(index + 1)
  const newer = index > 0 ? turns.at(index - 1) : undefined
  const isMobile = useIsMobile()
  const button = (
    <Button
      type="button"
      variant="ghost"
      size="sm"
      data-images-turns
      className="min-w-0 px-2 font-semibold text-foreground tabular-nums pointer-coarse:h-8"
      onClick={isMobile ? () => setOpen(true) : undefined}
    >
      <span className="truncate">
        {turns.length > 0 ? turnTitle(turns, index) : "Images"}
      </span>
      <ChevronDownIcon
        data-icon="inline-end"
        className="text-muted-foreground"
      />
    </Button>
  )
  const list = (
    <TurnList
      current={turns.at(index)?.id}
      onChoose={(id) => {
        setOpen(false)
        onChoose(id)
      }}
      turns={turns}
    />
  )
  return (
    <div className="flex min-w-0 flex-1 items-center">
      <HeaderAction
        label="Previous turn"
        icon={<ChevronLeftIcon />}
        disabled={!older}
        onClick={() => older && onChoose(older.id)}
      />
      {isMobile ? (
        <>
          {button}
          <CommandDialog
            open={open}
            onOpenChange={setOpen}
            title="Turns"
            description="Choose a turn of the conversation."
          >
            {list}
          </CommandDialog>
        </>
      ) : (
        <Popover open={open} onOpenChange={setOpen}>
          <PopoverTrigger render={button} />
          <PopoverContent align="start" className="w-88 max-w-[90vw] gap-0 p-0">
            {list}
          </PopoverContent>
        </Popover>
      )}
      <HeaderAction
        label="Next turn"
        icon={<ChevronRightIcon />}
        disabled={!newer}
        onClick={() => newer && onChoose(newer.id)}
      />
    </div>
  )
}

function TurnList({
  current,
  onChoose,
  turns,
}: {
  current: string | undefined
  onChoose: (id: string) => void
  turns: Array<Turn>
}) {
  const [text, setText] = React.useState("")
  const [value, setValue] = React.useState(current ?? "")
  const found = turnsWith(turns, text)
  const [limit, setLimit] = React.useState(
    () => turns.findIndex(({ id }) => id === current) + TURN_ROWS
  )
  const listRef = React.useRef<HTMLDivElement>(null)
  React.useEffect(() => {
    const frame = requestAnimationFrame(() =>
      listRef.current
        ?.querySelector('[data-current-turn="true"]')
        ?.scrollIntoView({ block: "center" })
    )
    return () => cancelAnimationFrame(frame)
  }, [])
  return (
    <Command shouldFilter={false} loop value={value} onValueChange={setValue}>
      <CommandInput
        value={text}
        onValueChange={(next) => {
          setText(next)
          listRef.current?.scrollTo({ top: 0 })
        }}
        placeholder="Search your messages"
      />
      <CommandList
        ref={listRef}
        className="max-h-80"
        onScroll={({ currentTarget: list }) => {
          const below = list.scrollHeight - list.scrollTop - list.clientHeight
          if (below < 2 * list.clientHeight && limit < found.length)
            setLimit(limit + TURN_ROWS)
        }}
      >
        <CommandEmpty>No message has this text.</CommandEmpty>
        {found.slice(0, limit).map((turn) => (
          <CommandItem
            key={turn.id}
            value={turn.id}
            data-current-turn={turn.id === current}
            className={cn(turn.id === current && "font-semibold")}
            onSelect={() => onChoose(turn.id)}
          >
            <span className="flex min-w-0 flex-1 flex-col">
              <span className="truncate">
                {turn.text.replace(/\s+/g, " ").trim() || "Image"}
              </span>
              <span
                data-slot="command-shortcut"
                className="truncate text-xs font-normal text-muted-foreground tabular-nums"
              >
                {turn.at ? `${dayTime(turn.at)} · ` : ""}
                {turn.count === 1 ? "1 image" : `${turn.count} images`}
              </span>
            </span>
          </CommandItem>
        ))}
      </CommandList>
    </Command>
  )
}
