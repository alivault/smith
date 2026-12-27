const indicators = new Set([
  "smith-spin",
  "smith-running",
  "smith-loading-turn",
])

/**
 * In desktop Safari, even a lone CSS spinner stutters during a scroll while
 * requestAnimationFrame keeps time. Advance our indicators on that clock for
 * the gesture. Keep their CSS keyframes (including the shimmer's ::after),
 * layers and original start times: no restart at either end of the scroll.
 *
 * Only for a scroll by hand. The page also scrolls by itself, to follow an
 * answer as it comes: it is busy then, and its own clock is the one that
 * stutters.
 */
export function scrollMotion() {
  if (
    !/AppleWebKit/.test(navigator.userAgent) ||
    /(Chrome|Chromium|Edg)\//.test(navigator.userAgent) ||
    !matchMedia("(pointer: fine)").matches
  )
    return

  const clocks = new Map<CSSAnimation, number>()
  let frame = 0
  let lastScroll = 0
  let lastWheel = -Infinity
  let collect = true

  function release() {
    cancelAnimationFrame(frame)
    frame = 0
    for (const [animation, start] of clocks) {
      if (animation.playState === "paused") animation.startTime = start
    }
    clocks.clear()
    collect = true
  }

  function tick(now: number) {
    if (now - lastScroll > 100) return release()
    if (collect) {
      collect = false
      for (const animation of document.getAnimations()) {
        if (
          animation instanceof CSSAnimation &&
          indicators.has(animation.animationName) &&
          animation.playState === "running" &&
          typeof animation.startTime === "number"
        ) {
          clocks.set(animation, animation.startTime)
          animation.pause()
        }
      }
    }
    // A step can finish or leave the page during a scroll. Never seek a
    // cancelled animation: setting its currentTime would bring it back.
    for (const animation of clocks.keys()) {
      if (animation.playState !== "paused") clocks.delete(animation)
    }
    for (const [animation, start] of clocks) animation.currentTime = now - start
    frame = requestAnimationFrame(tick)
  }

  // Its glide after the fingers leave the trackpad sends these too.
  function wheel() {
    lastWheel = performance.now()
  }
  function scroll() {
    const now = performance.now()
    if (now - lastWheel > 100) return
    lastScroll = now
    if (!frame) frame = requestAnimationFrame(tick)
  }
  function started(event: AnimationEvent) {
    // In particular, the jump spinner appears after leaving the end.
    if (indicators.has(event.animationName)) collect = true
  }
  const passive = { capture: true, passive: true }
  document.addEventListener("wheel", wheel, passive)
  document.addEventListener("scroll", scroll, true)
  document.addEventListener("animationstart", started, true)
  document.addEventListener("visibilitychange", release)
  return () => {
    document.removeEventListener("wheel", wheel, true)
    document.removeEventListener("scroll", scroll, true)
    document.removeEventListener("animationstart", started, true)
    document.removeEventListener("visibilitychange", release)
    release()
  }
}
