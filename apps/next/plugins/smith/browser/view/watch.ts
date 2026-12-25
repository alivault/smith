import type { Frame } from "./contract.ts"

// One request/decode at a time. Never retain an old frame through a busy
// response, a hung request, a lost grant, or a replacement browser process.
export function watch(options: {
  generation?: string | undefined
  after?: string | undefined
  read: (
    generation: string | undefined,
    signal: AbortSignal
  ) => Promise<Frame | null>
  draw: (jpeg: Uint8Array, signal: AbortSignal) => Promise<void>
  clear: () => void
  status: (
    message: string,
    ended: boolean,
    shot?: Pick<Frame, "generation" | "frame">
  ) => void
}) {
  const controller = new AbortController()
  const { signal } = controller
  let generation = options.generation
  let timer: ReturnType<typeof setTimeout> | undefined
  function stop(reason?: string) {
    if (signal.aborted) return
    controller.abort()
    clearTimeout(timer)
    options.clear()
    if (reason) options.status(reason, true)
  }
  async function poll() {
    timer = setTimeout(() => stop("Live view timed out."), 5000)
    try {
      const frame = await options.read(generation, signal)
      if (signal.aborted) return
      if (
        !frame ||
        (generation !== undefined && frame.generation !== generation)
      )
        return stop("No active browser, or the browser restarted.")
      generation = frame.generation
      if (frame.jpeg && (!options.after || frame.frame !== options.after)) {
        await options.draw(frame.jpeg, signal)
        if (signal.aborted) return
        options.status("Live · read only", false, frame)
      } else {
        options.clear()
        options.status("Waiting for the next screenshot…", false)
      }
      clearTimeout(timer)
      timer = setTimeout(() => void poll(), 2500)
    } catch {
      stop("Live view unavailable. Check access and try again.")
    }
  }
  void poll()
  return () => stop()
}
