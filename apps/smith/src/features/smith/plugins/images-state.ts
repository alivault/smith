/** The pure part of the Images tab: what the server answers, and what shows. */
import { toolImageLabel } from "@/features/smith/conversation-images"

/** Who the images are from, and whether only those with a star show. */
export type ImageFilter = {
  from: "all" | "agent" | "subagents" | "user"
  starred: boolean
}

/** One image of the catalog (server: `CatalogImage` of the images plugin). */
export type CatalogImage = {
  /** `entry:index`. The entries of all agents share one order in time. */
  id: string
  agentId: string
  entryId: string
  index: string
  source: "agent" | "user"
  tool?: string
  path?: string
  title?: string
  at?: number
  width?: number
  height?: number
  starred: boolean
  /** The name of the subagent that has it. */
  subagent?: string
  /** The user message of its group. */
  request?: string
}

export type CatalogRequest = { id: string; text: string; at?: number }

/** A part of the catalog from its start: one page, or some that joined. */
export type Catalog = {
  images: Array<CatalogImage>
  requests: Array<CatalogRequest>
  /** The images of the filter and the search, over all pages. */
  total: number
  /** All images, without a filter or a search. */
  all: number
  /** How many images each choice of the filter would show. */
  counts: Record<ImageFilter["from"] | "starred", number>
  /** The cursor for the images after it, when there are more. */
  next?: string
}

export type ImageGroup = {
  key: string
  request?: CatalogRequest
  images: Array<CatalogImage>
}

/** The path of an image on the server, as in the messages. */
export function catalogImageUrl(image: CatalogImage) {
  return `/api/agent-image/${encodeURIComponent(image.agentId)}/${encodeURIComponent(image.entryId)}/${image.index}`
}

export function imageName(image: CatalogImage) {
  const file = image.path?.split(/[\\/]/).at(-1)
  if (file) return file
  if (image.title) return image.title
  if (image.source === "user") return image.tool ? "Your answer" : "Your image"
  return toolImageLabel(image.tool)
}

/** The catalog with its next page; an image counts once. */
export function withPage(catalog: Catalog, page: Catalog): Catalog {
  const known = new Set(catalog.images.map(({ id }) => id))
  const requests = new Set(catalog.requests.map(({ id }) => id))
  return {
    ...page,
    images: [
      ...catalog.images,
      ...page.images.filter(({ id }) => !known.has(id)),
    ],
    requests: [
      ...catalog.requests,
      ...page.requests.filter(({ id }) => !requests.has(id)),
    ],
  }
}

/** The images below the message that each was made for, in their order. */
export function groupImages(
  images: ReadonlyArray<CatalogImage>,
  requests: ReadonlyArray<CatalogRequest>
): Array<ImageGroup> {
  const byId = new Map(requests.map((request) => [request.id, request]))
  const groups: Array<ImageGroup> = []
  for (const image of images) {
    const key = image.request ?? ""
    let group = groups.at(-1)
    if (group?.key !== key) {
      const request = byId.get(key)
      group = { key, ...(request ? { request } : {}), images: [] }
      groups.push(group)
    }
    group.images.push(image)
  }
  return groups
}

/**
 * The images without those that came after the entry `held`. While the user
 * reads further down, new images wait, so nothing moves.
 */
export function withoutNewer(
  images: ReadonlyArray<CatalogImage>,
  held: number | null
) {
  if (held === null) return images
  const start = images.findIndex((image) => Number(image.entryId) <= held)
  return start < 0 ? [] : images.slice(start)
}

export function withStar(
  catalog: Catalog | undefined,
  id: string,
  starred: boolean
): Catalog | undefined {
  return (
    catalog && {
      ...catalog,
      images: catalog.images.map((image) =>
        image.id === id ? { ...image, starred } : image
      ),
    }
  )
}

/** A tile is at most this tall (a page shows its top part) and this flat. */
const MIN_RATIO = 4 / 5
const MAX_RATIO = 2

/**
 * Width divided by height of the tile of an image. The size is known before
 * the image loads, so the grid does not move when it comes.
 */
export function tileRatio(image: Pick<CatalogImage, "width" | "height">) {
  if (!image.width || !image.height) return 4 / 3
  return Math.min(MAX_RATIO, Math.max(MIN_RATIO, image.width / image.height))
}

/** Icons and other small images keep their size: larger, they are blurry. */
function isSmallImage(image: Pick<CatalogImage, "width" | "height">) {
  return (
    Boolean(image.width && image.height) &&
    image.width! < 160 &&
    image.height! < 160
  )
}

/** When a message came: the time, and the day when it was not today. */
export function requestTime(at: number, now = Date.now()) {
  const date = new Date(at)
  const today = date.toDateString() === new Date(now).toDateString()
  return date.toLocaleString(undefined, {
    ...(today ? {} : { day: "numeric", month: "short" }),
    hour: "2-digit",
    minute: "2-digit",
  })
}

/** How the image fills its tile: a long page from its top, a strip whole. */
export function tileFit(image: Pick<CatalogImage, "width" | "height">) {
  if (isSmallImage(image)) return "object-scale-down"
  const flat =
    image.width && image.height && image.width / image.height > MAX_RATIO
  return flat ? "object-contain" : "object-cover object-top"
}
