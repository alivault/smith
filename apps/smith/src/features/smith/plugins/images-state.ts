/** The pure part of the Images tab: what the server answers, and what shows. */
import { toolImageLabel } from "@/features/smith/conversation-images"

/** Which images of all turns show. Without a filter, one turn shows. */
export type ImageFilter = {
  /** The text that the images must match. Empty for all. */
  search: string
  /** Only those with a star. */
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

/** A turn of the user that has images, with how many. */
export type Turn = CatalogRequest & { count: number }

/** All turns with images, the newest first (server: `turns`). */
export type Turns = { turns: Array<Turn>; all: number }

/** A part of the catalog from its start: one page, or some that joined. */
export type Catalog = {
  images: Array<CatalogImage>
  requests: Array<CatalogRequest>
  /** The images of the filter and the search, over all pages. */
  total: number
  /** All images, without a filter or a search. */
  all: number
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

/** An image, with the older images of the same file. */
export type ImageStack = {
  /** The newest one. */
  image: CatalogImage
  /** All, the newest first. */
  versions: Array<CatalogImage>
}

/** One image for each file: an agent looks at the same file many times. */
function stackVersions(images: ReadonlyArray<CatalogImage>) {
  const stacks = new Map<string, ImageStack>()
  for (const image of images) {
    const key = image.path ?? image.id
    const stack = stacks.get(key)
    if (stack) stack.versions.push(image)
    else stacks.set(key, { image, versions: [image] })
  }
  return [...stacks.values()]
}

export type TurnImages = {
  /** What the user sent, in the order of the message. */
  yours: Array<CatalogImage>
  /** What the agent looked at, the newest first. */
  agent: Array<ImageStack>
  subagents: Array<{
    id: string
    title: string
    count: number
    stacks: Array<ImageStack>
  }>
}

/** Who the images of a turn are from. `images` has the newest first. */
export function turnImages(images: ReadonlyArray<CatalogImage>): TurnImages {
  const yours: Array<CatalogImage> = []
  const agent: Array<CatalogImage> = []
  const subagents = new Map<string, Array<CatalogImage>>()
  for (const image of images) {
    if (image.subagent !== undefined) {
      const own = subagents.get(image.agentId)
      if (own) own.push(image)
      else subagents.set(image.agentId, [image])
    } else (image.source === "user" ? yours : agent).push(image)
  }
  return {
    yours: yours.sort(
      (left, right) =>
        Number(left.entryId) - Number(right.entryId) ||
        Number(left.index) - Number(right.index)
    ),
    agent: stackVersions(agent),
    subagents: [...subagents].map(([id, own]) => ({
      id,
      title: own[0].subagent || "Subagent",
      count: own.length,
      stacks: stackVersions(own),
    })),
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

/** The same for an image that shows whole, in the width of the list. */
export function wholeRatio(image: Pick<CatalogImage, "width" | "height">) {
  if (!image.width || !image.height) return 4 / 3
  return Math.min(5, Math.max(1 / 2, image.width / image.height))
}

/** Taller than wide, as a screenshot of a phone. */
export function isTall(image: Pick<CatalogImage, "width" | "height">) {
  return wholeRatio(image) < 1
}

/** Icons and other small images keep their size: larger, they are blurry. */
function isSmallImage(image: Pick<CatalogImage, "width" | "height">) {
  return (
    Boolean(image.width && image.height) &&
    image.width! < 160 &&
    image.height! < 160
  )
}

// Kept, because the list of turns shows more than a thousand times.
const timeFormat = new Intl.DateTimeFormat(undefined, {
  hour: "numeric",
  minute: "2-digit",
})
const dayFormat = new Intl.DateTimeFormat(undefined, {
  day: "numeric",
  month: "short",
})
const yearFormat = new Intl.DateTimeFormat(undefined, {
  day: "numeric",
  month: "short",
  year: "numeric",
})

/** The day and the time of a message. */
export function requestTime(at: number, now = Date.now()) {
  const date = new Date(at)
  const today = new Date(now)
  const yesterday = new Date(now)
  yesterday.setDate(today.getDate() - 1)
  const day =
    date.toDateString() === today.toDateString()
      ? "Today"
      : date.toDateString() === yesterday.toDateString()
        ? "Yesterday"
        : (date.getFullYear() === today.getFullYear()
            ? dayFormat
            : yearFormat
          ).format(date)
  return `${day}, ${timeFormat.format(date)}`
}

/** How the image fills its tile: a long page from its top, a strip whole. */
export function tileFit(image: Pick<CatalogImage, "width" | "height">) {
  if (isSmallImage(image)) return "object-scale-down"
  const flat =
    image.width && image.height && image.width / image.height > MAX_RATIO
  return flat ? "object-contain" : "object-cover object-top"
}

/** The turns whose message has all words of the text. */
export function turnsWith(turns: Array<Turn>, text: string) {
  const words = text.toLowerCase().split(/\s+/).filter(Boolean)
  if (words.length === 0) return turns
  return turns.filter((turn) => {
    const message = turn.text.toLowerCase()
    return words.every((word) => message.includes(word))
  })
}
