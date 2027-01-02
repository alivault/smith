"use client"

import * as React from "react"
import { Dialog as DialogPrimitive } from "@base-ui/react/dialog"
import { Drawer as DrawerPrimitive } from "@base-ui/react/drawer"

import { cn } from "@/lib/utils"
import { Button } from "@/components/ui/button"
import { XIcon } from "lucide-react"
import { usePortalContainer } from "@/components/ui/portal-container"
import { useIsMobile } from "@/hooks/use-mobile"

const SMITH_DIALOG_CLOSED_EVENT = "smith:dialog-closed"

function dispatchDialogClosedEvent() {
  if (typeof window === "undefined") return

  window.setTimeout(() => {
    window.dispatchEvent(new CustomEvent(SMITH_DIALOG_CLOSED_EVENT))
  }, 160)
}

function blurFocusedElementOutsideDialog() {
  if (typeof document === "undefined") return

  const activeElement = document.activeElement
  if (!(activeElement instanceof HTMLElement)) return
  if (activeElement.closest('[data-slot="dialog-content"]')) return

  activeElement.blur()
}

const CONTENT_WAIT_MS = 300

function useOpenWithContent(open: boolean | undefined, loading: boolean) {
  const [shown, setShown] = React.useState(false)
  const next = Boolean(open) && (shown || !loading)
  if (next !== shown) setShown(next)
  const waits = Boolean(open) && !next
  React.useEffect(() => {
    if (!waits) return
    const timer = window.setTimeout(() => setShown(true), CONTENT_WAIT_MS)
    return () => window.clearTimeout(timer)
  }, [waits])
  return open === undefined ? undefined : next
}

const DISMISS_REASONS: ReadonlySet<string> = new Set([
  "swipe",
  "outside-press",
  "escape-key",
  "close-watcher",
])

type DialogRootProps = Pick<
  DialogPrimitive.Root.Props,
  "defaultOpen" | "open" | "onOpenChangeComplete"
> & {
  children?: React.ReactNode
  onOpenChange?: (open: boolean) => void
}

const DrawerTypedContext = React.createContext<React.RefObject<boolean> | null>(
  null
)

function useDrawerInstead(wanted: boolean, open: boolean) {
  const isDrawer = useIsMobile() && wanted
  const [shown, setShown] = React.useState(isDrawer)
  if (!open && shown !== isDrawer) setShown(isDrawer)
  return shown
}

function Dialog({
  open: wantsOpen,
  loading = false,
  focusPromptOnClose = true,
  drawer = true,
  drawerLocked = false,
  ...props
}: DialogRootProps & {
  loading?: boolean
  focusPromptOnClose?: boolean
  drawer?: boolean
  drawerLocked?: boolean
}) {
  const open = useOpenWithContent(wantsOpen, loading)
  const isDrawer = useDrawerInstead(drawer, Boolean(open))
  const wasOpenRef = React.useRef(open === true)

  React.useLayoutEffect(() => {
    const nextOpen = open === true
    if (nextOpen && !wasOpenRef.current) {
      blurFocusedElementOutsideDialog()
    }
    if (!nextOpen && wasOpenRef.current && focusPromptOnClose) {
      dispatchDialogClosedEvent()
    }
    wasOpenRef.current = nextOpen
  }, [focusPromptOnClose, open])

  if (isDrawer)
    return <DialogDrawer open={open} locked={drawerLocked} {...props} />
  return (
    <DrawerTypedContext value={null}>
      <DialogPrimitive.Root data-slot="dialog" open={open} {...props} />
    </DrawerTypedContext>
  )
}

function DialogDrawer({
  children,
  locked,
  onOpenChange,
  onOpenChangeComplete,
  open,
  ...props
}: DialogRootProps & { locked: boolean }) {
  const typedRef = React.useRef(false)
  const [closing, setClosing] = React.useState(false)
  const [canSlideIn, setCanSlideIn] = React.useState(false)
  React.useEffect(() => setCanSlideIn(true), [])
  React.useEffect(() => {
    if (!open) typedRef.current = false
  }, [open])
  return (
    <DrawerPrimitive.Root
      {...props}
      open={open && canSlideIn && !closing}
      onOpenChange={(next, details) => {
        if (next) return onOpenChange?.(next)
        if (
          (locked || typedRef.current) &&
          DISMISS_REASONS.has(details.reason)
        ) {
          details.cancel()
          return
        }
        setClosing(true)
      }}
      onOpenChangeComplete={(next) => {
        onOpenChangeComplete?.(next)
        if (next || !closing) return
        setClosing(false)
        onOpenChange?.(false)
      }}
    >
      <DrawerPrimitive.VirtualKeyboardProvider>
        <DrawerTypedContext value={typedRef}>{children}</DrawerTypedContext>
      </DrawerPrimitive.VirtualKeyboardProvider>
    </DrawerPrimitive.Root>
  )
}

function DialogPortal({ ...props }: DialogPrimitive.Portal.Props) {
  return (
    <DialogPrimitive.Portal
      data-slot="dialog-portal"
      container={usePortalContainer()}
      {...props}
    />
  )
}

export function DialogTrigger({ ...props }: DialogPrimitive.Trigger.Props) {
  return <DialogPrimitive.Trigger data-slot="dialog-trigger" {...props} />
}

export function DialogClose({ ...props }: DialogPrimitive.Close.Props) {
  return <DialogPrimitive.Close data-slot="dialog-close" {...props} />
}

function DialogOverlay({
  className,
  ...props
}: DialogPrimitive.Backdrop.Props) {
  return (
    <DialogPrimitive.Backdrop
      data-slot="dialog-overlay"
      className={cn(
        "fixed inset-0 isolate z-50 bg-black/50 duration-100 data-open:animate-in data-open:fade-in-0 data-closed:animate-out data-closed:fade-out-0",
        className
      )}
      {...props}
    />
  )
}

type DialogContentProps = Omit<
  DialogPrimitive.Popup.Props,
  "className" | "render" | "style"
> & { className?: string }

const TEXT_FIELDS =
  "textarea, input:not([cmdk-input], [type=search], [type=checkbox], [type=radio], [type=range])"

function hasText(content: HTMLElement) {
  return Array.from(
    content.querySelectorAll<HTMLInputElement | HTMLTextAreaElement>(
      TEXT_FIELDS
    )
  ).some((field) => field.value.trim() !== "")
}

const HEIGHT_GLIDE = {
  composite: "add",
  duration: 250,
  easing: "cubic-bezier(0.32, 0.72, 0, 1)",
} as const satisfies KeyframeAnimationOptions

function DrawerHeightGlide({
  popupRef,
}: {
  popupRef: React.RefObject<HTMLDivElement | null>
}) {
  React.useEffect(() => {
    const popup = popupRef.current
    if (!popup) return
    let height = popup.offsetHeight
    let wasAboveKeyboard = false
    const observer = new ResizeObserver(() => {
      const grown = popup.offsetHeight - height
      height = popup.offsetHeight
      const aboveKeyboard = parseFloat(getComputedStyle(popup).marginBottom) > 0
      const keyboardMoved = aboveKeyboard !== wasAboveKeyboard
      wasAboveKeyboard = aboveKeyboard
      const still = window.matchMedia(
        "(prefers-reduced-motion: reduce)"
      ).matches
      if (!grown || aboveKeyboard || keyboardMoved || still) return
      popup.animate(
        [
          { transform: `translateY(${grown}px)` },
          { transform: "translateY(0)" },
        ],
        HEIGHT_GLIDE
      )
    })
    observer.observe(popup)
    return () => observer.disconnect()
  }, [popupRef])
  return null
}

function DrawerBody(props: DrawerPrimitive.Content.Props) {
  const [ignoresAutoFocus, setIgnoresAutoFocus] = React.useState(
    () => window.matchMedia("(pointer: coarse)").matches
  )
  React.useEffect(() => setIgnoresAutoFocus(false), [])
  return <DrawerPrimitive.Content inert={ignoresAutoFocus} {...props} />
}

function DrawerDialogContent({
  children,
  className,
  initialFocus,
  typedRef,
  ...props
}: DialogContentProps & {
  typedRef: React.RefObject<boolean>
}) {
  const popupRef = React.useRef<HTMLDivElement>(null)
  return (
    <DrawerPrimitive.Portal container={usePortalContainer()}>
      <DrawerPrimitive.Backdrop
        data-slot="dialog-overlay"
        className="fixed inset-0 z-50 bg-black/40 opacity-[calc(1-var(--drawer-swipe-progress,0))] transition-opacity duration-400 ease-[cubic-bezier(0.32,0.72,0,1)] data-ending-style:opacity-0 data-ending-style:duration-300 data-starting-style:opacity-0 data-swiping:duration-0"
      />
      <DrawerPrimitive.Viewport className="fixed inset-0 z-50 flex touch-none items-end">
        <DrawerPrimitive.Popup
          ref={popupRef}
          data-slot="dialog-content"
          data-drawer
          initialFocus={initialFocus ?? popupRef}
          className="relative mb-(--drawer-keyboard-inset,0px) flex max-h-[calc(90svh-var(--drawer-keyboard-inset,0px))] w-full [transform:translateY(var(--drawer-swipe-movement-y,0px))] touch-none flex-col rounded-t-[calc(20px*var(--corner-scale,1))] border border-b-0 border-border bg-popover pb-[max(0px,var(--safe-bottom)-var(--drawer-keyboard-inset,0px))] text-sm text-popover-foreground shadow-lg transition-transform duration-400 ease-[cubic-bezier(0.32,0.72,0,1)] outline-none after:pointer-events-none after:absolute after:-inset-x-px after:top-full after:h-screen after:bg-popover data-ending-style:[transform:translateY(100%)] data-ending-style:duration-300 data-starting-style:[transform:translateY(100%)] data-swiping:duration-0 data-swiping:select-none motion-reduce:transition-none"
          {...props}
        >
          <DrawerHeightGlide popupRef={popupRef} />
          <div
            aria-hidden="true"
            className="mx-auto mt-3 h-[5px] w-8 shrink-0 rounded-full bg-[#e2e2e2]/70"
          />
          <DrawerBody
            className={cn(
              "grid min-h-0 touch-auto grid-cols-1 gap-4 overflow-y-auto overscroll-contain px-4 pt-3 pb-4",
              className
            )}
            onInput={(event) => {
              typedRef.current = hasText(event.currentTarget)
            }}
          >
            {children}
          </DrawerBody>
          <DrawerPrimitive.Close className="sr-only">
            Close
          </DrawerPrimitive.Close>
        </DrawerPrimitive.Popup>
      </DrawerPrimitive.Viewport>
    </DrawerPrimitive.Portal>
  )
}

function DialogContent({
  className,
  children,
  showCloseButton = true,
  ...props
}: DialogContentProps & {
  showCloseButton?: boolean
}) {
  const typedRef = React.useContext(DrawerTypedContext)
  if (typedRef)
    return (
      <DrawerDialogContent className={className} typedRef={typedRef} {...props}>
        {children}
      </DrawerDialogContent>
    )
  return (
    <DialogPortal>
      <DialogOverlay />
      <DialogPrimitive.Popup
        data-slot="dialog-content"
        className={cn(
          "fixed top-1/2 left-1/2 z-50 grid max-h-dvh w-full max-w-[calc(100%-2rem)] -translate-x-1/2 -translate-y-1/2 grid-cols-1 gap-4 overflow-y-auto rounded-xl bg-popover p-4 text-sm text-popover-foreground ring-1 ring-foreground/10 duration-100 outline-none sm:max-h-[80vh] sm:max-w-sm data-open:animate-in data-open:fade-in-0 data-open:zoom-in-95 data-closed:animate-out data-closed:fade-out-0 data-closed:zoom-out-95",
          className
        )}
        {...props}
      >
        {children}
        {showCloseButton && (
          <DialogPrimitive.Close
            data-slot="dialog-close"
            render={
              <Button
                variant="ghost"
                className="absolute top-2 right-2"
                size="icon-sm"
              />
            }
          >
            <XIcon />
            <span className="sr-only">Close</span>
          </DialogPrimitive.Close>
        )}
      </DialogPrimitive.Popup>
    </DialogPortal>
  )
}

function DialogHeader({ className, ...props }: React.ComponentProps<"div">) {
  return (
    <div
      data-slot="dialog-header"
      className={cn("flex flex-col gap-2", className)}
      {...props}
    />
  )
}

function DialogFooter({
  className,
  showCloseButton = false,
  children,
  ...props
}: React.ComponentProps<"div"> & {
  showCloseButton?: boolean
}) {
  return (
    <div
      data-slot="dialog-footer"
      className={cn(
        "-mx-4 -mb-4 flex flex-col-reverse gap-2 rounded-b-xl border-t bg-muted/50 p-4 in-data-drawer:rounded-none in-data-drawer:border-border/70 in-data-drawer:bg-transparent sm:flex-row sm:justify-end",
        className
      )}
      {...props}
    >
      {children}
      {showCloseButton && (
        <DialogPrimitive.Close render={<Button variant="outline" />}>
          Close
        </DialogPrimitive.Close>
      )}
    </div>
  )
}

function DialogTitle({ className, ...props }: DialogPrimitive.Title.Props) {
  return (
    <DialogPrimitive.Title
      data-slot="dialog-title"
      className={cn(
        "font-heading text-base leading-none font-medium",
        className
      )}
      {...props}
    />
  )
}

function DialogDescription({
  className,
  ...props
}: DialogPrimitive.Description.Props) {
  return (
    <DialogPrimitive.Description
      data-slot="dialog-description"
      className={cn(
        "text-sm text-muted-foreground *:[a]:underline *:[a]:underline-offset-3 *:[a]:hover:text-foreground",
        className
      )}
      {...props}
    />
  )
}

export {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
}
