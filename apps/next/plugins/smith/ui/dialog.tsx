import { Dialog as DialogPrimitive } from "@base-ui/react/dialog"
import { Drawer as DrawerPrimitive } from "@base-ui/react/drawer"
import { useNarrowViewport } from "@earendil-works/pi-roam/v1/web"
import {
  CommandScopeProvider,
  useOverlayCommandScope,
} from "@earendil-works/pi-roam/v1/web/kit"
import {
  type ComponentProps,
  type ReactNode,
  type RefObject,
  useCallback,
  useLayoutEffect,
  useRef,
} from "react"
import { Button } from "./button.tsx"
import { XIcon } from "./icons.ts"
import { cn } from "./utils.ts"

// Production Smith's shadcn dialog. The host's page history, stacking order and
// command scopes decide when it is open and which shortcuts work inside it.
const layer = "z-(--semantic-number-layer-overlay)"
const overlay = cn(
  "fixed inset-0 bg-black/50 duration-100 data-open:animate-in data-open:fade-in-0 data-closed:animate-out data-closed:fade-out-0",
  layer
)

export type Data = Readonly<Record<`data-${string}`, string | undefined>>
export type SurfaceProps = {
  children: ReactNode
  onClose: () => void
  /** An action is running: only its outcome (or Back) closes the dialog. */
  busy?: boolean
  /** On a phone: a sheet sized to its content, or one filling the window. */
  phone?: "content" | "full"
  className?: string | undefined
  phoneClassName?: string | undefined
  initialFocus?: RefObject<HTMLElement | null> | undefined
  data?: Data | undefined
}

/** A centered dialog on a desktop and a swipeable sheet on a phone. */
export function Surface(props: SurfaceProps) {
  const narrow = useNarrowViewport()
  const last = useRef(narrow)
  const swapping = useRef(false)
  const popup = useRef<HTMLElement>(null)
  // Resizing across the phone width replaces one surface with the other, and
  // remounts the page behind them. Neither the surface that goes nor that page
  // may take the focus from the one that came.
  useLayoutEffect(() => {
    if (last.current === narrow) return
    last.current = narrow
    swapping.current = true
    const claim = () => {
      const at = document.activeElement
      if (!at?.closest('[role="dialog"], [role="listbox"], [role="menu"]'))
        popup.current?.focus({ preventScroll: true })
    }
    const frame = requestAnimationFrame(claim)
    document.addEventListener("focusin", claim)
    const timer = setTimeout(() => {
      claim()
      done()
    }, 250)
    const done = () => {
      cancelAnimationFrame(frame)
      clearTimeout(timer)
      document.removeEventListener("focusin", claim)
      swapping.current = false
    }
    return done
  }, [narrow])
  const shared = {
    ...props,
    popup,
    finalFocus: () => !swapping.current,
  }
  return narrow ? <PhoneSurface {...shared} /> : <DesktopSurface {...shared} />
}
/** The host's scope and our own reference, on one element. */
function useRefs(
  scope: (element: Element | null) => (() => void) | undefined,
  own: RefObject<HTMLElement | null>
) {
  return useCallback(
    (element: HTMLElement | null) => {
      own.current = element
      const leave = scope(element)
      return () => {
        if (own.current === element) own.current = null
        leave?.()
      }
    },
    [scope, own]
  )
}
type Shown = SurfaceProps & {
  finalFocus: () => boolean
  popup: RefObject<HTMLElement | null>
}

function DesktopSurface({
  children,
  onClose,
  busy,
  className,
  initialFocus,
  finalFocus,
  popup,
  data,
}: Shown) {
  const scope = useOverlayCommandScope()
  const ref = useRefs(scope.ref, popup)
  return (
    <DialogPrimitive.Root
      open
      onOpenChange={(open) => {
        if (!open && !busy) onClose()
      }}
    >
      <DialogPrimitive.Portal>
        <DialogPrimitive.Backdrop
          data-smith-ui=""
          data-slot="dialog-overlay"
          className={overlay}
        />
        <DialogPrimitive.Popup
          ref={ref}
          data-smith-ui=""
          data-slot="dialog-content"
          initialFocus={initialFocus}
          finalFocus={finalFocus}
          className={cn(
            "fixed top-1/2 left-1/2 flex max-h-[min(85dvh,52rem)] w-full max-w-[min(32rem,calc(100vw-2rem))] -translate-x-1/2 -translate-y-1/2 flex-col rounded-xl bg-popover font-sans text-sm text-popover-foreground shadow-lg ring-1 ring-foreground/10 duration-100 outline-none data-open:animate-in data-open:fade-in-0 data-open:zoom-in-95 data-closed:animate-out data-closed:fade-out-0 data-closed:zoom-out-95",
            layer,
            className
          )}
          {...data}
        >
          <CommandScopeProvider scope={scope}>{children}</CommandScopeProvider>
        </DialogPrimitive.Popup>
      </DialogPrimitive.Portal>
    </DialogPrimitive.Root>
  )
}

function PhoneSurface({
  children,
  onClose,
  busy,
  phone = "content",
  phoneClassName,
  initialFocus,
  finalFocus,
  popup,
  data,
}: Shown) {
  const scope = useOverlayCommandScope()
  const ref = useRefs(scope.ref, popup)
  return (
    <DrawerPrimitive.Root
      open
      onOpenChange={(open) => {
        if (!open && !busy) onClose()
      }}
    >
      <DrawerPrimitive.VirtualKeyboardProvider>
        <DrawerPrimitive.Portal>
          <DrawerPrimitive.Backdrop
            data-smith-ui=""
            data-slot="drawer-overlay"
            className={overlay}
          />
          <DrawerPrimitive.Viewport
            data-smith-ui=""
            className={cn("fixed inset-0 flex items-end", layer)}
          >
            <DrawerPrimitive.Popup
              ref={ref}
              data-smith-ui=""
              data-slot="drawer-content"
              data-phone={phone}
              initialFocus={initialFocus}
              finalFocus={finalFocus}
              className={cn(
                "flex max-h-[calc(100dvh-env(safe-area-inset-top,0px)-0.75rem)] w-full [transform:translateY(var(--drawer-swipe-movement-y,0px))] flex-col overflow-hidden rounded-t-[20px] border-t border-border bg-popover font-sans text-sm text-popover-foreground shadow-lg transition-transform duration-200 outline-none data-ending-style:[transform:translateY(100%)] data-starting-style:[transform:translateY(100%)] data-swiping:transition-none data-[phone=full]:h-dvh",
                phoneClassName
              )}
              {...data}
            >
              <span
                aria-hidden="true"
                className="mx-auto mt-2 h-1 w-10 shrink-0 rounded-full bg-muted-foreground/25"
              />
              <CommandScopeProvider scope={scope}>
                {children}
              </CommandScopeProvider>
            </DrawerPrimitive.Popup>
          </DrawerPrimitive.Viewport>
        </DrawerPrimitive.Portal>
      </DrawerPrimitive.VirtualKeyboardProvider>
    </DrawerPrimitive.Root>
  )
}

/** The dialog's accessible name. Dialog and Drawer titles need their own root. */
export function SurfaceTitle({ className, ...props }: ComponentProps<"h2">) {
  const Title = useNarrowViewport()
    ? DrawerPrimitive.Title
    : DialogPrimitive.Title
  return (
    <Title
      data-slot="dialog-title"
      className={cn(
        "m-0 min-w-0 font-heading text-base leading-snug font-medium [overflow-wrap:anywhere]",
        className
      )}
      {...props}
    />
  )
}

export function SurfaceClose({
  className,
  ...props
}: ComponentProps<typeof Button>) {
  return (
    <Button
      type="button"
      variant="ghost"
      size="icon-sm"
      aria-label="Close"
      data-sheet-close=""
      className={cn("shrink-0 pointer-coarse:size-10", className)}
      {...props}
    >
      <XIcon />
    </Button>
  )
}
