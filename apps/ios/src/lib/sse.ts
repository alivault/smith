/**
 * A Server-Sent Events reader on `expo/fetch`, which streams the response
 * body (React Native has no EventSource). It reconnects with a back-off and
 * sends `Last-Event-ID`, so the server replays what the app missed.
 */
import { fetch } from "expo/fetch"

export type EventStreamOptions = {
  url: () => string
  onEvent: (data: unknown) => void
  onStatus?: (status: "connecting" | "open" | "closed") => void
  /** Send Last-Event-ID on a reconnect (default true). */
  resume?: boolean
}

export type EventStream = {
  close: () => void
  /** Drop the connection and connect again at once, without Last-Event-ID. */
  restart: () => void
}

/** Parse SSE text; returns the events and the rest that is not complete. */
export function parseSseChunk(buffer: string) {
  const events: Array<{ id?: string; data: string }> = []
  let rest = buffer
  for (;;) {
    const match = /\r?\n\r?\n/.exec(rest)
    if (!match) break
    const block = rest.slice(0, match.index)
    rest = rest.slice(match.index + match[0].length)
    let id: string | undefined
    const data: string[] = []
    for (const line of block.split(/\r?\n/)) {
      if (!line || line.startsWith(":")) continue
      const colon = line.indexOf(":")
      const field = colon < 0 ? line : line.slice(0, colon)
      let value = colon < 0 ? "" : line.slice(colon + 1)
      if (value.startsWith(" ")) value = value.slice(1)
      if (field === "data") data.push(value)
      else if (field === "id") id = value
    }
    if (data.length > 0) events.push({ id, data: data.join("\n") })
  }
  return { events, rest }
}

export function openEventStream(options: EventStreamOptions): EventStream {
  let closed = false
  let controller: AbortController | undefined
  let lastEventId: string | undefined
  let attempt = 0
  let retryTimer: ReturnType<typeof setTimeout> | undefined

  const run = async () => {
    if (closed) return
    controller = new AbortController()
    const signal = controller.signal
    options.onStatus?.("connecting")
    try {
      const headers: Record<string, string> = { accept: "text/event-stream" }
      if (lastEventId && options.resume !== false)
        headers["last-event-id"] = lastEventId
      const response = await fetch(options.url(), { headers, signal })
      if (!response.ok || !response.body)
        throw new Error(`Event stream failed: ${response.status}`)
      options.onStatus?.("open")
      attempt = 0
      const reader = response.body.getReader()
      const decoder = new TextDecoder()
      let buffer = ""
      for (;;) {
        const { done, value } = await reader.read()
        if (done) break
        buffer += decoder.decode(value, { stream: true })
        const parsed = parseSseChunk(buffer)
        buffer = parsed.rest
        for (const event of parsed.events) {
          if (event.id) lastEventId = event.id
          let data: unknown
          try {
            data = JSON.parse(event.data)
          } catch {
            continue
          }
          options.onEvent(data)
        }
      }
    } catch {
      // Reconnect below.
    }
    if (closed || signal.aborted) return
    options.onStatus?.("closed")
    attempt += 1
    const delay = Math.min(10_000, 500 * 2 ** Math.min(attempt, 5))
    retryTimer = setTimeout(() => void run(), delay)
  }

  void run()

  return {
    close() {
      closed = true
      if (retryTimer) clearTimeout(retryTimer)
      controller?.abort()
    },
    restart() {
      if (closed) return
      if (retryTimer) clearTimeout(retryTimer)
      lastEventId = undefined
      controller?.abort()
      attempt = 0
      void run()
    },
  }
}
