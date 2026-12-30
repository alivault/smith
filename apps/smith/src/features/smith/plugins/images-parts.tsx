/**
 * The parts that the turn and the search of the Images tab share: the tile of
 * an image, what the user can do with it, and the lightbox.
 */
import * as React from "react"
import {
  BotIcon,
  CopyIcon,
  DownloadIcon,
  EllipsisIcon,
  ImageOffIcon,
  MessageSquareIcon,
  PaperclipIcon,
  StarIcon,
} from "lucide-react"

import { Button } from "@/components/ui/button"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
} from "@/components/ui/dropdown-menu"
import { Spinner } from "@/components/ui/spinner"
import { TitleTooltip } from "@/components/ui/tooltip"
import { emitSmithEvent } from "@/features/smith/agent/events"
import {
  errorText,
  IconAction,
  REVEAL_ON_HOVER,
} from "@/features/smith/agent/shared"
import { useLatestRef } from "@/features/smith/app-shell-common"
import { fullImageUrl } from "@/features/smith/conversation-images"
import { ImageLightbox } from "@/features/smith/image-lightbox"
import {
  catalogImageUrl,
  imageName,
  tileFit,
  tileRatio,
  wholeRatio,
  type CatalogImage,
} from "@/features/smith/plugins/images-state"
import { copyTextToClipboard } from "@/lib/clipboard"
import { machineApiUrl } from "@/lib/smith/machine"
import { useMachineId } from "@/lib/smith/machine-context"
import { toast } from "@/lib/smith/toast"
import { cn } from "@/lib/utils"

export type TileActions = {
  onAdd: (image: CatalogImage) => void
  onGo: (image: CatalogImage) => void
  onMenu: (image: CatalogImage, anchor: ImageMenu["anchor"]) => void
  onOpen: (image: CatalogImage) => void
  onStar: (image: CatalogImage) => void
}

/** The menu of an image, at its button or at the pointer. */
type ImageMenu = {
  image: CatalogImage
  anchor: { getBoundingClientRect: () => DOMRect }
}

/**
 * What the user can do with an image of a list, and the menu that has it.
 * The actions stay the same, so a new page does not render the tiles again.
 */
export function useImageActions({
  agentId,
  images,
  onOpen,
  onStar,
}: {
  agentId: string
  images: ReadonlyArray<CatalogImage>
  onOpen: (image: CatalogImage) => void
  onStar: (image: CatalogImage) => void
}) {
  const machineId = useMachineId()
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
    onOpen,
    onStar,
  })
  const [actions] = React.useState<TileActions>(() => ({
    onAdd: (image) => actionsRef.current.onAdd(image),
    onGo: (image) => actionsRef.current.onGo(image),
    onMenu: (image, anchor) => actionsRef.current.onMenu(image, anchor),
    onOpen: (image) => actionsRef.current.onOpen(image),
    onStar: (image) => actionsRef.current.onStar(image),
  }))

  const menuElement = (
    <DropdownMenu open={menuOpen} onOpenChange={setMenuOpen}>
      <DropdownMenuContent anchor={menu?.anchor} className="w-52">
        {menu ? (
          <ImageMenuItems
            actions={actions}
            // The star can change while the menu shows.
            image={images.find(({ id }) => id === menu.image.id) ?? menu.image}
            machineId={machineId}
            ofSubagent={menu.image.agentId !== agentId}
          />
        ) : null}
      </DropdownMenuContent>
    </DropdownMenu>
  )
  return { actions, menuElement }
}

/** The buttons over an image: readable on each image, and not on touch. */
const OVER_IMAGE = cn(
  "border-border/60 bg-background/90 shadow-xs hover:bg-background dark:hover:bg-background",
  REVEAL_ON_HOVER
)

/**
 * One image. In a turn it has no text, so the turn stays calm: the name is in
 * the lightbox. The search shows the names.
 */
export const ImageTile = React.memo(function ImageTile({
  actions,
  className,
  image,
  machineId,
  named = false,
  versions = 1,
  whole = false,
}: {
  actions: TileActions
  className?: string
  image: CatalogImage
  machineId: string
  /** Show the name below the image, and mark the images of the user. */
  named?: boolean
  /** How often the agent looked at this file in the turn. */
  versions?: number
  /** As wide as the list and sharp there, with nothing cut off. */
  whole?: boolean
}) {
  const [failed, setFailed] = React.useState(false)
  const name = imageName(image)
  return (
    <li
      className={cn("group/row min-w-0", className)}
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
          className={cn(
            "relative block w-full cursor-zoom-in overflow-hidden rounded-md bg-muted/50 ring-1 ring-border/70 outline-none focus-visible:ring-3 focus-visible:ring-ring/60",
            named && image.source === "user" && "ring-2 ring-primary"
          )}
          style={{ aspectRatio: whole ? wholeRatio(image) : tileRatio(image) }}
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
                // A thumbnail is not sharp in the whole width.
                `${catalogImageUrl(image)}${whole ? "" : "?size=thumb"}`
              )}
              alt=""
              loading="lazy"
              decoding="async"
              draggable={false}
              // Out of the flow: else WebKit lays out the grid for each image.
              className={cn(
                "absolute inset-0 size-full",
                whole ? "object-scale-down" : tileFit(image)
              )}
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
        {versions > 1 ? (
          <span className="pointer-events-none absolute right-1.5 bottom-1.5 rounded-full bg-black/70 px-2 py-0.5 text-xs font-medium text-white tabular-nums">
            {versions} versions
          </span>
        ) : null}
      </div>
      {named ? (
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
      ) : null}
      {named && image.subagent ? (
        <p className="-mt-0.5 flex min-w-0 items-center gap-1 text-xs text-muted-foreground">
          <BotIcon aria-label="Subagent" className="size-3 shrink-0" />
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
        {ofSubagent ? <BotIcon /> : <MessageSquareIcon />}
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

/** The lightbox of the conversation, over the images of the list. */
export function CatalogLightbox({
  actions,
  agentId,
  count,
  images,
  index: wanted,
  machineId,
  noteOf,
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
  /** What the caption says about an image after its name. */
  noteOf?: (image: CatalogImage) => string | undefined
  onClose: () => void
  onIndexChange: (index: number) => void
  onLoadMore?: () => void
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
          ? [imageName(image), noteOf?.(image), image.subagent]
              .filter(Boolean)
              .join(" · ")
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
        className="border border-white/15 bg-black/55 text-white hover:bg-black/80 hover:text-white dark:hover:bg-black/80"
        onClick={onClick}
      >
        {icon}
      </Button>
    </TitleTooltip>
  )
}

/** The arrow keys go from image to image, also to the row above or below. */
export function moveBetweenImages(event: React.KeyboardEvent<HTMLElement>) {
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
