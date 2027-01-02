import { toolImageLabel } from "@/features/smith/conversation-images"

export type ImageFilter = {
  search: string
  starred: boolean
}

export type CatalogImage = {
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
  subagent?: string
  request?: string
}

export type CatalogRequest = { id: string; text: string; at?: number }

export type Turn = CatalogRequest & { count: number }

export type Turns = { turns: Array<Turn>; all: number }

export type Catalog = {
  images: Array<CatalogImage>
  requests: Array<CatalogRequest>
  total: number
  all: number
  next?: string
}

export type ImageGroup = {
  key: string
  request?: CatalogRequest
  images: Array<CatalogImage>
}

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

export type ImageStack = {
  image: CatalogImage
  versions: Array<CatalogImage>
}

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
  yours: Array<CatalogImage>
  agent: Array<ImageStack>
  subagents: Array<{
    id: string
    title: string
    count: number
    stacks: Array<ImageStack>
  }>
}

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

const MIN_RATIO = 4 / 5
const MAX_RATIO = 2

export function tileRatio(image: Pick<CatalogImage, "width" | "height">) {
  if (!image.width || !image.height) return 4 / 3
  return Math.min(MAX_RATIO, Math.max(MIN_RATIO, image.width / image.height))
}

export function wholeRatio(image: Pick<CatalogImage, "width" | "height">) {
  if (!image.width || !image.height) return 4 / 3
  return Math.min(5, Math.max(1 / 2, image.width / image.height))
}

export function isTall(image: Pick<CatalogImage, "width" | "height">) {
  return wholeRatio(image) < 1
}

function isSmallImage(image: Pick<CatalogImage, "width" | "height">) {
  return (
    Boolean(image.width && image.height) &&
    image.width! < 160 &&
    image.height! < 160
  )
}

export function tileFit(image: Pick<CatalogImage, "width" | "height">) {
  if (isSmallImage(image)) return "object-scale-down"
  const flat =
    image.width && image.height && image.width / image.height > MAX_RATIO
  return flat ? "object-contain" : "object-cover object-top"
}

export function turnsWith(turns: Array<Turn>, text: string) {
  const words = text.toLowerCase().split(/\s+/).filter(Boolean)
  if (words.length === 0) return turns
  return turns.filter((turn) => {
    const message = turn.text.toLowerCase()
    return words.every((word) => message.includes(word))
  })
}
