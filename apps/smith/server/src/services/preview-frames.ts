/**
 * The page script for previews at `http://localhost:<port>` that come
 * through a raw TCP forward: the reverse forwards to the browser's computer
 * (`preview-reverse.ts`) and `smith forward` (`forward/cli.ts`). The
 * Preview iframe can then load the dev server at its real origin, and still
 * get the script for Back, Forward, the address, and the background color
 * (`preview-background.ts`).
 *
 * Only iframe documents change. The forward reads the head of each request
 * on a connection:
 *
 * - A GET with `Sec-Fetch-Dest: iframe` (or `frame`) goes to the dev server
 *   on a new connection, through Node's HTTP client. The answer gets the
 *   same changes as on the hub's preview listener (`previewReply`: the
 *   script and its CSP hash in an HTML page, no frame block). The request
 *   headers stay as they are (Host, Origin, Cookie), and the answer has
 *   `Connection: close`: the connection closes after it.
 * - Any other request goes on as bytes, unchanged, on one connection to the
 *   dev server; its response comes back unchanged. A request with a body
 *   (`Content-Length`) goes on as bytes too, then the next head is read.
 * - An upgrade (WebSocket, hot reload), a chunked request, or a head that
 *   is not HTTP/1: from then on, the connection is a raw tunnel.
 *
 * Browsers send the next request on a connection only after the full
 * response (no pipelining), so a response is never cut in two.
 */
import {
  request as httpRequest,
  STATUS_CODES,
  type ClientRequest,
  type IncomingHttpHeaders,
  type OutgoingHttpHeaders,
} from "node:http"
import type { Socket } from "node:net"
import type { Duplex } from "node:stream"

import { previewReply } from "./preview-proxy.ts"

/** The longest request head that the forward reads. */
const MAX_HEAD = 64 * 1024

const FRAME_DESTINATIONS = new Set(["iframe", "frame"])

/** Headers for one connection only: not sent on to the dev server. */
const CONNECTION_HEADERS = new Set([
  "connection",
  "keep-alive",
  "proxy-connection",
  "te",
  "trailer",
  "upgrade",
  "transfer-encoding",
])

export type RequestHead = {
  method: string
  path: string
  /** The headers as the browser sent them: names with their case. */
  raw: Array<[string, string]>
  /** Lower-case names; repeated headers joined. */
  headers: IncomingHttpHeaders
}

/** Parse an HTTP/1 request head (without the empty line at the end). */
export function parseRequestHead(text: string): RequestHead | undefined {
  const lines = text.split("\r\n")
  const start = /^([A-Z][A-Z_-]*) (\S+) HTTP\/1\.[01]$/.exec(lines[0] ?? "")
  if (!start) return undefined
  const raw: Array<[string, string]> = []
  const headers: Record<string, string> = {}
  for (const line of lines.slice(1)) {
    const match = /^([!#$%&'*+.^`|~\w-]+):[ \t]*(.*?)[ \t]*$/.exec(line)
    if (!match) return undefined
    const [, name, value] = match as unknown as [string, string, string]
    raw.push([name, value])
    const key = name.toLowerCase()
    const prior = headers[key]
    headers[key] =
      prior === undefined
        ? value
        : `${prior}${key === "cookie" ? "; " : ", "}${value}`
  }
  return { method: start[1]!, path: start[2]!, raw, headers }
}

/**
 * What the forward does with a request: `frame` (an iframe document: the
 * page script), `raw` (a tunnel from now on), or the length of the body
 * that follows the head.
 */
export function requestKind(
  head: RequestHead | undefined
): "frame" | "raw" | number {
  if (!head) return "raw"
  const { headers } = head
  if (headers.upgrade || head.method === "CONNECT") return "raw"
  if (headers["transfer-encoding"]) return "raw"
  const lengthText = headers["content-length"]
  if (lengthText !== undefined && !/^\d{1,15}$/.test(lengthText)) return "raw"
  const length = Number(lengthText ?? 0)
  const destination = headers["sec-fetch-dest"]?.toString().toLowerCase()
  if (
    head.method === "GET" &&
    length === 0 &&
    destination &&
    FRAME_DESTINATIONS.has(destination)
  )
    return "frame"
  return length
}

/** The request headers for the dev server: as sent, but for the connection. */
function frameRequestHeaders(head: RequestHead) {
  const result: OutgoingHttpHeaders = {}
  for (const [name, value] of head.raw) {
    if (CONNECTION_HEADERS.has(name.toLowerCase())) continue
    const prior = result[name]
    result[name] =
      prior === undefined
        ? value
        : Array.isArray(prior)
          ? [...prior, value]
          : [String(prior), value]
  }
  result.Connection = "close"
  return result
}

/** A response head, with `Connection: close` and no transfer coding. */
function responseHead(
  status: number,
  message: string | undefined,
  headers: OutgoingHttpHeaders
) {
  const lines = [
    `HTTP/1.1 ${status} ${message || STATUS_CODES[status] || ""}`.trimEnd(),
  ]
  for (const [name, value] of Object.entries(headers)) {
    if (value === undefined || CONNECTION_HEADERS.has(name.toLowerCase()))
      continue
    for (const item of Array.isArray(value) ? value : [value])
      lines.push(`${name}: ${String(item).replace(/[\r\n]+/g, " ")}`)
  }
  lines.push("Connection: close")
  return `${lines.join("\r\n")}\r\n\r\n`
}

function ignore() {}

/**
 * Serve the browser's connection `client` on a forwarded localhost port.
 * `connect` opens a new connection to the dev server; the forward opens
 * one when a request needs it. `port` is the dev server's port, for
 * redirects. The client socket can come paused.
 */
export function pipePreviewFrames(
  client: Duplex,
  options: { port: number; connect: () => Promise<Duplex> }
) {
  let target: Duplex | undefined
  let connecting = false
  let buffer: Buffer = Buffer.alloc(0)
  /** Body bytes of the current request that still go on as they are. */
  let remaining = 0
  let mode: "parse" | "raw" | "frame" = "parse"
  let upstream: ClientRequest | undefined

  const closeAll = () => {
    client.destroy()
    target?.destroy()
    upstream?.destroy()
  }
  client.on("error", closeAll)
  client.once("close", () => {
    target?.destroy()
    upstream?.destroy()
  })
  client.once("end", () => {
    if (mode === "parse") target?.end()
  })

  let release = () => {}
  const attach = (socket: Duplex) => {
    target = socket
    const onError = () => closeAll()
    // A close without an end (a reset) closes the client too.
    const onClose = () => {
      if (!socket.readableEnded) client.destroy()
    }
    socket.on("error", onError)
    socket.once("close", onClose)
    // The dev server's bytes, unchanged; its end ends the client.
    socket.pipe(client)
    release = () => {
      socket.unpipe(client)
      socket.off("error", onError)
      socket.off("close", onClose)
      socket.on("error", ignore)
      socket.destroy()
    }
  }
  /** Close the raw connection, without the client. */
  const detach = () => {
    if (!target) return
    target = undefined
    release()
  }

  /** Open the connection for raw bytes; process the buffer after. */
  const open = () => {
    if (connecting) return
    connecting = true
    client.pause()
    options.connect().then(
      (socket) => {
        connecting = false
        if (client.destroyed || mode === "frame") {
          socket.on("error", ignore)
          socket.destroy()
          return
        }
        attach(socket)
        client.resume()
        if (mode === "raw") startRaw()
        else process()
      },
      () => {
        connecting = false
        client.destroy()
      }
    )
  }

  const send = (bytes: Buffer) => {
    if (bytes.length === 0) return
    if (!target!.write(bytes)) {
      client.pause()
      target!.once("drain", () => client.resume())
    }
  }

  /** From now on, a raw tunnel both ways. */
  const startRaw = () => {
    mode = "raw"
    client.off("data", onData)
    if (!target) {
      open()
      return
    }
    send(buffer)
    buffer = Buffer.alloc(0)
    client.pipe(target)
    client.resume()
  }

  const process = () => {
    while (mode === "parse" && buffer.length > 0) {
      if (!target && (remaining > 0 || buffer.includes("\r\n\r\n"))) {
        // Raw bytes need the dev server, but an iframe document does not.
        const end = buffer.indexOf("\r\n\r\n")
        if (
          remaining > 0 ||
          requestKind(
            parseRequestHead(buffer.subarray(0, end).toString("latin1"))
          ) !== "frame"
        ) {
          open()
          return
        }
      }
      if (remaining > 0) {
        const size = Math.min(remaining, buffer.length)
        send(buffer.subarray(0, size))
        buffer = buffer.subarray(size)
        remaining -= size
        continue
      }
      const end = buffer.indexOf("\r\n\r\n")
      if (end < 0) {
        if (buffer.length > MAX_HEAD) startRaw()
        return
      }
      const head = parseRequestHead(buffer.subarray(0, end).toString("latin1"))
      const kind = requestKind(head)
      if (kind === "raw") {
        startRaw()
        return
      }
      if (kind === "frame") {
        frame(head!)
        return
      }
      send(buffer.subarray(0, end + 4))
      buffer = buffer.subarray(end + 4)
      remaining = kind
    }
  }

  function onData(chunk: Buffer) {
    buffer = buffer.length === 0 ? chunk : Buffer.concat([buffer, chunk])
    if (connecting) return
    process()
  }

  /** An iframe document: the page script, then the connection closes. */
  const frame = (head: RequestHead) => {
    mode = "frame"
    client.off("data", onData)
    client.pause()
    buffer = Buffer.alloc(0)
    // The responses before it are complete: the old connection can go.
    detach()
    let answered = false
    const fail = (message: string) => {
      if (answered) {
        client.destroy()
        return
      }
      answered = true
      const body = Buffer.from(message)
      client.end(
        responseHead(502, undefined, {
          "content-type": "text/plain; charset=utf-8",
          "content-length": String(body.length),
        }) + body.toString()
      )
    }
    const request = httpRequest(
      {
        method: head.method,
        path: head.path,
        headers: frameRequestHeaders(head),
        createConnection: ((
          _: unknown,
          done: (error: Error | null, socket?: Socket) => void
        ) => {
          options.connect().then(
            (socket) => {
              if (client.destroyed) {
                socket.on("error", ignore)
                socket.destroy()
                done(new Error("The browser closed the connection"))
                return
              }
              // A socket from `openUpgrade` comes paused.
              socket.resume()
              done(null, socket as Socket)
            },
            (error: unknown) =>
              done(error instanceof Error ? error : new Error(String(error)))
          )
          return undefined
        }) as unknown as () => Socket,
      },
      (reply) => {
        answered = true
        const answer = previewReply(head, reply, options.port, true)
        client.write(
          responseHead(
            answer.status,
            answer.status === reply.statusCode ? reply.statusMessage : "",
            answer.headers
          )
        )
        answer.body.once("error", () => client.destroy())
        answer.body.pipe(client)
      }
    )
    upstream = request
    request.on("error", (error: NodeJS.ErrnoException) =>
      fail(
        error.code === "ECONNREFUSED"
          ? `Nothing listens on port ${options.port}. Start the dev server, then reload.`
          : error.message
      )
    )
    request.end()
  }

  client.on("data", onData)
  client.resume()
}
