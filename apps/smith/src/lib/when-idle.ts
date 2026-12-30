export function whenIdle(
  task: () => void,
  { timeout = 3000, fallbackDelay = 1000 } = {}
) {
  if (typeof window.requestIdleCallback === "function") {
    const handle = window.requestIdleCallback(() => task(), { timeout })
    return () => window.cancelIdleCallback(handle)
  }
  const handle = window.setTimeout(task, fallbackDelay)
  return () => window.clearTimeout(handle)
}
