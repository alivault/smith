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

export function msSincePageUse() {
  return usedAt === undefined ? undefined : performance.now() - usedAt
}
