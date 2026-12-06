import assert from "node:assert/strict"
import {
  connect as netConnect,
  createServer as createNetServer,
  type AddressInfo,
  type Server as NetServer,
  type Socket,
} from "node:net"
import { test } from "node:test"

import { PREVIEW_BACKGROUND_SCRIPT } from "../src/services/preview-background.ts"
import {
  parseRequestHead,
  pipePreviewFrames,
  requestKind,
} from "../src/services/preview-frames.ts"
import { connectLoopback } from "../src/services/preview-tunnel.ts"

const SMITH_PORTS = new Set([3141, 3142, 3149, 3150])

async function listen(server: NetServer) {
  for (;;) {
    await new Promise<void>((resolve, reject) => {
      server.once("error", reject)
      server.listen(0, "127.0.0.1", () => resolve())
    })
    const { port } = server.address() as AddressInfo
    if (!SMITH_PORTS.has(port)) return port
    await new Promise((resolve) => server.close(resolve))
  }
}

function close(server: NetServer, sockets: Set<Socket>) {
  for (const socket of sockets) socket.destroy()
  return new Promise<void>((resolve) => server.close(() => resolve()))
}

const PAGE =
  "<!doctype html><html><head><title>App</title></head><body>hi</body></html>"
const SCRIPT = "console.log('app')"

/**
 * A dev server that speaks raw HTTP/1.1 with fixed answers, so that the
 * bytes can be compared. It keeps what each connection received.
 */
async function devServer() {
  const received: string[] = []
  const sockets = new Set<Socket>()
  const answer = (head: string) => {
    const path = /^\S+ (\S+)/.exec(head)?.[1] ?? "/"
    const cookie = /\r\ncookie: ([^\r]*)/i.exec(head)?.[1] ?? ""
    const host = /\r\nhost: ([^\r]*)/i.exec(head)?.[1] ?? ""
    if (path.startsWith("/page"))
      return (
        "HTTP/1.1 200 OK\r\n" +
        "Content-Type: text/html; charset=utf-8\r\n" +
        "Content-Security-Policy: script-src 'self'; frame-ancestors 'none'\r\n" +
        "X-Frame-Options: DENY\r\n" +
        "Set-Cookie: sid=abc; Path=/; HttpOnly\r\n" +
        `X-Seen-Host: ${host}\r\n` +
        `X-Seen-Cookie: ${cookie}\r\n` +
        `Content-Length: ${PAGE.length}\r\n\r\n${PAGE}`
      )
    if (path === "/app.js")
      return (
        "HTTP/1.1 200 OK\r\n" +
        "content-type: text/javascript\r\n" +
        "X-Odd-Case:  kept  \r\n" +
        `Content-Length: ${SCRIPT.length}\r\n\r\n${SCRIPT}`
      )
    if (path === "/chunked")
      return (
        "HTTP/1.1 200 OK\r\nContent-Type: text/html\r\n" +
        "Transfer-Encoding: chunked\r\n\r\n" +
        "5\r\n<html\r\n6\r\n>doc</\r\n5\r\nhtml>\r\n0\r\n\r\n"
      )
    // A POST echoes its body.
    const body = /\r\n\r\n([\s\S]*)$/.exec(head)?.[1] ?? ""
    return `HTTP/1.1 200 OK\r\nContent-Length: ${body.length + 3}\r\n\r\nok ${body}`
  }
  const server = createNetServer((socket) => {
    sockets.add(socket)
    socket.on("error", () => {})
    socket.once("close", () => sockets.delete(socket))
    const index = received.push("") - 1
    let pending = ""
    let echo = false
    socket.on("data", (chunk: Buffer) => {
      const text = chunk.toString("latin1")
      received[index] += text
      if (echo) {
        socket.write(`echo:${text}`)
        return
      }
      pending += text
      for (;;) {
        const end = pending.indexOf("\r\n\r\n")
        if (end < 0) return
        const length = Number(
          /\r\ncontent-length: *(\d+)/i.exec(pending.slice(0, end))?.[1] ?? 0
        )
        if (pending.length < end + 4 + length) return
        const request = pending.slice(0, end + 4 + length)
        pending = pending.slice(end + 4 + length)
        if (/\r\nupgrade: websocket/i.test(request)) {
          echo = true
          socket.write(
            "HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\n\r\n"
          )
          if (pending) socket.write(`echo:${pending}`)
          return
        }
        socket.write(answer(request))
      }
    })
  })
  const port = await listen(server)
  return { port, received, close: () => close(server, sockets) }
}

/** The forward on its own port, as the client machine listens. */
async function forward(devPort: number) {
  const sockets = new Set<Socket>()
  let connects = 0
  const server = createNetServer({ pauseOnConnect: true }, (socket) => {
    sockets.add(socket)
    socket.on("error", () => socket.destroy())
    socket.once("close", () => sockets.delete(socket))
    pipePreviewFrames(socket, {
      port: devPort,
      connect: () => {
        connects += 1
        return connectLoopback(devPort)
      },
    })
  })
  const port = await listen(server)
  return {
    port,
    connects: () => connects,
    close: () => close(server, sockets),
  }
}

/** A raw connection: write bytes, read answers. */
function connection(port: number) {
  const socket = netConnect(port, "127.0.0.1")
  socket.on("error", () => {})
  let data = Buffer.alloc(0)
  let closed = false
  const waiters: Array<() => void> = []
  const wake = () => {
    for (const waiter of waiters.splice(0)) waiter()
  }
  socket.on("data", (chunk: Buffer) => {
    data = Buffer.concat([data, chunk])
    wake()
  })
  socket.once("close", () => {
    closed = true
    wake()
  })
  // A hung test fails, and its sockets do not keep the process open.
  socket.setTimeout(10_000, () => socket.destroy())
  socket.unref()
  const ready = new Promise<void>((resolve) => socket.once("connect", resolve))
  return {
    socket,
    async send(text: string) {
      await ready
      socket.write(text)
    },
    /** The bytes until there are `length` of them, or the close. */
    async read(length = Infinity) {
      while (data.length < length && !closed)
        await new Promise<void>((resolve) => waiters.push(resolve))
      const taken = data.subarray(0, Math.min(length, data.length))
      data = data.subarray(taken.length)
      return taken.toString("latin1")
    },
    closed: () => closed,
  }
}

/** The same request straight to the dev server, for the expected bytes. */
async function direct(port: number, request: string) {
  const raw = connection(port)
  await raw.send(request)
  let answer = ""
  // The head, then the body of its Content-Length.
  while (!answer.includes("\r\n\r\n")) answer += await raw.read(1)
  const length = Number(/\r\ncontent-length: *(\d+)/i.exec(answer)?.[1])
  answer += await raw.read(length)
  raw.socket.destroy()
  return answer
}

const IFRAME_REQUEST = (port: number) =>
  "GET /page?x=1 HTTP/1.1\r\n" +
  `Host: localhost:${port}\r\n` +
  "Sec-Fetch-Dest: iframe\r\n" +
  "Sec-Fetch-Mode: navigate\r\n" +
  "Cookie: sid=abc; theme=dark\r\n" +
  "X-Custom-Case: Value\r\n" +
  "Connection: keep-alive\r\n\r\n"

function headers(text: string) {
  const head = text.slice(0, text.indexOf("\r\n\r\n"))
  return {
    status: head.split("\r\n")[0],
    get: (name: string) =>
      new RegExp(`\\r\\n${name}: ([^\\r]*)`, "i").exec(head)?.[1],
    body: text.slice(head.length + 4),
  }
}

void test("parseRequestHead and requestKind", () => {
  const head = parseRequestHead(
    "GET / HTTP/1.1\r\nHost: localhost:3000\r\nSec-Fetch-Dest: IFrame\r\nCookie: a=1\r\nCookie: b=2"
  )
  assert.equal(head?.headers.cookie, "a=1; b=2")
  assert.deepEqual(head?.raw[0], ["Host", "localhost:3000"])
  assert.equal(requestKind(head), "frame")
  assert.equal(
    requestKind(parseRequestHead("GET / HTTP/1.1\r\nSec-Fetch-Dest: document")),
    0
  )
  assert.equal(
    requestKind(
      parseRequestHead(
        "POST /x HTTP/1.1\r\nSec-Fetch-Dest: iframe\r\nContent-Length: 4"
      )
    ),
    4
  )
  assert.equal(
    requestKind(parseRequestHead("GET / HTTP/1.1\r\nUpgrade: websocket")),
    "raw"
  )
  assert.equal(
    requestKind(
      parseRequestHead("POST / HTTP/1.1\r\nTransfer-Encoding: chunked")
    ),
    "raw"
  )
  assert.equal(requestKind(parseRequestHead("PRI * HTTP/2.0")), "raw")
  assert.equal(
    requestKind(parseRequestHead("GET / HTTP/1.1\r\nbad line")),
    "raw"
  )
})

void test("an iframe document gets the page script and the CSP hash; headers stay", async () => {
  const dev = await devServer()
  const proxy = await forward(dev.port)
  try {
    const client = connection(proxy.port)
    await client.send(IFRAME_REQUEST(dev.port))
    // The answer has Connection: close, and the connection closes.
    const answer = headers(await client.read())
    assert.ok(client.closed())
    assert.equal(answer.status, "HTTP/1.1 200 OK")
    assert.equal(answer.get("connection"), "close")
    assert.equal(answer.get("x-frame-options"), undefined)
    const policy = answer.get("content-security-policy") ?? ""
    assert.match(policy, /^script-src 'self' 'sha256-[A-Za-z0-9+/=]+'$/)
    assert.match(answer.get("set-cookie") ?? "", /^sid=abc; Path=\/; HttpOnly$/)
    assert.ok(answer.body.includes(PREVIEW_BACKGROUND_SCRIPT))
    assert.ok(
      answer.body.startsWith(
        "<!doctype html><html><head><script data-smith-preview>"
      )
    )
    assert.ok(
      answer.body.endsWith("<title>App</title></head><body>hi</body></html>")
    )
    // The dev server saw the browser's Host and Cookie, and its other
    // headers, with their case.
    assert.equal(answer.get("x-seen-host"), `localhost:${dev.port}`)
    assert.equal(answer.get("x-seen-cookie"), "sid=abc; theme=dark")
    assert.match(dev.received[0] ?? "", /^GET \/page\?x=1 HTTP\/1\.1\r\n/)
    assert.match(dev.received[0] ?? "", /\r\nX-Custom-Case: Value\r\n/)
    assert.match(dev.received[0] ?? "", /\r\nSec-Fetch-Dest: iframe\r\n/)
    // A chunked page arrives whole, with the script.
    const chunked = connection(proxy.port)
    await chunked.send(
      `GET /chunked HTTP/1.1\r\nHost: localhost:${dev.port}\r\nSec-Fetch-Dest: frame\r\n\r\n`
    )
    const page = headers(await chunked.read())
    assert.equal(page.get("transfer-encoding"), undefined)
    assert.match(
      page.body,
      /^<html><script data-smith-preview>.*<\/script>doc<\/html>$/s
    )
  } finally {
    await proxy.close()
    await dev.close()
  }
})

void test("documents, scripts and POSTs pass byte for byte on one keep-alive connection, with an iframe last", async () => {
  const dev = await devServer()
  const proxy = await forward(dev.port)
  try {
    const document =
      "GET /page HTTP/1.1\r\n" +
      `Host: localhost:${dev.port}\r\n` +
      "Sec-Fetch-Dest: document\r\n" +
      "cookie: sid=abc\r\n\r\n"
    const script =
      "GET /app.js HTTP/1.1\r\n" +
      `host: localhost:${dev.port}\r\n` +
      "Sec-Fetch-Dest: script\r\n\r\n"
    const post =
      "POST /form HTTP/1.1\r\n" +
      `Host: localhost:${dev.port}\r\n` +
      "Sec-Fetch-Dest: iframe\r\n" +
      "Content-Length: 9\r\n\r\nname=ali&"
    const expected = [
      await direct(dev.port, document),
      await direct(dev.port, script),
      await direct(dev.port, post),
    ]
    dev.received.length = 0
    const client = connection(proxy.port)
    // The body comes in a second write.
    await client.send(document)
    assert.equal(await client.read(expected[0]!.length), expected[0])
    await client.send(script)
    assert.equal(await client.read(expected[1]!.length), expected[1])
    await client.send(post.slice(0, -4))
    await client.send(post.slice(-4))
    assert.equal(await client.read(expected[2]!.length), expected[2])
    assert.ok(!expected[0]!.includes("data-smith-preview"))
    // The dev server got the same bytes, on one connection.
    assert.deepEqual(dev.received, [document + script + post])
    // Then an iframe document on the same connection: the script.
    await client.send(IFRAME_REQUEST(dev.port))
    const framed = headers(await client.read())
    assert.ok(framed.body.includes("data-smith-preview"))
    assert.ok(client.closed())
    assert.equal(dev.received.length, 2)
    assert.equal(proxy.connects(), 2)
  } finally {
    await proxy.close()
    await dev.close()
  }
})

void test("a WebSocket upgrade passes through as raw bytes", async () => {
  const dev = await devServer()
  const proxy = await forward(dev.port)
  try {
    const client = connection(proxy.port)
    const upgrade =
      "GET /hmr HTTP/1.1\r\n" +
      `Host: localhost:${dev.port}\r\n` +
      "Connection: Upgrade\r\nUpgrade: websocket\r\n" +
      "Sec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ==\r\n" +
      "Sec-WebSocket-Version: 13\r\nSec-Fetch-Dest: websocket\r\n\r\n"
    await client.send(upgrade)
    const switched = await client.read(
      "HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\n\r\n"
        .length
    )
    assert.match(switched, /^HTTP\/1\.1 101 /)
    // Bytes that look like a request head go on raw too.
    const frame = `GET /x HTTP/1.1\r\nSec-Fetch-Dest: iframe\r\n\r\n`
    await client.send(frame)
    assert.equal(await client.read(`echo:${frame}`.length), `echo:${frame}`)
    assert.equal(dev.received[0], upgrade + frame)
    assert.equal(proxy.connects(), 1)
    client.socket.destroy()
  } finally {
    await proxy.close()
    await dev.close()
  }
})

void test("an iframe document with no dev server gets a 502", async () => {
  const dev = await devServer()
  const port = dev.port
  await dev.close()
  const proxy = await forward(port)
  try {
    const client = connection(proxy.port)
    await client.send(IFRAME_REQUEST(port))
    const answer = headers(await client.read())
    assert.equal(answer.status, "HTTP/1.1 502 Bad Gateway")
    assert.match(answer.body, /Nothing listens on port/)
    // Other requests: the connection closes.
    const other = connection(proxy.port)
    await other.send(`GET / HTTP/1.1\r\nHost: localhost:${port}\r\n\r\n`)
    assert.equal(await other.read(), "")
  } finally {
    await proxy.close()
  }
})
