import * as React from "react"
import {
  keepPreviousData,
  useQuery,
  useQueryClient,
} from "@tanstack/react-query"
import { ArrowUpIcon, ChevronRightIcon } from "lucide-react"

import { Button } from "@/components/ui/button"
import { Spinner } from "@/components/ui/spinner"
import { useSmithEvent } from "@/features/smith/agent/events"
import { dayTime } from "@/features/smith/agent/day-time"
import {
  useImagesApi,
  type ImagesScope,
} from "@/features/smith/plugins/images-data"
import {
  CatalogLightbox,
  ImageTile,
  moveBetweenImages,
  useImageActions,
  type TileActions,
} from "@/features/smith/plugins/images-parts"
import {
  groupImages,
  withoutNewer,
  withPage,
  type Catalog,
  type ImageFilter,
  type ImageGroup,
} from "@/features/smith/plugins/images-state"
import { useMachineId } from "@/lib/smith/machine-context"

const PAGE_SIZE = 30
const LOAD_MARGIN_PX = 1000
const TOP_PX = 8

function useCatalog(
  scope: ImagesScope,
  { search, starred }: ImageFilter,
  active: boolean
) {
  const { agentId } = scope
  const api = useImagesApi(scope)
  const queryClient = useQueryClient()
  const queryKey = [...api.key, "list", starred, search]
  const load = (searchParams: { limit: number; before?: string }) =>
    api.list({
      ...(starred ? { starred: "1" } : {}),
      ...(search ? { q: search } : {}),
      ...searchParams,
      limit: String(searchParams.limit),
    })
  const query = useQuery({
    queryKey,
    queryFn: () => load({ limit: PAGE_SIZE }),
    enabled: active,
    staleTime: Infinity,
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

  const refreshWaitsRef = React.useRef(false)
  const refresh = () => {
    if (!queryClient.getQueryData(queryKey)) {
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
    if (query.data && !query.isPlaceholderData) refresh()
  })
  const shown = queryKey.join("\n")
  React.useEffect(() => {
    if (active) onShow()
  }, [active, shown])
  useSmithEvent("smith:agent-extensions", (detail) => {
    if (active && detail.agentId === agentId && detail.kind === "images")
      refresh()
  })

  return { query, loadMore, moreFailed, star: api.star }
}

export function ImageResults({
  active,
  filter,
  onOpenTurn,
  onTotal,
  scope,
}: {
  active: boolean
  filter: ImageFilter
  onOpenTurn: (id: string) => void
  onTotal: (total: number | undefined) => void
  scope: ImagesScope
}) {
  const { agentId } = scope
  const machineId = useMachineId()
  const { query, loadMore, moreFailed, star } = useCatalog(
    scope,
    filter,
    active
  )
  const catalog = query.data
  const total = catalog?.total
  const tellTotal = React.useEffectEvent(onTotal)
  React.useEffect(() => tellTotal(total), [total])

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
  React.useLayoutEffect(() => {
    if (active && scroller) scroller.scrollTop = scrollTopRef.current
  }, [active, scroller])
  const showNewest = () => {
    scroller?.scrollTo({ top: 0 })
    setHeld(null)
  }
  const onFilter = React.useEffectEvent(showNewest)
  React.useLayoutEffect(() => onFilter(), [filter.search, filter.starred])

  const [openIndex, setOpenIndex] = React.useState<number | null>(null)
  const { actions, menuElement } = useImageActions({
    agentId,
    images,
    onOpen: (image) => {
      hold()
      setOpenIndex(images.findIndex(({ id }) => id === image.id))
    },
    onStar: star,
  })

  return (
    <div className="relative h-full">
      <div
        ref={setScroller}
        data-images-scroller="true"
        className="h-full overflow-y-auto [overflow-anchor:none]"
        onScroll={onScroll}
        onKeyDown={moveBetweenImages}
      >
        {query.isError && !catalog ? (
          <LoadFailed onRetry={() => void query.refetch()} />
        ) : !catalog ? (
          <LoadingImages />
        ) : images.length === 0 ? (
          <p className="px-4 py-8 text-center text-sm text-balance text-muted-foreground">
            {filter.search
              ? `No image matches “${filter.search}”.`
              : "No starred images. Star the ones that you want to find again."}
          </p>
        ) : (
          <ImageGroups
            actions={actions}
            groups={groupImages(images, catalog.requests)}
            machineId={machineId}
            onOpenTurn={onOpenTurn}
          />
        )}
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
      {menuElement}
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

export function LoadFailed({ onRetry }: { onRetry: () => void }) {
  return (
    <div className="flex flex-col items-center gap-2 px-4 py-8 text-center text-sm text-muted-foreground">
      Could not load the images.
      <Button size="sm" variant="outline" onClick={onRetry}>
        Try again
      </Button>
    </div>
  )
}

export function LoadingImages() {
  return (
    <div
      role="status"
      aria-label="Loading images"
      className="flex animate-in justify-center py-8 delay-200 duration-200 fade-in-0 fill-mode-both"
    >
      <Spinner />
    </div>
  )
}

function LoadMore({
  cursor,
  failed,
  onLoad,
  scroller,
}: {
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
  onOpenTurn,
}: {
  actions: TileActions
  groups: Array<ImageGroup>
  machineId: string
  onOpenTurn: (id: string) => void
}) {
  return (
    <div className="@container flex flex-col gap-6 px-3 py-3">
      {groups.map(({ key, request, images }) => (
        <section key={key} className="min-w-0">
          {request ? (
            <button
              type="button"
              data-open-turn={request.id}
              className="-mx-1.5 mb-1.5 flex w-[calc(100%+0.75rem)] min-w-0 items-baseline gap-2 rounded-md px-1.5 py-1 text-left outline-none hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring/50"
              onClick={() => onOpenTurn(request.id)}
            >
              <span className="line-clamp-2 min-w-0 flex-1 text-sm wrap-anywhere">
                {request.text.replace(/\s+/g, " ") || "Image"}
              </span>
              {request.at ? (
                <time
                  dateTime={new Date(request.at).toISOString()}
                  className="shrink-0 text-xs text-muted-foreground tabular-nums"
                >
                  {dayTime(request.at)}
                </time>
              ) : null}
              <ChevronRightIcon className="size-3.5 shrink-0 self-center text-muted-foreground" />
            </button>
          ) : null}
          <ul className="grid grid-cols-[repeat(auto-fill,minmax(min(100%,8.5rem),1fr))] gap-x-3 gap-y-3 @2xl:grid-cols-[repeat(auto-fill,minmax(13rem,1fr))]">
            {images.map((image) => (
              <ImageTile
                key={image.id}
                actions={actions}
                image={image}
                machineId={machineId}
                named
              />
            ))}
          </ul>
        </section>
      ))}
    </div>
  )
}
