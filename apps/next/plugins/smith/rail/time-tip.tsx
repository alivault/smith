import { useEffect, useRef, useState } from "react"
import { tipDelay } from "../ui/tip-delay.ts"
import { Tooltip, TooltipContent } from "../ui/tooltip.tsx"

/** Around the time: it is a small target. */
const near = 4

const whole = (at: number) =>
  new Date(at).toLocaleString(undefined, {
    dateStyle: "full",
    timeStyle: "short",
  })

/** The time of a row that is under the pointer. Its link and menu lie over it. */
function timeAt({ target, clientX: x, clientY: y }: PointerEvent) {
  let part = target instanceof Element ? target : null
  let found: HTMLElement | null = null
  // As far as the row, from the deepest of what lies over the time.
  for (let up = 0; part && !found && up < 6; up++, part = part.parentElement)
    found = part.matches("[data-smith-at]")
      ? (part as HTMLElement)
      : part.querySelector<HTMLElement>("[data-smith-at]")
  if (!found) return
  // An archived row has buttons in the place of its time under the pointer: all
  // of the row but them says the date.
  if (found.matches("[data-coding-archived-at]"))
    return (target as Element).closest("[data-coding-restore-line]")
      ? found
      : undefined
  const box = found.getBoundingClientRect()
  return x >= box.left - near &&
    x <= box.right + near &&
    y >= box.top - near &&
    y <= box.bottom + near
    ? found
    : undefined
}

/**
 * The full date of a row's time. One for the sidebar: the time itself never has
 * the pointer, and in front of the link it would take its clicks and drags.
 */
export function TimeTip() {
  const anchor = useRef<HTMLSpanElement>(null)
  const [shown, show] = useState<HTMLElement>()
  const [open, setOpen] = useState(false)
  useEffect(() => {
    const rail = anchor.current?.closest<HTMLElement>("[data-coding-rail]")
    if (!rail) return
    let over: HTMLElement | undefined
    let timer: ReturnType<typeof setTimeout>
    const to = (next: HTMLElement | undefined) => {
      if (next === over) return
      over = next
      clearTimeout(timer)
      setOpen(false)
      if (next)
        timer = setTimeout(() => {
          show(next)
          setOpen(true)
        }, tipDelay)
    }
    const move = (event: PointerEvent) =>
      to(
        event.pointerType === "mouse" && !event.buttons
          ? timeAt(event)
          : undefined
      )
    // Stays away until the pointer has left the time.
    const hide = () => {
      clearTimeout(timer)
      setOpen(false)
    }
    const leave = () => to(undefined)
    rail.addEventListener("pointermove", move)
    rail.addEventListener("pointerleave", leave)
    rail.addEventListener("pointerdown", hide)
    window.addEventListener("keydown", hide, true)
    window.addEventListener("scroll", leave, true)
    return () => {
      clearTimeout(timer)
      rail.removeEventListener("pointermove", move)
      rail.removeEventListener("pointerleave", leave)
      rail.removeEventListener("pointerdown", hide)
      window.removeEventListener("keydown", hide, true)
      window.removeEventListener("scroll", leave, true)
    }
  }, [])
  const at = Number(shown?.dataset.smithAt)
  return (
    <>
      <span hidden ref={anchor} />
      <Tooltip open={open && !!shown?.isConnected && at > 0}>
        <TooltipContent side="right" anchor={shown}>
          {at > 0 && whole(at)}
        </TooltipContent>
      </Tooltip>
    </>
  )
}
