/**
 * The images of one turn, as in the conversation: the message of the user
 * with its images, then what the agent looked at. Each subagent is one row,
 * and a file that the agent looked at many times is one image.
 */
import * as React from "react"
import { BotIcon, ChevronRightIcon, MessageSquareIcon } from "lucide-react"

import { IconAction } from "@/features/smith/agent/shared"
import { emitSmithEvent } from "@/features/smith/agent/events"
import {
  CatalogLightbox,
  ImageTile,
  moveBetweenImages,
  useImageActions,
  type TileActions,
} from "@/features/smith/plugins/images-parts"
import {
  isTall,
  requestTime,
  turnImages,
  type Catalog,
  type CatalogImage,
  type CatalogRequest,
  type ImageStack,
} from "@/features/smith/plugins/images-state"
import { useMachineId } from "@/lib/smith/machine-context"
import { cn } from "@/lib/utils"

/** Closer to the top than this, the user does not read further down. */
const TOP_PX = 8

export function TurnView({
  active,
  agentId,
  catalog,
  onReading,
  onStar,
}: {
  active: boolean
  agentId: string
  /** The images of the turn. */
  catalog: Catalog
  /** The user reads this turn: a new one must not take its place. */
  onReading: (reading: boolean) => void
  onStar: (image: CatalogImage) => void
}) {
  const machineId = useMachineId()
  const request = catalog.requests.at(0)
  const { yours, agent, subagents } = turnImages(catalog.images)
  const stacks = [agent, ...subagents.map((subagent) => subagent.stacks)].flat()
  // The lightbox goes through all of them, in the order of the page.
  const images = [...yours, ...stacks.flatMap(({ versions }) => versions)]

  const scrollerRef = React.useRef<HTMLDivElement>(null)
  const scrollTopRef = React.useRef(0)
  // A hidden element loses its scroll position.
  React.useLayoutEffect(() => {
    if (active && scrollerRef.current)
      scrollerRef.current.scrollTop = scrollTopRef.current
  }, [active])

  const [openId, setOpenId] = React.useState<string | null>(null)
  const openIndex = images.findIndex(({ id }) => id === openId)
  const { actions, menuElement } = useImageActions({
    agentId,
    images,
    onOpen: (image) => {
      onReading(true)
      setOpenId(image.id)
    },
    onStar,
  })
  const versionOf = (image: CatalogImage) => {
    const versions = stacks.find((stack) =>
      stack.versions.some(({ id }) => id === image.id)
    )?.versions
    if (!versions || versions.length < 2) return undefined
    const at = versions.findIndex(({ id }) => id === image.id)
    return `Version ${versions.length - at} of ${versions.length}`
  }

  return (
    <>
      <div
        ref={scrollerRef}
        data-images-turn={request?.id}
        className="h-full overflow-y-auto"
        onKeyDown={moveBetweenImages}
        onScroll={(event) => {
          if (!active) return
          scrollTopRef.current = event.currentTarget.scrollTop
          onReading(scrollTopRef.current > TOP_PX)
        }}
      >
        <div className="@container flex flex-col gap-4 p-3">
          <UserMessage
            actions={actions}
            agentId={agentId}
            images={yours}
            machineId={machineId}
            request={request}
          />
          {agent.length > 0 ? (
            <section aria-label="Images of the agent">
              <h3 className="mb-2 flex items-center gap-1.5 text-sm font-semibold">
                <BotIcon className="size-4 text-muted-foreground" />
                Agent
                <span className="font-normal text-muted-foreground tabular-nums">
                  {agent.length}
                </span>
              </h3>
              <Stacks actions={actions} machineId={machineId} stacks={agent} />
            </section>
          ) : null}
          {subagents.length > 0 ? (
            <div className="flex flex-col gap-2">
              {subagents.map((subagent) => (
                <Subagent
                  key={subagent.id}
                  actions={actions}
                  // Without other images, a closed row would be all there is.
                  defaultOpen={agent.length === 0 && subagents.length === 1}
                  machineId={machineId}
                  subagent={subagent}
                />
              ))}
            </div>
          ) : null}
        </div>
      </div>
      {menuElement}
      {openIndex >= 0 ? (
        <CatalogLightbox
          actions={actions}
          agentId={agentId}
          count={images.length}
          images={images}
          index={openIndex}
          machineId={machineId}
          noteOf={versionOf}
          onClose={() => {
            setOpenId(null)
            onReading(scrollTopRef.current > TOP_PX)
          }}
          onIndexChange={(index) => setOpenId(images[index]?.id ?? null)}
        />
      ) : null}
    </>
  )
}

/** The message that began the turn, as in the conversation. */
function UserMessage({
  actions,
  agentId,
  images,
  machineId,
  request,
}: {
  actions: TileActions
  agentId: string
  images: Array<CatalogImage>
  machineId: string
  request: CatalogRequest | undefined
}) {
  const text = request?.text.replace(/\s+/g, " ").trim()
  if (!text && images.length === 0) return null
  const tall = images.length === 1 && isTall(images[0])
  return (
    <section
      aria-label="Your message"
      className="ml-auto flex max-w-[88%] flex-col items-end"
    >
      <div
        className={cn(
          "max-w-full rounded-[20px] bg-primary p-2.5 text-sm text-primary-foreground corner-round",
          images.length > 0 && (tall ? "w-56" : "w-md")
        )}
      >
        {images.length > 0 ? (
          <ul
            className={cn(
              "grid gap-2",
              images.length > 1 && "grid-cols-2 items-start"
            )}
          >
            {images.map((image) => (
              <ImageTile
                key={image.id}
                actions={actions}
                className="[&_[data-catalog-image]]:rounded-lg [&_[data-catalog-image]]:bg-background [&_[data-catalog-image]]:ring-0"
                image={image}
                machineId={machineId}
                whole={images.length === 1}
              />
            ))}
          </ul>
        ) : null}
        {text ? (
          <p
            className={cn(
              "line-clamp-4 px-1.5 wrap-anywhere",
              images.length > 0 && "mt-2"
            )}
          >
            {text}
          </p>
        ) : null}
      </div>
      {request ? (
        <div className="mt-1 flex items-center gap-1 text-xs text-muted-foreground tabular-nums">
          {request.at ? (
            <time dateTime={new Date(request.at).toISOString()}>
              {requestTime(request.at)}
            </time>
          ) : null}
          <IconAction
            label="Go to message"
            icon={<MessageSquareIcon />}
            size="icon-xs"
            onClick={() =>
              emitSmithEvent("smith:show-message", {
                machineId,
                agentId,
                entryId: request.id,
              })
            }
          />
        </div>
      ) : null}
    </section>
  )
}

/** The newest image is large: it is most often the result. */
function Stacks({
  actions,
  machineId,
  stacks,
}: {
  actions: TileActions
  machineId: string
  stacks: Array<ImageStack>
}) {
  return (
    <ul className="grid grid-cols-2 items-start gap-2.5 @2xl:grid-cols-3 @5xl:grid-cols-4">
      {stacks.map(({ image, versions }, index) => {
        const large = index === 0 && !isTall(image)
        return (
          <ImageTile
            key={image.path ?? image.id}
            actions={actions}
            className={large ? "col-span-full max-w-3xl" : undefined}
            image={image}
            machineId={machineId}
            versions={versions.length}
            whole={large}
          />
        )
      })}
    </ul>
  )
}

function Subagent({
  actions,
  defaultOpen,
  machineId,
  subagent: { count, stacks, title },
}: {
  actions: TileActions
  defaultOpen: boolean
  machineId: string
  subagent: ReturnType<typeof turnImages>["subagents"][number]
}) {
  const [open, setOpen] = React.useState(defaultOpen)
  return (
    <section className="rounded-lg border">
      <button
        type="button"
        aria-expanded={open}
        data-images-subagent
        className="flex h-9 w-full items-center gap-2 rounded-lg px-2.5 text-left text-sm outline-none hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring/50 pointer-coarse:h-11"
        onClick={() => setOpen(!open)}
      >
        <BotIcon className="size-4 shrink-0 text-muted-foreground" />
        <span className="min-w-0 flex-1 truncate">{title}</span>
        <span className="text-xs text-muted-foreground tabular-nums">
          {count}
        </span>
        <ChevronRightIcon
          className={cn(
            "size-4 shrink-0 text-muted-foreground transition-transform",
            open && "rotate-90"
          )}
        />
      </button>
      {open ? (
        <div className="px-2.5 pt-1.5 pb-2.5">
          <Stacks actions={actions} machineId={machineId} stacks={stacks} />
        </div>
      ) : null}
    </section>
  )
}
