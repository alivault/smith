import type { ThingId, WorkspaceId } from "@earendil-works/pi-roam/v1"
import { type CategoryId, isCategory } from "./categories.ts"

/** Which settings page an address names, after `place`. */
export type PlacePage = {
  workspace: WorkspaceId
  view: { category: CategoryId } | { thing: ThingId } | undefined
}
export const PLACE = "place"
const ITEM = "item"

export function parsePlace(inner: readonly string[]): PlacePage | undefined {
  const [workspace, category, thing, ...rest] = inner
  if (!workspace || rest.length) return
  const at = { workspace: workspace as WorkspaceId }
  if (category === undefined) return { ...at, view: undefined }
  if (category === ITEM && thing)
    return { ...at, view: { thing: thing as ThingId } }
  if (isCategory(category) && thing === undefined)
    return { ...at, view: { category } }
  return
}
export function formatPlace({ workspace, view }: PlacePage): string[] {
  if (!view) return [workspace]
  return "thing" in view
    ? [workspace, ITEM, view.thing]
    : [workspace, view.category]
}

export type SettingsLink = {
  /** None for Coding's own home, whose settings are Global's. */
  workspace: WorkspaceId | undefined
  thing: ThingId | undefined
}
const SESSION_PART = "pi.coding.session-settings"

/**
 * What a link to one of the host's settings screens is about. `base` is the
 * address a framing host puts before the page's own. Anything else, including a
 * link with a malformed escape, is `undefined` and stays the page's to follow.
 */
export function settingsLink(
  href: string,
  origin: string,
  base = "/"
): SettingsLink | undefined {
  let path: string[]
  try {
    const url = new URL(href)
    const root = new URL(base, origin)
    if (url.origin !== root.origin || url.searchParams.has("modal")) return
    const prefix = root.pathname.replace(/\/$/, "")
    if (prefix && !url.pathname.startsWith(`${prefix}/`)) return
    path = url.pathname
      .slice(prefix.length)
      .split("/")
      .filter(Boolean)
      .map(decodeURIComponent)
  } catch {
    return
  }
  const dash = path.indexOf("-")
  const front = dash < 0 ? path : path.slice(0, dash)
  const piece = dash < 0 ? [] : path.slice(dash + 1)
  const first = front.shift()
  if (first === "at" && front.shift() !== "w") return
  if (first !== undefined && first !== "at" && first !== "w") return
  const face = front.at(-1) === "settings"
  if (face) front.pop()
  let thing: ThingId | undefined
  if (front.at(-2) === "t") {
    thing = front.pop() as ThingId
    front.pop()
  }
  if (front.some((part) => ["p", "g", "t"].includes(part))) return
  const workspace = front.at(-1) as WorkspaceId | undefined
  if (first !== undefined && !workspace) return
  if (face) return piece.length ? undefined : { workspace, thing }
  if (piece.length === 1 && piece[0] === "~settings")
    return { workspace, thing }
  if (piece[0] !== "~side" || piece[1] !== SESSION_PART || !workspace) return
  if (piece.length === 2) return { workspace, thing: undefined }
  if (piece.length === 4 && piece[2] === "thing")
    return { workspace, thing: piece[3] as ThingId }
  return
}
