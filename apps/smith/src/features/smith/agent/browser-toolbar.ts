import * as React from "react"

export type ToolbarTier = "tiny" | "narrow" | "medium" | "wide"

export const TOOLBAR_WIDE_PX = 560
export const TOOLBAR_MEDIUM_PX = 440
export const TOOLBAR_NARROW_PX = 320

export const WIDE_ONLY_CLASS = "@max-[560px]/browser:hidden"
export const MEDIUM_UP_CLASS = "@max-[440px]/browser:hidden"
export const NARROW_ONLY_CLASS = "hidden @max-[440px]/browser:inline"
export const NARROW_UP_CLASS = "@max-[320px]/browser:hidden"

export const BROWSER_TOOLBAR_CLASS =
  "flex shrink-0 flex-wrap items-center gap-1 border-b border-border/70 p-1.5"

export const BROWSER_ADDRESS_CLASS =
  "relative min-w-24 flex-1 basis-0 @max-[240px]/browser:order-last @max-[240px]/browser:basis-full"

const TIER_ORDER: Record<ToolbarTier, number> = {
  tiny: 0,
  narrow: 1,
  medium: 2,
  wide: 3,
}

export function toolbarTier(width: number): ToolbarTier {
  if (width <= 0 || width >= TOOLBAR_WIDE_PX) return "wide"
  if (width >= TOOLBAR_MEDIUM_PX) return "medium"
  if (width >= TOOLBAR_NARROW_PX) return "narrow"
  return "tiny"
}

export function tierBelow(tier: ToolbarTier, than: ToolbarTier) {
  return TIER_ORDER[tier] < TIER_ORDER[than]
}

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

export function fitAddress(text: string, fits: (value: string) => boolean) {
  if (fits(text)) return text
  const slash = text.indexOf("/")
  if (slash < 0) return text
  const host = text.slice(0, slash)
  const path = text.slice(slash + 1)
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

function textWidth(text: string, element: HTMLElement) {
  measureContext ??= document.createElement("canvas").getContext("2d")
  if (!measureContext) return undefined
  const style = getComputedStyle(element)
  measureContext.font = `${style.fontStyle} ${style.fontWeight} ${style.fontSize} ${style.fontFamily}`
  return measureContext.measureText(text).width
}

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
