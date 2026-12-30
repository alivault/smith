"use client"

import * as React from "react"
import { Tooltip as TooltipPrimitive } from "@base-ui/react/tooltip"

import { cn } from "@/lib/utils"
import { Kbd } from "@/components/ui/kbd"
import { usePortalContainer } from "@/components/ui/portal-container"

function TooltipProvider({
  delay = 0,
  ...props
}: TooltipPrimitive.Provider.Props) {
  return (
    <TooltipPrimitive.Provider
      data-slot="tooltip-provider"
      delay={delay}
      {...props}
    />
  )
}

// Tooltips ignore the pointer, so they do not block the controls behind
// them. They close when the pointer leaves the trigger.
function Tooltip({
  disableHoverablePopup = true,
  ...props
}: TooltipPrimitive.Root.Props) {
  return (
    <TooltipPrimitive.Root
      data-slot="tooltip"
      disableHoverablePopup={disableHoverablePopup}
      {...props}
    />
  )
}

function TooltipTrigger({ ...props }: TooltipPrimitive.Trigger.Props) {
  return <TooltipPrimitive.Trigger data-slot="tooltip-trigger" {...props} />
}

function TooltipArrow() {
  return (
    <TooltipPrimitive.Arrow className="size-2.5 translate-y-[calc(-50%-2px)] rotate-45 rounded-[2px] bg-tooltip fill-tooltip data-[side=bottom]:top-1 data-[side=inline-end]:top-1/2! data-[side=inline-end]:-left-1 data-[side=inline-end]:-translate-y-1/2 data-[side=inline-start]:top-1/2! data-[side=inline-start]:-right-1 data-[side=inline-start]:-translate-y-1/2 data-[side=left]:top-1/2! data-[side=left]:-right-1 data-[side=left]:-translate-y-1/2 data-[side=right]:top-1/2! data-[side=right]:-left-1 data-[side=right]:-translate-y-1/2 data-[side=top]:-bottom-2.5" />
  )
}

function TooltipContent({
  className,
  positionerClassName,
  side = "top",
  sideOffset = 4,
  align = "center",
  alignOffset = 0,
  children,
  ...props
}: TooltipPrimitive.Popup.Props &
  Pick<
    TooltipPrimitive.Positioner.Props,
    "align" | "alignOffset" | "side" | "sideOffset"
  > & {
    positionerClassName?: string
  }) {
  const portalContainer = usePortalContainer()
  return (
    <TooltipPrimitive.Portal container={portalContainer}>
      <TooltipPrimitive.Positioner
        align={align}
        alignOffset={alignOffset}
        side={side}
        sideOffset={sideOffset}
        className={cn("pointer-events-none isolate z-50", positionerClassName)}
      >
        <TooltipPrimitive.Popup
          data-slot="tooltip-content"
          className={cn(
            "z-50 w-fit max-w-[min(42rem,calc(100vw-2rem))] origin-(--transform-origin) rounded-md bg-tooltip px-3 py-1.5 text-xs text-tooltip-foreground has-data-[slot=kbd]:pr-1.5 data-[side=bottom]:slide-in-from-top-2 data-[side=inline-end]:slide-in-from-left-2 data-[side=inline-start]:slide-in-from-right-2 data-[side=left]:slide-in-from-right-2 data-[side=right]:slide-in-from-left-2 data-[side=top]:slide-in-from-bottom-2 data-[state=delayed-open]:animate-in data-[state=delayed-open]:fade-in-0 data-[state=delayed-open]:zoom-in-95 data-open:animate-in data-open:fade-in-0 data-open:zoom-in-95 data-closed:animate-out data-closed:fade-out-0 data-closed:zoom-out-95",
            className
          )}
          {...props}
        >
          {/* The text is cut here, because the arrow is outside the box. It is
              above the arrow, which reaches under the shortcut. */}
          <div className="relative z-10 flex max-h-[min(24rem,calc(100vh-2rem))] min-w-0 items-center gap-1.5 overflow-hidden wrap-anywhere whitespace-pre-wrap">
            {children}
          </div>
          <TooltipArrow />
        </TooltipPrimitive.Popup>
      </TooltipPrimitive.Positioner>
    </TooltipPrimitive.Portal>
  )
}

type TooltipTextProps = {
  title: React.ReactNode
  kbd?: React.ReactNode
  rows?: Array<{ title: React.ReactNode; kbd?: React.ReactNode }>
}

function TooltipText({ title, kbd, rows }: TooltipTextProps) {
  return rows ? (
    <span className="flex flex-col gap-1">
      {rows.map((row, rowOffset) => (
        <span
          key={`tooltip-row-${rowOffset}`}
          className="flex items-center justify-between gap-3"
        >
          <span className="min-w-0">{row.title}</span>
          {row.kbd ? <Kbd data-slot="kbd">{row.kbd}</Kbd> : null}
        </span>
      ))}
    </span>
  ) : (
    <>
      <span className="min-w-0">{title}</span>
      {kbd ? <Kbd data-slot="kbd">{kbd}</Kbd> : null}
    </>
  )
}

/**
 * One tooltip for a row of buttons: it moves from button to button. Give the
 * group to the `TitleTooltip` of each button, and draw one `GroupTooltip`.
 */
type TooltipGroup = TooltipPrimitive.Handle<TooltipTextProps>

function createTooltipGroup(): TooltipGroup {
  return TooltipPrimitive.createHandle<TooltipTextProps>()
}

/** The tooltip stays open while the pointer crosses the gap to a neighbor. */
const GROUP_CLOSE_DELAY_MS = 80

function GroupTooltip({
  group,
  side = "right",
}: {
  group: TooltipGroup
  side?: TooltipPrimitive.Positioner.Props["side"]
}) {
  const portalContainer = usePortalContainer()
  return (
    <TooltipPrimitive.Root
      handle={group}
      disableHoverablePopup
      onOpenChange={(open, details) => {
        // The menu or the popover of the button shows already.
        if (open && details.trigger?.ariaExpanded === "true") details.cancel()
      }}
    >
      {({ payload }) => (
        <TooltipPrimitive.Portal container={portalContainer}>
          <TooltipPrimitive.Positioner
            side={side}
            sideOffset={4}
            className="pointer-events-none isolate z-50 h-(--positioner-height) w-(--positioner-width) transition-[top,left,right,bottom,transform] duration-200 ease-out data-instant:transition-none motion-reduce:transition-none"
          >
            <TooltipPrimitive.Popup
              data-slot="tooltip-content"
              className="h-(--popup-height,auto) w-(--popup-width,auto) max-w-[min(42rem,calc(100vw-2rem))] origin-(--transform-origin) rounded-md bg-tooltip text-xs text-tooltip-foreground transition-[width,height,opacity,scale] duration-200 ease-out data-ending-style:scale-95 data-ending-style:opacity-0 data-instant:transition-none data-starting-style:scale-95 data-starting-style:opacity-0 motion-reduce:transition-none"
            >
              <TooltipArrow />
              <TooltipPrimitive.Viewport className="relative z-10 size-full overflow-clip rounded-[inherit] whitespace-nowrap [&_[data-current]]:transition-opacity [&_[data-current]]:duration-200 [&_[data-current][data-starting-style]]:opacity-0 [&_[data-previous]]:transition-opacity [&_[data-previous]]:duration-200 [&_[data-previous][data-ending-style]]:opacity-0">
                {payload ? (
                  <div className="flex items-center gap-1.5 px-3 py-1.5 has-data-[slot=kbd]:pr-1.5">
                    <TooltipText {...payload} />
                  </div>
                ) : null}
              </TooltipPrimitive.Viewport>
            </TooltipPrimitive.Popup>
          </TooltipPrimitive.Positioner>
        </TooltipPrimitive.Portal>
      )}
    </TooltipPrimitive.Root>
  )
}

function TitleTooltip({
  title,
  children,
  kbd,
  rows,
  side,
  align,
  sideOffset,
  className,
  positionerClassName,
  onlyWhenTruncated = false,
  openWhen,
  group,
}: TooltipTextProps & {
  children: React.ReactElement
  /** The tooltip of the row of buttons that shows this title. */
  group?: TooltipGroup
  /** Open only when the text of the trigger does not fit, so it is cut off. */
  onlyWhenTruncated?: boolean
  /** Open only when this returns true for the trigger element. */
  openWhen?: (trigger: HTMLElement) => boolean
} & Pick<
    React.ComponentProps<typeof TooltipContent>,
    "align" | "className" | "positionerClassName" | "side" | "sideOffset"
  >) {
  const triggerRef = React.useRef<HTMLButtonElement>(null)
  const [open, setOpen] = React.useState(false)
  if (!title) return children

  if (group)
    return (
      <TooltipPrimitive.Trigger
        data-slot="tooltip-trigger"
        handle={group}
        payload={{ title, kbd, rows }}
        closeDelay={GROUP_CLOSE_DELAY_MS}
        render={children}
      />
    )

  const truncatedProps =
    onlyWhenTruncated || openWhen
      ? {
          open,
          onOpenChange: (nextOpen: boolean) => {
            const trigger = triggerRef.current
            if (nextOpen && trigger) {
              if (
                onlyWhenTruncated &&
                trigger.scrollWidth <= trigger.clientWidth
              )
                return
              if (openWhen && !openWhen(trigger)) return
            }
            setOpen(nextOpen)
          },
        }
      : {}

  return (
    <Tooltip {...truncatedProps}>
      <TooltipTrigger ref={triggerRef} render={children} />
      <TooltipContent
        side={side}
        align={align}
        sideOffset={sideOffset}
        className={className}
        positionerClassName={positionerClassName}
      >
        <TooltipText title={title} kbd={kbd} rows={rows} />
      </TooltipContent>
    </Tooltip>
  )
}

export {
  Tooltip,
  TooltipTrigger,
  TooltipContent,
  TooltipProvider,
  TitleTooltip,
  GroupTooltip,
  createTooltipGroup,
}
