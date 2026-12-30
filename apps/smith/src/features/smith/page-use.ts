/** When the user last used this page, with the pointer or the keyboard. */
let usedAt: number | undefined

if (typeof window !== "undefined")
  for (const type of ["pointerdown", "keydown", "wheel", "touchstart"])
    window.addEventListener(
      type,
      (event) => {
        if (event.isTrusted) usedAt = performance.now()
      },
      { capture: true, passive: true }
    )

/** Milliseconds; undefined before the first use. */
export function msSincePageUse() {
  return usedAt === undefined ? undefined : performance.now() - usedAt
}
