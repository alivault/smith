/**
 * The `images` plugin: a catalog of all images of an agent and its subagents.
 *
 * The images are in the conversations; the plugin has an index of where they
 * are (`services/image-index.ts`) and which ones have a star. A star belongs
 * to the image, not to the agent that shows it: it is in a document of the
 * conversation that wrote the entry. An edit of a user message makes a new
 * conversation that shares the entries before the edit, so their stars stay.
 */
import { homedir } from "node:os"
import { join, relative, resolve } from "node:path"

import type { Context } from "@earendil-works/chord/context"
import {
  defineDoc,
  type ConversationId,
  type EntryRecord,
} from "@earendil-works/pi-durable"

import {
  PluginCommandError,
  type SmithPlugin,
  type SmithPluginCommand,
  type SmithPluginServices,
} from "../contract.ts"
import {
  agentIdOf,
  conversationOf,
  ImageIndex,
  imagesOf,
  parseAgentNotice,
  type IndexedImage,
  type IndexedRequest,
} from "../toolkit.ts"

/** The stars of the images that a conversation wrote: `entry:index` to time. */
export const ImageStarsDoc = defineDoc<{ stars: Record<string, number> }>({
  kind: "smith.image-stars",
  checkpointWhen: () => false,
  version: 1,
  scope: "conversation",
  history: "latest",
  fork: "initial",
  initial: () => ({ stars: {} }),
})

const PAGE_SIZE = 60
const MAX_PAGE_SIZE = 2000
/** How much of a user message a group shows. */
const REQUEST_CHARS = 300
const MAX_SEARCH_CHARS = 300
/** New images of a moment make one event. */
const EVENT_DELAY_MS = 250

export type CatalogImage = {
  /** `entry:index`, the same for the same image in each agent. */
  id: string
  /** The agent whose conversation has it: the image route needs it. */
  agentId: string
  entryId: string
  index: string
  source: "agent" | "user"
  tool?: string
  /** The absolute path of the file, when the agent read one. */
  path?: string
  title?: string
  at?: number
  width?: number
  height?: number
  starred: boolean
  /** The name of the subagent that has it. */
  subagent?: string
  /** The entry of the user message of its group. */
  request?: string
}

export type CatalogRequest = { id: string; text: string; at?: number }

/** A turn of the user that has images, with how many. */
export type CatalogTurn = CatalogRequest & { count: number }

const imageId = (image: { entry: number; index: string }) =>
  `${image.entry}:${image.index}`

/** `details` is the only image of its entry, so it has no order. */
const indexOrder = (index: string) => Number(index) || 0

/** Newest entry first; the images of one entry in their order. */
export function compareImages(
  left: { entry: number; index: string },
  right: { entry: number; index: string }
) {
  return (
    right.entry - left.entry || indexOrder(left.index) - indexOrder(right.index)
  )
}

/**
 * The user message that an entry was made for: the last one before it. A
 * report of a subagent or a job also comes as a user message, but it is not
 * a request. An agent that got only such messages has the first one.
 * `requests` is in the order of the entries.
 */
export function requestOf(
  requests: readonly IndexedRequest[],
  entry: number
): IndexedRequest | undefined {
  let low = 0
  let high = requests.length
  while (low < high) {
    const middle = (low + high) >> 1
    if (requests[middle]!.entry <= entry) low = middle + 1
    else high = middle
  }
  return requests[low - 1]
}

async function catalog(
  index: ImageIndex,
  services: SmithPluginServices,
  agentId: string,
  context: Context
) {
  const subagents = services.agents.descendants(agentId)
  const all = (await index.requests(Number(conversationOf(agentId)))).sort(
    (left, right) => left.entry - right.entry
  )
  const asked = all.filter(({ text }) => !parseAgentNotice(text))
  const requests = asked.length > 0 ? asked : all.slice(0, 1)

  type Found = IndexedImage & { agentId: string; subagent?: string }
  const found = new Map<string, Found>()
  for (const agent of [{ id: agentId, title: undefined }, ...subagents])
    for (const image of await index.images(Number(conversationOf(agent.id)))) {
      // A subagent that started as a fork shares entries with its parent.
      if (found.has(imageId(image))) continue
      found.set(imageId(image), {
        ...image,
        agentId: agent.id,
        ...(agent.title === undefined ? {} : { subagent: agent.title }),
      })
    }

  const stars = new Set<string>()
  const conversations = new Set(
    [...found.values()].map(({ conversation }) => conversation)
  )
  for (const conversation of conversations) {
    const doc = await services.documents.read(
      ImageStarsDoc,
      conversation as unknown as ConversationId,
      context
    )
    for (const id of Object.keys(doc?.stars ?? {})) stars.add(id)
  }

  const used = new Map<string, CatalogRequest>()
  /** The whole text of the user messages, for the search. */
  const texts = new Map<string, string>()
  const images = [...found.values()].sort(compareImages).map((image) => {
    const request = requestOf(requests, image.entry)
    if (request && !used.has(String(request.entry))) {
      texts.set(String(request.entry), request.text)
      used.set(String(request.entry), {
        id: String(request.entry),
        text: request.text.slice(0, REQUEST_CHARS),
        ...(request.at ? { at: request.at } : {}),
      })
    }
    return {
      id: imageId(image),
      agentId: image.agentId,
      entryId: String(image.entry),
      index: image.index,
      // The user can answer a question of the agent with an image.
      source:
        image.kind === "user" || image.tool === "ask_user" ? "user" : "agent",
      ...(image.tool ? { tool: image.tool } : {}),
      ...(image.path
        ? { path: absolutePath(image.path, services, image.agentId) }
        : {}),
      ...(image.title ? { title: image.title } : {}),
      ...(image.at ? { at: image.at } : {}),
      ...(image.width && image.height
        ? { width: image.width, height: image.height }
        : {}),
      starred: stars.has(imageId(image)),
      ...(image.subagent === undefined ? {} : { subagent: image.subagent }),
      ...(request ? { request: String(request.entry) } : {}),
    } satisfies CatalogImage
  })
  return { images, requests: used, texts }
}

/** A path without the folders that most images of an agent share. */
function pathToSearch(path: string, cwd: string) {
  for (const folder of [cwd, homedir()]) {
    const inside = relative(folder, path)
    if (inside && !inside.startsWith("..")) return inside
  }
  return path
}

const forSearch = (text: string) => text.normalize("NFC").toLowerCase()

/**
 * Whether an image has all words of a search: in its file, its title (the
 * address of a browser page), its subagent, or the message of its group.
 */
function imageSearch(
  query: string,
  cwd: string,
  texts: ReadonlyMap<string, string>
): (image: CatalogImage) => boolean {
  const words = forSearch(query).split(/\s+/).filter(Boolean)
  // Many images have the same message.
  const messages = new Map<string, string>()
  const messageOf = (id: string) => {
    let text = messages.get(id)
    if (text === undefined)
      messages.set(id, (text = forSearch(texts.get(id) ?? "")))
    return text
  }
  return ({ path, title, subagent, request }) => {
    if (words.length === 0) return true
    const own = forSearch(
      [path ? pathToSearch(path, cwd) : "", title, subagent].join("\n")
    )
    const message = request ? messageOf(request) : ""
    return words.every((word) => own.includes(word) || message.includes(word))
  }
}

function absolutePath(
  path: string,
  services: SmithPluginServices,
  agentId: string
) {
  if (path === "~" || path.startsWith("~/"))
    return join(homedir(), path.slice(1))
  return resolve(services.agents.meta(agentId).cwd, path)
}

function listCommand(index: ImageIndex): SmithPluginCommand {
  return {
    readOnly: true,
    async run({ agentId, body }, services, context) {
      const starred = body.starred === "1"
      const limit = Math.min(
        MAX_PAGE_SIZE,
        Math.max(1, Math.floor(Number(body.limit)) || PAGE_SIZE)
      )
      const { images, requests, texts } = await catalog(
        index,
        services,
        agentId,
        context
      )
      const found = imageSearch(
        typeof body.q === "string" ? body.q.slice(0, MAX_SEARCH_CHARS) : "",
        services.agents.meta(agentId).cwd,
        texts
      )
      // Only the images of one turn.
      const turn = body.request === undefined ? null : String(body.request)
      const matching: CatalogImage[] = []
      for (const image of images) {
        if (turn !== null && image.request !== turn) continue
        if (starred && !image.starred) continue
        if (found(image)) matching.push(image)
      }
      const start = startAfter(matching, body.before)
      const page = matching.slice(start, start + limit)
      const named = new Set(page.map((image) => image.request))
      const last = page.at(-1)
      return {
        ok: true,
        images: page,
        requests: [...requests.values()].filter(({ id }) => named.has(id)),
        /** How many images the filter and the search have, over all pages. */
        total: matching.length,
        /** All images, without a filter or a search. */
        all: images.length,
        ...(last && start + limit < matching.length ? { next: last.id } : {}),
      }
    },
  }
}

/** The turns that have images, the newest first. */
function turnsCommand(index: ImageIndex): SmithPluginCommand {
  return {
    readOnly: true,
    async run({ agentId }, services, context) {
      const { images, requests } = await catalog(
        index,
        services,
        agentId,
        context
      )
      const counts = new Map<string, number>()
      for (const { request } of images)
        if (request) counts.set(request, (counts.get(request) ?? 0) + 1)
      // `requests` has them in the order of the images.
      const turns: CatalogTurn[] = [...requests.values()].map((request) => ({
        ...request,
        count: counts.get(request.id) ?? 0,
      }))
      return { ok: true, turns, all: images.length }
    },
  }
}

/** Where the page after the image `before` starts, also when it is gone. */
function startAfter(images: readonly CatalogImage[], before: unknown) {
  if (before === undefined) return 0
  const match = /^(\d+):(\w+)$/.exec(String(before))
  if (!match) throw new PluginCommandError("before must be the id of an image")
  const cursor = { entry: Number(match[1]), index: match[2]! }
  const start = images.findIndex(
    (image) =>
      compareImages(
        { entry: Number(image.entryId), index: image.index },
        cursor
      ) > 0
  )
  return start < 0 ? images.length : start
}

function starCommand(
  index: ImageIndex,
  changed: (conversation: ConversationId) => void
): SmithPluginCommand {
  return {
    async run({ body }, services, context) {
      const [entry, position] = String(body.id).split(":")
      const image = index.image(Number(entry), position ?? "")
      if (!image) throw new PluginCommandError("Unknown image")
      if (typeof body.starred !== "boolean")
        throw new PluginCommandError("starred must be true or false")
      const conversation = image.conversation as unknown as ConversationId
      await services.documents.update(
        ImageStarsDoc,
        conversation,
        (draft) => {
          if (body.starred) draft.stars[imageId(image)] = Date.now()
          else delete draft.stars[imageId(image)]
        },
        context
      )
      changed(conversation)
      return { ok: true }
    },
  }
}

export const imagesPlugin: SmithPlugin = {
  manifest: { id: "images", title: "Images", version: "1.0.0" },
  contribute(contributions) {
    const { services } = contributions
    const index = new ImageIndex(
      join(services.dataDir, "image-index.sqlite"),
      services.database
    )
    contributions.dispose(() => index.close())

    // The catalog of an agent also has the images of its subagents, so a
    // change goes to each agent above it.
    const waiting = new Set<string>()
    let timer: NodeJS.Timeout | undefined
    const changed = (conversation: ConversationId) => {
      let id = services.agents.current(agentIdOf(conversation))
      const seen = new Set<string>()
      while (services.agents.has(id) && !seen.has(id)) {
        seen.add(id)
        waiting.add(id)
        id = services.agents.current(services.agents.meta(id).parent)
      }
      timer ??= setTimeout(() => {
        timer = undefined
        for (const agentId of waiting) services.agents.stateChanged(agentId)
        waiting.clear()
      }, EVENT_DELAY_MS)
    }
    contributions.start((started) => {
      const stop = started.conversations.onEntry((entry: EntryRecord) => {
        if (imagesOf(entry).length > 0) changed(entry.conversationId)
      })
      return () => {
        stop()
        clearTimeout(timer)
      }
    })

    contributions.command("list", listCommand(index))
    contributions.command("turns", turnsCommand(index))
    contributions.command("star", starCommand(index, changed))
  },
}
