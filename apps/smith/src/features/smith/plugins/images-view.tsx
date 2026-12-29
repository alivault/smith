/**
 * The Images tab: the images of the agent and its subagents in a grid, below
 * the message that each was made for. The newest are at the top.
 *
 * The server has the list (`server/src/plugins/builtin/images.ts`); the tab
 * loads it in pages, and again when the server says that it changed. While
 * the user reads further down, new images wait behind a button, so nothing
 * moves. A hidden tab does no work.
 */
import * as React from "react"
import {
  keepPreviousData,
  useQuery,
  useQueryClient,
} from "@tanstack/react-query"
import {
  ArrowUpIcon,
  CopyIcon,
  DiagramFlowVerticalIcon,
  DownloadIcon,
  EllipsisIcon,
  ImageOffIcon,
  ListFilterIcon,
  MessageSquareIcon,
  PaperclipIcon,
  SearchIcon,
  StarIcon,
} from "lucide-react"

import { Button } from "@/components/ui/button"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuCheckboxItem,
  DropdownMenuItem,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import {
  InputGroup,
  InputGroupAddon,
  InputGroupInput,
} from "@/components/ui/input-group"
import { Spinner } from "@/components/ui/spinner"
import { TitleTooltip } from "@/components/ui/tooltip"
import { postAgentJson } from "@/features/smith/agent/agent-extensions"
import { emitSmithEvent, useSmithEvent } from "@/features/smith/agent/events"
import {
  errorText,
  IconAction,
  REVEAL_ON_HOVER,
} from "@/features/smith/agent/shared"
import { useLatestRef } from "@/features/smith/app-shell-common"
import { buildRequestUrl, fetchJson } from "@/features/smith/app-shell-utils"
import { fullImageUrl } from "@/features/smith/conversation-images"
import { ImageLightbox } from "@/features/smith/image-lightbox"
import type { RightSidebarPluginProps } from "@/features/smith/plugins/contract"
import {
  catalogImageUrl,
  groupImages,
  imageName,
  requestTime,
  tileFit,
  tileRatio,
  withoutNewer,
  withPage,
  withStar,
  type Catalog,
  type CatalogImage,
  type ImageFilter,
  type ImageGroup,
} from "@/features/smith/plugins/images-state"
import { copyTextToClipboard } from "@/lib/clipboard"
import { machineApiUrl } from "@/lib/smith/machine"
import { useMachineId } from "@/lib/smith/machine-context"
import { toast } from "@/lib/smith/toast"
import { cn } from "@/lib/utils"

/** Small, to keep the frame short in which a new page appears. */
const PAGE_SIZE = 30
/** The next page loads this far before its place comes into view. */
const LOAD_MARGIN_PX = 1000
/** The search starts when the user stops typing for this long. */
const SEARCH_MS = 200
/** Closer to the top than this, new images show at once. */
const TOP_PX = 8

const ORIGINS: Array<{ value: ImageFilter["from"]; label: string }> = [
  { value: "all", label: "All images" },
  { value: "agent", label: "This agent" },
  { value: "subagents", label: "Subagents" },
  { value: "user", label: "You" },
]
const NO_FILTER: ImageFilter = { from: "all", starred: false }

type CatalogScope = {
  agentId: string
  viewerContextId: string
  filter: ImageFilter
  /** The text that the images must match. Empty for all. */
  search: string
}

/**
 * The loaded part of the catalog. The changes of it (the next page, a new
 * read) run one after the other, so an old answer never replaces a new one.
 */
function useCatalog(
  { agentId, viewerContextId, filter, search }: CatalogScope,
  active: boolean
) {
  const machineId = useMachineId()
  const queryClient = useQueryClient()
  const queryKey = [
    "smith",
    "images",
    viewerContextId,
    agentId,
    filter.from,
    filter.starred,
    search,
  ]
  const load = (searchParams: { limit: number; before?: string }) =>
    fetchJson<Catalog>(
      buildRequestUrl("/api/plugins/images/list", {
        machineId,
        contextId: viewerContextId,
        agentId,
        searchParams: {
          from: filter.from,
          ...(filter.starred ? { starred: "1" } : {}),
          ...(search ? { q: search } : {}),
          ...searchParams,
        },
      })
    )
  const query = useQuery({
    queryKey,
    queryFn: () => load({ limit: PAGE_SIZE }),
    enabled: active,
    // The events of the server tell when to read it again.
    staleTime: Infinity,
    // The images stay until those of the new search or filter come.
    placeholderData: keepPreviousData,
  })

  const lineRef = React.useRef<Promise<unknown>>(Promise.resolve())
  const change = (next: (catalog: Catalog) => Promise<Catalog>) => {
    const run = async () => {
      const catalog = queryClient.getQueryData<Catalog>(queryKey)
      if (!catalog) return
      queryClient.setQueryData<Catalog>(queryKey, await next(catalog))
    }
    const done = lineRef.current.then(run)
    lineRef.current = done.catch(() => undefined)
    return done
  }

  const [moreFailed, setMoreFailed] = React.useState(false)
  const loadMore = () => {
    setMoreFailed(false)
    change(async (catalog) =>
      catalog.next
        ? withPage(
            catalog,
            await load({ limit: PAGE_SIZE, before: catalog.next })
          )
        : catalog
    ).catch(() => setMoreFailed(true))
  }

  // One read for all that changed while the last one ran. It has as many
  // images as the tab shows already.
  const refreshWaitsRef = React.useRef(false)
  const refresh = () => {
    if (!queryClient.getQueryData(queryKey)) {
      // The first read still runs, and can miss the change: start it again.
      void queryClient.refetchQueries({ queryKey, exact: true })
      return
    }
    if (refreshWaitsRef.current) return
    refreshWaitsRef.current = true
    change((catalog) => {
      refreshWaitsRef.current = false
      return load({ limit: Math.max(PAGE_SIZE, catalog.images.length) })
    }).catch((error: unknown) =>
      console.warn("[smith] could not read the images again:", error)
    )
  }

  const onShow = React.useEffectEvent(() => {
    // A tab that comes back missed the events; the first read is the query's.
    if (query.data && !query.isPlaceholderData) refresh()
  })
  const scope = queryKey.join("\n")
  React.useEffect(() => {
    if (active) onShow()
  }, [active, scope])
  useSmithEvent("smith:agent-extensions", (detail) => {
    if (active && detail.agentId === agentId && detail.kind === "images")
      refresh()
  })

  const star = (image: CatalogImage) => {
    const starred = !image.starred
    queryClient.setQueryData<Catalog>(queryKey, (catalog) =>
      withStar(catalog, image.id, starred)
    )
    // The server tells the clients about the star, also this one.
    postAgentJson(
      machineId,
      viewerContextId,
      agentId,
      "/api/plugins/images/star",
      { id: image.id, starred }
    ).catch((error: unknown) => {
      queryClient.setQueryData<Catalog>(queryKey, (catalog) =>
        withStar(catalog, image.id, !starred)
      )
      toast.error(errorText(error))
    })
  }

  return { query, loadMore, moreFailed, star }
}

export function ImagesTab({
  active,
  agentId,
  viewerContextId,
}: RightSidebarPluginProps) {
  const [filter, setFilter] = React.useState(NO_FILTER)
  if (!agentId) return null
  return (
    <ImagesPanel
      key={agentId}
      active={active}
      agentId={agentId}
      filter={filter}
      onFilterChange={setFilter}
      viewerContextId={viewerContextId}
    />
  )
}

/** The search, which says how many images there are, and the filter. */
function ImagesHeader({
  catalog,
  filter,
  onFilterChange,
  searchText,
  onSearchTextChange,
}: {
  catalog: Catalog | undefined
  filter: ImageFilter
  onFilterChange: (filter: ImageFilter) => void
  searchText: string
  onSearchTextChange: (text: string) => void
}) {
  const origin = ORIGINS.find(({ value }) => value === filter.from)!
  const active = [
    filter.from === "all" ? null : origin.label,
    filter.starred ? "Starred" : null,
  ].filter((label) => label !== null)
  const count = (value: keyof Catalog["counts"]) => (
    <span className="ml-auto pl-4 text-xs text-muted-foreground tabular-nums">
      {catalog?.counts[value].toLocaleString()}
    </span>
  )
  return (
    <header className="flex h-10 shrink-0 items-center gap-1.5 border-b border-border/60 px-1.5">
      <InputGroup className="h-7 min-w-0 flex-1">
        <InputGroupAddon>
          <SearchIcon />
        </InputGroupAddon>
        <InputGroupInput
          type="search"
          value={searchText}
          placeholder={[
            catalog && !searchText
              ? `Search ${catalog.total.toLocaleString()} ${catalog.total === 1 ? "image" : "images"}`
              : "Search images",
            ...active,
          ].join(" · ")}
          aria-label="Search images"
          onChange={(event) => onSearchTextChange(event.target.value)}
          onKeyDown={(event) => {
            if (event.key !== "Escape" || !searchText) return
            event.preventDefault()
            event.stopPropagation()
            onSearchTextChange("")
          }}
        />
        {searchText && catalog ? (
          <InputGroupAddon align="inline-end">
            <span role="status" className="text-xs tabular-nums">
              {catalog.total.toLocaleString()}
            </span>
          </InputGroupAddon>
        ) : null}
      </InputGroup>
      <DropdownMenu>
        <TitleTooltip title="Filter">
          <DropdownMenuTrigger
            render={
              <Button
                size="icon-sm"
                variant="ghost"
                aria-label="Filter images"
                className={cn(
                  active.length > 0 &&
                    "bg-primary/10 text-primary hover:text-primary"
                )}
              >
                <ListFilterIcon />
              </Button>
            }
          />
        </TitleTooltip>
        <DropdownMenuContent align="end" className="min-w-52">
          <DropdownMenuRadioGroup
            value={filter.from}
            onValueChange={(from) => onFilterChange({ ...filter, from })}
          >
            {ORIGINS.map(({ value, label }) => (
              <DropdownMenuRadioItem key={value} value={value} closeOnClick>
                {label}
                {count(value)}
              </DropdownMenuRadioItem>
            ))}
          </DropdownMenuRadioGroup>
          <DropdownMenuSeparator />
          <DropdownMenuCheckboxItem
            checked={filter.starred}
            closeOnClick
            onCheckedChange={(starred) =>
              onFilterChange({ ...filter, starred })
            }
          >
            Starred only
            {count("starred")}
          </DropdownMenuCheckboxItem>
        </DropdownMenuContent>
      </DropdownMenu>
    </header>
  )
}

/** The menu of an image, at its button or at the pointer. */
type ImageMenu = {
  image: CatalogImage
  anchor: { getBoundingClientRect: () => DOMRect }
}

function ImagesPanel({
  active,
  agentId,
  filter,
  onFilterChange,
  viewerContextId,
}: Omit<CatalogScope, "search"> & {
  active: boolean
  onFilterChange: (filter: ImageFilter) => void
}) {
  const machineId = useMachineId()
  const [searchText, setSearchText] = React.useState("")
  const [search, setSearch] = React.useState("")
  const { query, loadMore, moreFailed, star } = useCatalog(
    { agentId, viewerContextId, filter, search },
    active
  )
  const catalog = query.data

  // The newest entry that shows while newer ones wait; null at the top.
  const [held, setHeld] = React.useState<number | null>(null)
  const [scroller, setScroller] = React.useState<HTMLElement | null>(null)
  const scrollTopRef = React.useRef(0)
  const images = catalog ? withoutNewer(catalog.images, held) : []
  const waiting = catalog ? catalog.images.length - images.length : 0
  const hold = () => {
    const newest = images[0]
    if (newest) setHeld((current) => current ?? Number(newest.entryId))
  }
  const onScroll = () => {
    if (!active || !scroller) return
    scrollTopRef.current = scroller.scrollTop
    if (scroller.scrollTop > TOP_PX) hold()
    else setHeld(null)
  }
  // A hidden element loses its scroll position.
  React.useLayoutEffect(() => {
    if (active && scroller) scroller.scrollTop = scrollTopRef.current
  }, [active, scroller])
  const showNewest = () => {
    scroller?.scrollTo({ top: 0 })
    setHeld(null)
  }
  const changeFilter = (next: ImageFilter) => {
    showNewest()
    onFilterChange(next)
  }
  const applySearch = React.useEffectEvent(() => {
    const next = searchText.trim()
    if (next === search) return
    showNewest()
    setSearch(next)
  })
  React.useEffect(() => {
    const timer = window.setTimeout(applySearch, searchText ? SEARCH_MS : 0)
    return () => window.clearTimeout(timer)
  }, [searchText])

  const [openIndex, setOpenIndex] = React.useState<number | null>(null)
  const [menu, setMenu] = React.useState<ImageMenu | null>(null)
  const [menuOpen, setMenuOpen] = React.useState(false)

  const goToMessage = (image: CatalogImage) => {
    if (image.agentId === agentId)
      emitSmithEvent("smith:show-message", {
        machineId,
        agentId,
        entryId: image.entryId,
      })
    else emitSmithEvent("smith:open-agent", { agentId: image.agentId })
  }
  const addToMessage = async (image: CatalogImage) => {
    try {
      const response = await fetch(
        machineApiUrl(machineId, catalogImageUrl(image))
      )
      if (!response.ok) throw new Error("Could not load the image")
      const blob = await response.blob()
      emitSmithEvent("smith:add-images", {
        machineId,
        agentId,
        files: [new File([blob], imageName(image), { type: blob.type })],
      })
    } catch (error) {
      toast.error(errorText(error))
    }
  }

  const actionsRef = useLatestRef<TileActions>({
    onAdd: (image) => void addToMessage(image),
    onGo: goToMessage,
    onMenu: (image, anchor) => {
      setMenu({ image, anchor })
      setMenuOpen(true)
    },
    onOpen: (image) => {
      // The images keep their places while the lightbox shows them.
      hold()
      setOpenIndex(images.findIndex(({ id }) => id === image.id))
    },
    onStar: star,
  })
  // They stay the same, so a new page does not render the tiles again.
  const [actions] = React.useState<TileActions>(() => ({
    onAdd: (image) => actionsRef.current.onAdd(image),
    onGo: (image) => actionsRef.current.onGo(image),
    onMenu: (image, anchor) => actionsRef.current.onMenu(image, anchor),
    onOpen: (image) => actionsRef.current.onOpen(image),
    onStar: (image) => actionsRef.current.onStar(image),
  }))

  return (
    <div className="flex h-full min-h-0 flex-col bg-background">
      {catalog?.all === 0 ? null : (
        <ImagesHeader
          catalog={catalog}
          filter={filter}
          onFilterChange={changeFilter}
          searchText={searchText}
          onSearchTextChange={setSearchText}
        />
      )}
      <div className="relative min-h-0 flex-1">
        <div
          ref={setScroller}
          data-images-scroller="true"
          className="h-full overflow-y-auto [overflow-anchor:none]"
          onScroll={onScroll}
          onKeyDown={moveBetweenImages}
        >
          {query.isError && !catalog ? (
            <div className="flex flex-col items-center gap-2 px-4 py-8 text-center text-sm text-muted-foreground">
              Could not load the images.
              <Button
                size="sm"
                variant="outline"
                onClick={() => void query.refetch()}
              >
                Try again
              </Button>
            </div>
          ) : !catalog ? (
            <div
              role="status"
              aria-label="Loading images"
              className="flex animate-in justify-center py-8 delay-200 duration-200 fade-in-0 fill-mode-both"
            >
              <Spinner />
            </div>
          ) : images.length === 0 ? (
            <div className="flex flex-col items-center gap-2 px-4 py-8 text-center text-sm text-balance text-muted-foreground">
              {catalog.all === 0 ? (
                "No images yet. The screenshots that the agent looks at, and the images that you send, appear here."
              ) : (
                <>
                  {search
                    ? `No image matches “${search}”.`
                    : filter.starred
                      ? "No starred images here. Star the ones that you want to find again."
                      : "No images here."}
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={() => {
                      setSearchText("")
                      changeFilter(NO_FILTER)
                    }}
                  >
                    Show all images
                  </Button>
                </>
              )}
            </div>
          ) : (
            <ImageGroups
              actions={actions}
              groups={groupImages(images, catalog.requests)}
              machineId={machineId}
            />
          )}
          {/* This box stays: WebKit styles all images again when a sibling of
              theirs comes or goes. */}
          <div>
            {catalog?.next ? (
              <LoadMore
                cursor={catalog.next}
                failed={moreFailed}
                onLoad={loadMore}
                scroller={scroller}
              />
            ) : null}
          </div>
        </div>
        {waiting > 0 && openIndex === null ? (
          <Button
            size="sm"
            variant="outline"
            className="absolute top-2 left-1/2 -translate-x-1/2 bg-popover shadow-md hover:bg-muted dark:bg-popover dark:hover:bg-muted"
            onClick={showNewest}
          >
            <ArrowUpIcon />
            {waiting === 1 ? "1 new image" : `${waiting} new images`}
          </Button>
        ) : null}
      </div>

      <DropdownMenu open={menuOpen} onOpenChange={setMenuOpen}>
        <DropdownMenuContent anchor={menu?.anchor} className="w-52">
          {menu ? (
            <ImageMenuItems
              actions={actions}
              // The star can change while the menu shows.
              image={
                images.find(({ id }) => id === menu.image.id) ?? menu.image
              }
              machineId={machineId}
              ofSubagent={menu.image.agentId !== agentId}
            />
          ) : null}
        </DropdownMenuContent>
      </DropdownMenu>

      {openIndex !== null && catalog ? (
        <CatalogLightbox
          count={catalog.total - waiting}
          images={images}
          index={openIndex}
          machineId={machineId}
          actions={actions}
          agentId={agentId}
          onClose={() => {
            setOpenIndex(null)
            if (scrollTopRef.current <= TOP_PX) setHeld(null)
          }}
          onIndexChange={setOpenIndex}
          onLoadMore={catalog.next && !moreFailed ? loadMore : undefined}
        />
      ) : null}
    </div>
  )
}

type TileActions = {
  onAdd: (image: CatalogImage) => void
  onGo: (image: CatalogImage) => void
  onMenu: (image: CatalogImage, anchor: ImageMenu["anchor"]) => void
  onOpen: (image: CatalogImage) => void
  onStar: (image: CatalogImage) => void
}

/** Loads the next page before its place comes into view. */
function LoadMore({
  cursor,
  failed,
  onLoad,
  scroller,
}: {
  /** The page to load: the next one can be in view already. */
  cursor: string
  failed: boolean
  onLoad: () => void
  scroller: HTMLElement | null
}) {
  const ref = React.useRef<HTMLDivElement | null>(null)
  const load = React.useEffectEvent(onLoad)
  React.useEffect(() => {
    if (!ref.current || !scroller) return
    const observer = new IntersectionObserver(
      (entries) => {
        if (!entries.some((entry) => entry.isIntersecting)) return
        observer.disconnect()
        load()
      },
      { root: scroller, rootMargin: `${LOAD_MARGIN_PX}px 0px` }
    )
    observer.observe(ref.current)
    return () => observer.disconnect()
  }, [cursor, scroller])
  return (
    <div ref={ref} className="flex h-14 items-center justify-center">
      {failed ? (
        <Button size="sm" variant="ghost" onClick={onLoad}>
          Could not load more. Try again
        </Button>
      ) : (
        <Spinner />
      )}
    </div>
  )
}

function ImageGroups({
  actions,
  groups,
  machineId,
}: {
  actions: TileActions
  groups: Array<ImageGroup>
  machineId: string
}) {
  return (
    <div className="@container flex flex-col gap-6 px-3 py-3">
      {groups.map(({ key, request, images }) => (
        <section key={key} className="min-w-0">
          {request ? (
            <header className="mb-2 flex min-w-0 flex-col gap-x-3 @md:flex-row @md:items-baseline">
              <h3 className="line-clamp-2 min-w-0 text-sm wrap-anywhere @md:flex-1">
                {request.text.replace(/\s+/g, " ") || "Image"}
              </h3>
              {request.at ? (
                <time
                  dateTime={new Date(request.at).toISOString()}
                  className="shrink-0 text-xs text-muted-foreground tabular-nums"
                >
                  {requestTime(request.at)}
                </time>
              ) : null}
            </header>
          ) : null}
          <ul className="grid grid-cols-[repeat(auto-fill,minmax(min(100%,8.5rem),1fr))] gap-x-3 gap-y-3 @2xl:grid-cols-[repeat(auto-fill,minmax(13rem,1fr))]">
            {images.map((image) => (
              <ImageTile
                key={image.id}
                actions={actions}
                image={image}
                machineId={machineId}
              />
            ))}
          </ul>
        </section>
      ))}
    </div>
  )
}

/** The buttons over an image: readable on each image, and not on touch. */
const OVER_IMAGE = cn(
  "border-border/60 bg-background/90 shadow-xs hover:bg-background dark:hover:bg-background",
  REVEAL_ON_HOVER
)

const ImageTile = React.memo(function ImageTile({
  actions,
  image,
  machineId,
}: {
  actions: TileActions
  image: CatalogImage
  machineId: string
}) {
  const [failed, setFailed] = React.useState(false)
  const name = imageName(image)
  return (
    <li
      className="group/row min-w-0"
      onContextMenu={(event) => {
        event.preventDefault()
        const point = new DOMRect(event.clientX, event.clientY, 0, 0)
        actions.onMenu(image, { getBoundingClientRect: () => point })
      }}
    >
      <div className="relative">
        <button
          type="button"
          data-catalog-image={image.id}
          aria-label={`Open ${name}`}
          className="relative block w-full cursor-zoom-in overflow-hidden rounded-md bg-muted/50 ring-1 ring-border/70 outline-none focus-visible:ring-3 focus-visible:ring-ring/60"
          style={{ aspectRatio: tileRatio(image) }}
          onClick={() => actions.onOpen(image)}
        >
          {failed ? (
            <span className="flex size-full items-center justify-center text-muted-foreground">
              <ImageOffIcon className="size-5" />
            </span>
          ) : (
            <img
              src={machineApiUrl(
                machineId,
                `${catalogImageUrl(image)}?size=thumb`
              )}
              alt=""
              loading="lazy"
              decoding="async"
              draggable={false}
              // Out of the flow: else WebKit lays out the grid for each image.
              className={cn("absolute inset-0 size-full", tileFit(image))}
              onError={() => setFailed(true)}
            />
          )}
        </button>
        <div className="absolute top-1.5 right-1.5 flex gap-1">
          <IconAction
            label={
              image.subagent === undefined
                ? "Go to message"
                : "Open the subagent"
            }
            icon={<MessageSquareIcon />}
            size="icon-xs"
            className={cn(OVER_IMAGE, "[@media(hover:none)]:hidden")}
            onClick={() => actions.onGo(image)}
          />
          <IconAction
            label="Add to message"
            icon={<PaperclipIcon />}
            size="icon-xs"
            className={cn(OVER_IMAGE, "[@media(hover:none)]:hidden")}
            onClick={() => actions.onAdd(image)}
          />
          <IconAction
            label={image.starred ? "Remove the star" : "Star"}
            icon={
              <StarIcon
                className={cn(image.starred && "fill-amber-400 text-amber-500")}
              />
            }
            pressed={image.starred}
            size="icon-xs"
            className={cn(
              OVER_IMAGE,
              image.starred ? "opacity-100" : "[@media(hover:none)]:hidden"
            )}
            onClick={() => actions.onStar(image)}
          />
        </div>
      </div>
      <div className="flex min-w-0 items-center gap-1">
        <TitleTooltip title={image.path ?? name} className="wrap-anywhere">
          <span className="min-w-0 flex-1 truncate py-1 text-xs">{name}</span>
        </TitleTooltip>
        <Button
          type="button"
          size="icon-xs"
          variant="ghost"
          aria-label={`Actions of ${name}`}
          aria-haspopup="menu"
          className={cn(
            "-mr-1 shrink-0 text-muted-foreground pointer-coarse:size-9",
            REVEAL_ON_HOVER
          )}
          onClick={(event) => actions.onMenu(image, event.currentTarget)}
        >
          <EllipsisIcon />
        </Button>
      </div>
      {image.subagent ? (
        <p className="-mt-0.5 flex min-w-0 items-center gap-1 text-xs text-muted-foreground">
          <DiagramFlowVerticalIcon
            aria-label="Subagent"
            className="size-3 shrink-0"
          />
          <span className="min-w-0 truncate">{image.subagent}</span>
        </p>
      ) : null}
    </li>
  )
})

function ImageMenuItems({
  actions,
  image,
  machineId,
  ofSubagent,
}: {
  actions: TileActions
  image: CatalogImage
  machineId: string
  ofSubagent: boolean
}) {
  const { path } = image
  return (
    <>
      <DropdownMenuItem onClick={() => actions.onStar(image)}>
        <StarIcon />
        {image.starred ? "Remove the star" : "Star"}
      </DropdownMenuItem>
      <DropdownMenuItem onClick={() => actions.onGo(image)}>
        {ofSubagent ? <DiagramFlowVerticalIcon /> : <MessageSquareIcon />}
        {ofSubagent ? "Open the subagent" : "Go to message"}
      </DropdownMenuItem>
      <DropdownMenuItem onClick={() => actions.onAdd(image)}>
        <PaperclipIcon />
        Add to message
      </DropdownMenuItem>
      <DropdownMenuItem
        render={
          <a
            href={machineApiUrl(machineId, fullUrl(image))}
            download={imageName(image)}
          />
        }
      >
        <DownloadIcon />
        Download
      </DropdownMenuItem>
      {path ? (
        <DropdownMenuItem
          onClick={() =>
            void copyTextToClipboard(path).then(
              () => toast.success("Path copied"),
              (error: unknown) => toast.error(errorText(error))
            )
          }
        >
          <CopyIcon />
          Copy path
        </DropdownMenuItem>
      ) : null}
    </>
  )
}

function fullUrl(image: CatalogImage) {
  const url = catalogImageUrl(image)
  return fullImageUrl(url) ?? url
}

/** The lightbox of the conversation, over the images of the filter. */
function CatalogLightbox({
  actions,
  agentId,
  count,
  images,
  index: wanted,
  machineId,
  onClose,
  onIndexChange,
  onLoadMore,
}: {
  actions: TileActions
  agentId: string
  /** Also the images that are not loaded yet. */
  count: number
  images: ReadonlyArray<CatalogImage>
  index: number
  machineId: string
  onClose: () => void
  onIndexChange: (index: number) => void
  onLoadMore: (() => void) | undefined
}) {
  // An image can go from the filter, as when its star goes.
  const index = Math.min(wanted, count - 1)
  const image = images[index]
  const loaded = images.length
  const needsMore = Boolean(onLoadMore) && index + 5 > loaded
  const loadMore = React.useEffectEvent(() => onLoadMore?.())
  React.useEffect(() => {
    if (needsMore) loadMore()
  }, [needsMore, loaded])
  const empty = count === 0
  const close = React.useEffectEvent(onClose)
  React.useEffect(() => {
    if (empty) close()
  }, [empty])
  const imageAt = (position: number) => {
    const other = images[position]
    return other
      ? {
          key: other.id,
          src: machineApiUrl(machineId, catalogImageUrl(other)),
          fullSrc: machineApiUrl(machineId, fullUrl(other)),
          alt: imageName(other),
        }
      : null
  }
  const shown = imageAt(index)
  return (
    <ImageLightbox
      open={!empty}
      onOpenChange={(open) => {
        if (!open) onClose()
      }}
      imageSrc={shown?.src ?? null}
      fullImageSrc={shown?.fullSrc}
      imageAlt={shown?.alt ?? "Image"}
      downloadName={shown?.alt}
      title="Images"
      description="The images of this agent. Use the arrow keys to go to the previous or next image."
      emptyState={
        onLoadMore ? <Spinner aria-label="Loading" /> : "Could not load it."
      }
      caption={
        image
          ? [imageName(image), image.subagent].filter(Boolean).join(" · ")
          : null
      }
      index={index}
      count={count}
      onIndexChange={onIndexChange}
      imageAt={imageAt}
      actions={
        image ? (
          <>
            <LightboxAction
              label={image.starred ? "Remove the star" : "Star"}
              icon={
                <StarIcon
                  className={cn(
                    image.starred && "fill-amber-400 text-amber-400"
                  )}
                />
              }
              onClick={() => actions.onStar(image)}
            />
            <LightboxAction
              label="Add to message"
              icon={<PaperclipIcon />}
              onClick={() => {
                onClose()
                actions.onAdd(image)
              }}
            />
            <LightboxAction
              label={
                image.agentId === agentId
                  ? "Go to message"
                  : "Open the subagent"
              }
              icon={<MessageSquareIcon />}
              onClick={() => {
                onClose()
                actions.onGo(image)
              }}
            />
          </>
        ) : null
      }
    />
  )
}

function LightboxAction({
  icon,
  label,
  onClick,
}: {
  icon: React.ReactNode
  label: string
  onClick: () => void
}) {
  return (
    <TitleTooltip title={label} side="bottom">
      <Button
        variant="ghost"
        size="icon"
        aria-label={label}
        className="border border-white/15 bg-black/55 text-white hover:bg-black/80 hover:text-white"
        onClick={onClick}
      >
        {icon}
      </Button>
    </TitleTooltip>
  )
}

/** The arrow keys go from image to image, also to the row above or below. */
function moveBetweenImages(event: React.KeyboardEvent<HTMLElement>) {
  if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return
  const from = event.target
  if (!(from instanceof HTMLElement) || !from.dataset.catalogImage) return
  const all = Array.from(
    event.currentTarget.querySelectorAll<HTMLElement>("[data-catalog-image]")
  )
  const at = all.indexOf(from)
  const { left, top } = from.getBoundingClientRect()
  /** The nearest image of the next row, in reading order from this one. */
  const inRow = (others: Array<HTMLElement>, below: boolean) => {
    let best: { element: HTMLElement; row: number; distance: number } | null =
      null
    for (const element of others) {
      const rect = element.getBoundingClientRect()
      if (below ? rect.top <= top : rect.top >= top) continue
      best ??= { element, row: rect.top, distance: Infinity }
      if (rect.top !== best.row) break
      const distance = Math.abs(rect.left - left)
      if (distance < best.distance) best = { element, row: rect.top, distance }
    }
    return best?.element
  }
  const next =
    event.key === "ArrowRight"
      ? all[at + 1]
      : event.key === "ArrowLeft"
        ? all[at - 1]
        : event.key === "ArrowDown"
          ? inRow(all.slice(at + 1), true)
          : event.key === "ArrowUp"
            ? inRow(all.slice(0, at).reverse(), false)
            : undefined
  if (!event.key.startsWith("Arrow")) return
  // Also at the first and last image: the key does not go to the sidebar.
  event.preventDefault()
  if (next) next.focus()
  // The header of the first group is above its images.
  else if (event.key === "ArrowUp") event.currentTarget.scrollTop = 0
}
