/**
 * The responsive toolbar of the Browser tab (the Preview and the agent's
 * browser). The panel (`BrowserPanel`) is the `browser` container. CSS
 * container queries hide the toolbar buttons that do not fit; the "More"
 * menu shows the same controls then. The menu renders in a portal, outside
 * the container, so it reads the same breakpoints from `useToolbarTier`.
 *
 * - wide (560px and more): all buttons.
 * - medium (440px to 560px): Load from and the viewport go into More.
 * - narrow (320px to 440px): the mode switch shows icons only; Forward and
 *   Open in a new tab go into More.
 * - tiny (less than 320px): Reload goes into More. Under 240px, the address
 *   gets its own row.
 *
 * The address field takes the space that is left. While the user does not
 * edit it, a long address is cut in the middle, so the host and port stay
 * visible (`fitAddress`).
 */
import * as React from "react"

export type ToolbarTier = "tiny" | "narrow" | "medium" | "wide"

// Keep these in step with the class names below: Tailwind needs the
// numbers as literal text.
export const TOOLBAR_WIDE_PX = 560
export const TOOLBAR_MEDIUM_PX = 440
export const TOOLBAR_NARROW_PX = 320

/** Hidden under the wide breakpoint. */
export const WIDE_ONLY_CLASS = "@max-[560px]/browser:hidden"
/** Hidden under the medium breakpoint. */
export const MEDIUM_UP_CLASS = "@max-[440px]/browser:hidden"
/** Shown only under the medium breakpoint. */
export const NARROW_ONLY_CLASS = "hidden @max-[440px]/browser:inline"
/** Hidden under the narrow breakpoint. */
export const NARROW_UP_CLASS = "@max-[320px]/browser:hidden"

/** The toolbar row of a Browser view. */
export const BROWSER_TOOLBAR_CLASS =
  "flex shrink-0 flex-wrap items-center gap-1 border-b border-border/70 p-1.5"

/**
 * The address form in a toolbar row: it takes the space that is left, at
 * least 6rem. In a very narrow panel, it goes to a second row.
 */
export const BROWSER_ADDRESS_CLASS =
  "relative min-w-24 flex-1 basis-0 @max-[240px]/browser:order-last @max-[240px]/browser:basis-full"

const TIER_ORDER: Record<ToolbarTier, number> = {
  tiny: 0,
  narrow: 1,
  medium: 2,
  wide: 3,
}

/** The tier of a toolbar width. A width of 0 (not measured yet) is wide. */
export function toolbarTier(width: number): ToolbarTier {
  if (width <= 0 || width >= TOOLBAR_WIDE_PX) return "wide"
  if (width >= TOOLBAR_MEDIUM_PX) return "medium"
  if (width >= TOOLBAR_NARROW_PX) return "narrow"
  return "tiny"
}

/** Whether a tier is narrower than another. */
export function tierBelow(tier: ToolbarTier, than: ToolbarTier) {
  return TIER_ORDER[tier] < TIER_ORDER[than]
}

/**
 * A URL as the address field shows it while the user does not edit it:
 * without "http://" or "https://", and without the "/" of the root. The
 * host and port come first, so they stay visible when the field cuts the
 * end. Other text stays as it is.
 */
export function compactUrl(text: string) {
  let url: URL
  try {
    url = new URL(text)
  } catch {
    return text
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") return text
  const rest = text.replace(/^https?:\/\//i, "")
  return url.pathname === "/" && !url.search && !url.hash
    ? rest.replace(/\/$/, "")
    : rest
}

/**
 * An address that fits a field, cut in the middle: the host and port stay,
 * then "/…" and the last parts of the path that fit
 * ("localhost:5173/…/settings"). `fits` tells whether a text fits. When no
 * part fits, "host/…"; when not even that fits, the host (the field cuts
 * its end then).
 */
export function fitAddress(text: string, fits: (value: string) => boolean) {
  if (fits(text)) return text
  const slash = text.indexOf("/")
  if (slash < 0) return text
  const host = text.slice(0, slash)
  const path = text.slice(slash + 1)
  // The ends of the path at the start of a part, the longest first.
  for (
    let index = path.indexOf("/");
    index >= 0;
    index = path.indexOf("/", index + 1)
  ) {
    const end = path.slice(index)
    if (end.length < 2) break
    const candidate = `${host}/…${end}`
    if (fits(candidate)) return candidate
  }
  const short = `${host}/…`
  return fits(short) ? short : host
}

let measureContext: CanvasRenderingContext2D | null | undefined

/** The width of a text in the font of an element, or undefined. */
function textWidth(text: string, element: HTMLElement) {
  measureContext ??= document.createElement("canvas").getContext("2d")
  if (!measureContext) return undefined
  const style = getComputedStyle(element)
  measureContext.font = `${style.fontStyle} ${style.fontWeight} ${style.fontSize} ${style.fontFamily}`
  return measureContext.measureText(text).width
}

/**
 * The address for a field that the user does not edit, cut in the middle to
 * fit the field (`fitAddress`). Give the returned callback ref to the input.
 */
export function useFittedAddress(text: string) {
  const [input, setInput] = React.useState<HTMLInputElement | null>(null)
  const [width, setWidth] = React.useState(0)
  React.useEffect(() => {
    if (!input) return
    const observer = new ResizeObserver(([entry]) => {
      if (entry) setWidth(entry.contentRect.width)
    })
    observer.observe(input)
    return () => observer.disconnect()
  }, [input])
  const fitted = React.useMemo(() => {
    if (!input || width <= 0 || !text) return text
    return fitAddress(text, (value) => {
      const measured = textWidth(value, input)
      return measured === undefined || measured <= width
    })
  }, [input, text, width])
  return [setInput, fitted] as const
}

/**
 * The tier of a toolbar, kept current with a ResizeObserver. Give the
 * returned callback ref to the toolbar row: its width is the width of the
 * `browser` container.
 */
export function useToolbarTier() {
  const [element, setElement] = React.useState<HTMLElement | null>(null)
  const [tier, setTier] = React.useState<ToolbarTier>("wide")
  React.useEffect(() => {
    if (!element) return
    const update = (width: number) => setTier(toolbarTier(width))
    update(element.getBoundingClientRect().width)
    const observer = new ResizeObserver(([entry]) => {
      const box = entry?.borderBoxSize?.[0]
      update(box ? box.inlineSize : element.getBoundingClientRect().width)
    })
    observer.observe(element)
    return () => observer.disconnect()
  }, [element])
  return [setElement, tier] as const
}
