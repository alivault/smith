import { Toast as ToastPrimitive } from "@base-ui/react/toast"
import { type ReactNode, useEffect, useRef } from "react"
import { Button } from "./button.tsx"
import {
  CircleAlertIcon,
  CircleCheckIcon,
  InfoIcon,
  TriangleAlertIcon,
  XIcon,
} from "./icons.ts"
import { cn } from "./utils.ts"

type Kind = "success" | "error" | "warning" | "info"
type Options = {
  /** The same id again changes the toast that is open. */
  id?: string
  description?: ReactNode
  /** A press anywhere on the toast. */
  onOpen?: () => void
  timeout?: number
}
type Data = { onOpen: (() => void) | undefined; shows: number }

const manager = ToastPrimitive.createToastManager<Data>()
const show =
  (type: Kind) =>
  (title: string, { id, description, onOpen, timeout }: Options = {}) =>
    manager.add({
      ...(id === undefined ? {} : { id }),
      title,
      description,
      type,
      // Ours counts (see Countdown).
      timeout: 0,
      data: { onOpen, shows: timeout ?? 5000 },
    })

/** Says something for a moment, from anywhere in Smith's page code. */
export const toast = {
  success: show("success"),
  error: show("error"),
  warning: show("warning"),
  info: show("info"),
  dismiss: (id: string) => manager.close(id),
}

const looks = {
  success: { Icon: CircleCheckIcon, tint: "[--tint:var(--color-success)]" },
  error: { Icon: CircleAlertIcon, tint: "[--tint:var(--color-danger)]" },
  warning: { Icon: TriangleAlertIcon, tint: "[--tint:var(--color-warning)]" },
  info: { Icon: InfoIcon, tint: "[--tint:var(--color-primary)]" },
} satisfies Record<Kind, unknown>

/** Where toasts show: once for the page, below the tabs at its end side. */
export function Toaster() {
  return (
    <ToastPrimitive.Provider toastManager={manager} limit={3}>
      <ToastPrimitive.Portal>
        <ToastPrimitive.Viewport
          data-smith-ui=""
          data-smith-toasts=""
          className="pointer-events-none fixed end-[calc(env(safe-area-inset-right,0px)+0.75rem)] top-[calc(env(safe-area-inset-top,0px)+6.75rem)] z-(--semantic-number-layer-overlay) flex w-[min(22rem,calc(100vw-1.5rem))] flex-col gap-2 font-sans text-sm outline-none md:top-[calc(env(safe-area-inset-top,0px)+3.5rem)]"
        >
          <Toasts />
        </ToastPrimitive.Viewport>
      </ToastPrimitive.Portal>
    </ToastPrimitive.Provider>
  )
}

// A press leaves the focus where it was. Tab and F6 still reach the toasts.
const keepFocus = (event: { preventDefault: () => void }) =>
  event.preventDefault()

const step = 200
/**
 * Closes a toast once it was seen long enough. It asks each time whether
 * someone reads or uses the toasts. Base UI's own timer waits for the pointer
 * or the focus to leave, and a toast stayed for good when it missed that: when
 * another one went away under the pointer, or with the window.
 */
function Countdown({ id, shows }: { id: string; shows: number }) {
  const at = useRef<HTMLSpanElement>(null)
  useEffect(() => {
    let left = shows
    const timer = setInterval(() => {
      const all = at.current?.closest("[data-smith-toasts]")
      const read =
        document.hidden ||
        // A finger leaves a hover behind.
        (matchMedia("(hover: hover)").matches && all?.matches(":hover")) ||
        all?.matches(":has(:focus-visible), :focus-visible")
      if (!read && (left -= step) <= 0) manager.close(id)
    }, step)
    return () => clearInterval(timer)
  }, [id, shows])
  return <span ref={at} hidden />
}

function Toasts() {
  const { toasts } = ToastPrimitive.useToastManager<Data>()
  return toasts.map((each) => {
    const { Icon, tint } = looks[(each.type ?? "info") as Kind]
    const open = each.data?.onOpen
    return (
      <ToastPrimitive.Root
        key={each.id}
        toast={each}
        swipeDirection={["right", "up"]}
        data-smith-toast={each.type}
        className={cn(
          "pointer-events-auto relative [transform:translate(var(--toast-swipe-movement-x,0px),var(--toast-swipe-movement-y,0px))] rounded-lg border border-[color-mix(in_oklab,var(--tint)_35%,var(--color-border))] bg-[color-mix(in_oklab,var(--tint)_14%,var(--color-popover))] text-popover-foreground shadow-lg transition-[transform,opacity] duration-200 outline-none select-none focus-visible:ring-3 focus-visible:ring-ring/50 data-ending-style:opacity-0 data-limited:hidden data-starting-style:[transform:translateY(-0.5rem)] data-starting-style:opacity-0 data-swiping:transition-none motion-reduce:transition-none",
          tint
        )}
      >
        <Countdown
          key={each.updateKey}
          id={each.id}
          shows={each.data?.shows ?? 5000}
        />
        <ToastPrimitive.Content className="flex items-center gap-2.5 py-2.5 ps-3 pe-2">
          <Icon aria-hidden="true" className="size-4 shrink-0 text-(--tint)" />
          <div className="min-w-0 flex-1">
            <ToastPrimitive.Title
              render={<p />}
              className="m-0 text-sm leading-5 font-medium [overflow-wrap:anywhere]"
            />
            <ToastPrimitive.Description
              render={<p />}
              dir="auto"
              className="m-0 line-clamp-2 text-xs leading-4 [overflow-wrap:anywhere] text-muted-foreground"
            />
          </div>
          {open && (
            <ToastPrimitive.Close
              aria-label={`Open: ${String(each.title)}`}
              // Never behind another one here, as in a pile.
              aria-hidden={false}
              data-smith-toast-open=""
              className="absolute inset-0 cursor-pointer rounded-[inherit] border-0 bg-transparent p-0 outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
              onMouseDown={keepFocus}
              onClick={open}
            />
          )}
          <ToastPrimitive.Close
            aria-label="Dismiss"
            aria-hidden={false}
            render={<Button variant="ghost" size="icon-sm" />}
            className="relative shrink-0 text-muted-foreground pointer-coarse:size-10"
            onMouseDown={keepFocus}
          >
            <XIcon />
          </ToastPrimitive.Close>
        </ToastPrimitive.Content>
      </ToastPrimitive.Root>
    )
  })
}
