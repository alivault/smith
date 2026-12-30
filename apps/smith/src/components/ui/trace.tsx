import * as React from "react"
import { ChevronRightIcon } from "lucide-react"

import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from "@/components/ui/collapsible"
import { cn } from "@/lib/utils"

/*
 * Trace, from shadcn/ui (https://ui.shadcn.com/r/styles/base-nova/trace.json):
 * one line for each step of the agent's work, which can open to show more.
 * As upstream, with three Smith changes: `TraceSummary` (the detail after a
 * title, as the command of "Bash"), `rail={false}` on the content for
 * content that sits in its own box, and a running line that shimmers as a
 * whole, not only its title. Only the counts with a color of their own (as
 * the lines of an edit) stay out of the shimmer. The header of an open line
 * also stays in view while its content scrolls (`useTraceHeader`).
 */

function Trace({ className, ...props }: React.ComponentProps<"div">) {
  return (
    <div
      data-slot="trace"
      className={cn(
        "flex w-full min-w-0 flex-col gap-2 *:has-[>[data-slot=trace-line]]:flex *:has-[>[data-slot=trace-line]]:w-fit *:has-[>[data-slot=trace-line]]:max-w-full *:has-[>[data-slot=trace-line]]:min-w-0 *:has-[>[data-slot=trace-line]]:rounded-md *:has-[>[data-slot=trace-line]]:text-left *:has-[>[data-slot=trace-line]]:outline-none *:has-[>[data-slot=trace-line]]:focus-visible:ring-3 *:has-[>[data-slot=trace-line]]:focus-visible:ring-ring/50",
        className
      )}
      {...props}
    />
  )
}

function TraceLine({
  className,
  ref,
  status,
  ...props
}: React.ComponentProps<"span"> & {
  status?: "running" | "error" | "pending"
}) {
  return (
    <span
      ref={ref}
      data-slot="trace-line"
      data-status={status}
      className={cn(
        "flex w-fit max-w-full min-w-0 items-center gap-2 text-sm text-muted-foreground transition-colors in-[a,button]:cursor-pointer in-[a:hover,button:hover]:text-foreground data-[status=error]:text-destructive data-[status=error]:in-[a:hover,button:hover]:text-destructive data-[status=pending]:opacity-60 data-[status=running]:shimmer data-[status=running]:**:in-data-[slot=trace-description]:[-webkit-text-fill-color:currentColor]",
        className
      )}
      {...props}
    />
  )
}

function TraceIcon({ className, ...props }: React.ComponentProps<"span">) {
  return (
    <span
      data-slot="trace-icon"
      aria-hidden="true"
      className={cn(
        "flex size-4 shrink-0 items-center justify-center [&_svg]:pointer-events-none [&_svg:not([class*='size-'])]:size-4 [[data-slot=trace-title]~&]:-ml-1",
        className
      )}
      {...props}
    />
  )
}

function TraceTitle({ className, ...props }: React.ComponentProps<"span">) {
  return (
    <span
      data-slot="trace-title"
      className={cn("min-w-0 truncate", className)}
      {...props}
    />
  )
}

function TraceDescription({
  className,
  ...props
}: React.ComponentProps<"span">) {
  return (
    <span
      data-slot="trace-description"
      className={cn(
        "shrink-0 text-muted-foreground/70 tabular-nums",
        className
      )}
      {...props}
    />
  )
}

/** The detail after the title, as a command or a path. It truncates. */
function TraceSummary({ className, ...props }: React.ComponentProps<"span">) {
  return (
    <span
      data-slot="trace-summary"
      className={cn("min-w-0 truncate", className)}
      {...props}
    />
  )
}

/** A line of text and the 4 px of its highlight above and below. */
const HEADER_HEIGHT_PX = 28

/** How many open lines are around this one: their headers stick above it. */
const TraceDepthContext = React.createContext(0)

/**
 * The props of a header, which must be a child of its `TraceCollapsible`.
 * While the line is open, the header sticks to the top of the view, below the
 * headers of the lines around it, so the user can close it from everywhere in
 * the content. Its `before` is the background that hides what scrolls below.
 */
function useTraceHeader(padding = 4) {
  const depth = React.useContext(TraceDepthContext)
  return {
    "data-trace-header": true,
    className:
      "relative isolate [[data-open]>&]:sticky [[data-open]>&]:top-(--trace-header-top) [[data-open]>&]:before:bg-background before:absolute before:-z-1",
    style: {
      "--trace-header-top": `${depth * HEADER_HEIGHT_PX + padding}px`,
      zIndex: 10 - depth,
    } as React.CSSProperties,
  } as const
}

/** The height of the headers that can stick above `element`. */
export function traceHeadersAbove(element: Element) {
  let count = 0
  let content = element.parentElement?.closest(CONTENT_SELECTOR)
  for (; content; content = content.parentElement?.closest(CONTENT_SELECTOR))
    count += 1
  return count * HEADER_HEIGHT_PX
}

const CONTENT_SELECTOR = '[data-slot="trace-collapsible-content"]'

/**
 * Before a line closes: when its header sticks, keep it where it is on the
 * screen. The content above the view goes away at once, without the
 * animation, and the view moves by the same distance.
 */
export function keepTraceHeaderInPlace(root: HTMLElement | null | undefined) {
  const header = root?.querySelector<HTMLElement>(
    ":scope > [data-trace-header]"
  )
  const content = root?.querySelector<HTMLElement>(
    `:scope > ${CONTENT_SELECTOR}`
  )
  const viewport = root?.closest<HTMLElement>(
    '[data-slot="message-scroller-viewport"]'
  )
  if (!root || !header || !content || !viewport) return
  const top = header.getBoundingClientRect().top
  const ownTop =
    root.getBoundingClientRect().top +
    root.clientTop +
    Number.parseFloat(getComputedStyle(root).paddingTop)
  if (top - ownTop < 1) return
  // The element leaves the page when the line is closed.
  content.style.transition = "none"
  content.style.height = "0"
  // WebKit cuts a fraction off.
  viewport.scrollTop += Math.round(header.getBoundingClientRect().top - top)
}

function TraceCollapsible({
  className,
  onOpenChange,
  ...props
}: Omit<React.ComponentProps<typeof Collapsible>, "open"> &
  (
    | { open?: undefined }
    | {
        open: boolean
        onOpenChange: NonNullable<
          React.ComponentProps<typeof Collapsible>["onOpenChange"]
        >
      }
  )) {
  const ref = React.useRef<HTMLDivElement>(null)
  return (
    <Collapsible
      ref={ref}
      data-slot="trace-collapsible"
      className={cn("flex w-full min-w-0 flex-col", className)}
      onOpenChange={(open, details) => {
        if (!open) keepTraceHeaderInPlace(ref.current)
        onOpenChange?.(open, details)
      }}
      {...props}
    />
  )
}

function TraceCollapsibleTrigger({
  className,
  children,
  chevron = true,
  row = false,
  ...props
}: React.ComponentProps<typeof CollapsibleTrigger> & {
  /** The line is as wide as the content, and all of it lights up as one. */
  row?: boolean
  /** False when the row draws its chevron itself (see `TraceChevron`). */
  chevron?: boolean
}) {
  const header = useTraceHeader()
  return (
    <CollapsibleTrigger
      data-slot="trace-collapsible-trigger"
      className={cn(
        "group/trace-collapsible-trigger flex w-fit max-w-full min-w-0 cursor-pointer items-center gap-1 rounded-md text-left text-muted-foreground transition-colors outline-none hover:text-foreground focus-visible:ring-3 focus-visible:ring-ring/50 has-[[data-status=error]]:text-destructive",
        // The highlight is a part of the button, so what lights up is what
        // the user can click. Lines are 8 px apart: two highlights touch.
        row && [
          header.className,
          "w-full gap-2 before:-inset-x-2 before:-inset-y-1 before:rounded-md hover:before:bg-muted [[data-open]>&]:hover:before:bg-muted",
        ],
        className
      )}
      {...(row && { "data-trace-header": true, style: header.style })}
      {...props}
    >
      {children}
      {chevron ? (
        <TraceIcon className="transition-transform group-aria-expanded/trace-collapsible-trigger:rotate-90">
          <ChevronRightIcon />
        </TraceIcon>
      ) : null}
    </CollapsibleTrigger>
  )
}

/** A header around a trigger that is not as wide as the line. */
function TraceHeader({
  className,
  padding,
  ...props
}: React.ComponentProps<"div"> & {
  /** The space between the top of the view and the text. */
  padding?: number
}) {
  const header = useTraceHeader(padding)
  return (
    <div {...header} className={cn(header.className, className)} {...props} />
  )
}

/** The chevron of a row that is not inside its trigger, at the row's end. */
function TraceChevron({ open }: { open: boolean }) {
  return (
    <TraceIcon className={cn("transition-transform", open && "rotate-90")}>
      <ChevronRightIcon />
    </TraceIcon>
  )
}

function TraceCollapsibleContent({
  className,
  children,
  rail = true,
  ...props
}: React.ComponentProps<typeof CollapsibleContent> & {
  /** False for content in its own box, without the rail on its left. */
  rail?: boolean
}) {
  const depth = React.useContext(TraceDepthContext)
  return (
    <CollapsibleContent
      data-slot="trace-collapsible-content"
      className={cn(
        "h-(--collapsible-panel-height) min-w-0 overflow-clip transition-[height] duration-200 data-ending-style:h-0 data-starting-style:h-0 motion-reduce:transition-none",
        // `clip` and not `hidden`, which would hold the headers inside.
        // The `pr-2` below is room for the highlight of a line: the content
        // itself ends where the line above it ends.
        rail && "-mr-2"
      )}
      {...props}
    >
      <div
        data-slot="trace-collapsible-content-inner"
        className={cn(
          rail
            ? "mt-2 mb-1 ml-[calc(--spacing(2)-1px)] min-w-0 border-l pr-2 pl-4 leading-relaxed wrap-break-word text-muted-foreground"
            : "mt-2 min-w-0",
          className
        )}
      >
        <TraceDepthContext value={depth + 1}>{children}</TraceDepthContext>
      </div>
    </CollapsibleContent>
  )
}

export {
  Trace,
  TraceLine,
  TraceIcon,
  TraceTitle,
  TraceDescription,
  TraceSummary,
  TraceCollapsible,
  TraceCollapsibleTrigger,
  TraceCollapsibleContent,
  TraceHeader,
  TraceChevron,
}
