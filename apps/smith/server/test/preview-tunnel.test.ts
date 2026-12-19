import assert from "node:assert/strict"
import { mkdtemp, readFile } from "node:fs/promises"
import { createServer, type IncomingMessage, type Server } from "node:http"
import {
  connect as netConnect,
  createServer as createNetServer,
  type AddressInfo,
  type Server as NetServer,
} from "node:net"
import { tmpdir } from "node:os"
import { join } from "node:path"
import type { Duplex } from "node:stream"
import { test } from "node:test"

import { WebSocket } from "ws"

import type { MachineManager } from "../src/machines/manager.ts"
import { Security } from "../src/security.ts"
import { PreviewForwardsStatus } from "../src/services/preview-forwards.ts"
import {
  PREVIEW_TUNNEL_FEATURE,
  PreviewServers,
  PreviewTunnels,
  upgradeMachineTunnel,
  type TunnelLimits,
} from "../src/services/preview-tunnel.ts"

async function listen(server: Server | NetServer) {
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve))
  return (server.address() as AddressInfo).port
}

function close(server: Server | NetServer) {
  if ("closeAllConnections" in server) server.closeAllConnections()
  return new Promise<void>((resolve) => server.close(() => resolve()))
}

/** A TCP server that sends back what it gets. */
async function echoServer() {
  const sockets = new Set<import("node:net").Socket>()
  const server = createNetServer((socket) => {
    sockets.add(socket)
    socket.on("error", () => {})
    socket.on("close", () => sockets.delete(socket))
    socket.on("data", (data) => {
      if (data.toString() === "drop") socket.destroy()
      else socket.write(data)
    })
  })
  const port = await listen(server)
  return {
    port,
    close: async () => {
      for (const socket of sockets) socket.destroy()
      await close(server)
    },
  }
}

/** A server with the same upgrade checks as server.ts. */
async function hub(options: {
  servers: PreviewServers
  machines?: Pick<MachineManager, "get" | "list">
  limits?: Partial<TunnelLimits>
}) {
  const security = new Security("127.0.0.1")
  const tunnels = new PreviewTunnels({
    machines:
      options.machines ??
      ({ get: () => undefined, list: () => [] } as unknown as MachineManager),
    servers: options.servers,
    localLabel: () => "hub-mac",
    ...(options.limits ? { limits: options.limits } : {}),
  })
  const server = createServer((_request, response) => response.end())
  // Upgraded sockets leave the server's connection list: close them here,
  // or a socket that a test left open keeps `server.close` (and the test
  // process) waiting.
  const upgraded = new Set<Duplex>()
  server.on(
    "upgrade",
    (request: IncomingMessage, socket: Duplex, head: Buffer) => {
      upgraded.add(socket)
      socket.on("error", () => {})
      socket.once("close", () => upgraded.delete(socket))
      try {
        security.check(request)
      } catch {
        socket.destroy()
        return
      }
      if (upgradeMachineTunnel(request, socket, head, options.servers)) return
      if (tunnels.upgrade(request, socket, head)) return
      socket.destroy()
    }
  )
  const port = await listen(server)
  return {
    port,
    tunnels,
    close: async () => {
      tunnels.close()
      for (const socket of upgraded) socket.destroy()
      await close(server)
    },
  }
}

type Opened =
  | { ok: true; websocket: WebSocket }
  | { ok: false; status?: number; body?: string; error?: string }

/** Open a tunnel; the answer when the hub refuses. */
function openTunnel(
  hubPort: number,
  query: string,
  headers: Record<string, string> = {}
) {
  return new Promise<Opened>((resolve) => {
    const websocket = new WebSocket(
      `ws://127.0.0.1:${hubPort}/api/preview/tunnel?${query}`,
      { headers }
    )
    websocket.once("open", () => resolve({ ok: true, websocket }))
    websocket.once("unexpected-response", (request, response) => {
      let body = ""
      response.setEncoding("utf8")
      response.on("data", (chunk: string) => (body += chunk))
      response.once("end", () => {
        request.destroy()
        resolve({ ok: false, status: response.statusCode ?? 0, body })
      })
    })
    websocket.once("error", (error) =>
      resolve({ ok: false, error: error.message })
    )
  })
}

function nextMessage(websocket: WebSocket) {
  return new Promise<string>((resolve) =>
    websocket.once("message", (data) => resolve(String(data)))
  )
}

function closed(websocket: WebSocket) {
  return new Promise<void>((resolve) => {
    if (websocket.readyState === WebSocket.CLOSED) resolve()
    else websocket.once("close", () => resolve())
  })
}

void test("a tunnel pipes bytes both ways to a known dev server", async () => {
  const echo = await echoServer()
  const servers = new PreviewServers()
  servers.record({ port: echo.port, path: "/", cwd: "/work/app" })
  const smith = await hub({ servers })
  try {
    const opened = await openTunnel(
      smith.port,
      `machine=local&port=${echo.port}`
    )
    assert.ok(opened.ok, JSON.stringify(opened))
    const { websocket } = opened
    const reply = nextMessage(websocket)
    websocket.send(Buffer.from("hello"))
    assert.equal(await reply, "hello")
    // A large message comes back whole, with backpressure on the way.
    const big = Buffer.alloc(4 * 1024 * 1024, "x")
    let received = 0
    const all = new Promise<void>((resolve) =>
      websocket.on("message", (data: Buffer) => {
        received += data.length
        if (received >= big.length) resolve()
      })
    )
    websocket.send(big)
    await all
    assert.equal(received, big.length)
    assert.equal(smith.tunnels.openCount, 1)
    websocket.close()
    await closed(websocket)
  } finally {
    await smith.close()
    await echo.close()
  }
})

void test("a tunnel refuses unknown ports, low ports, and other origins", async () => {
  const echo = await echoServer()
  const servers = new PreviewServers()
  const smith = await hub({ servers })
  try {
    const unknown = await openTunnel(smith.port, `port=${echo.port}`)
    assert.equal(unknown.ok, false)
    assert.equal(!unknown.ok && unknown.status, 403)
    assert.match((!unknown.ok && unknown.body) || "", /not a dev server/)
    const low = await openTunnel(smith.port, `port=80&explicit=1`)
    assert.equal(!low.ok && low.status, 403)
    const bad = await openTunnel(smith.port, `port=0`)
    assert.equal(!bad.ok && bad.status, 400)
    // A page of another site (the API's origin check).
    const origin = await openTunnel(
      smith.port,
      `port=${echo.port}&explicit=1`,
      { origin: "https://evil.example" }
    )
    assert.equal(origin.ok, false)
    assert.ok(!origin.ok && origin.status === undefined)
    // A DNS name that is not the hub's.
    const host = await openTunnel(smith.port, `port=${echo.port}&explicit=1`, {
      host: `evil.example:${smith.port}`,
    })
    assert.equal(host.ok, false)
    assert.ok(!host.ok && host.status === undefined)
    // A listed port opens.
    const listed = await openTunnel(smith.port, `port=${echo.port}&explicit=1`)
    assert.ok(listed.ok)
    if (listed.ok) listed.websocket.close()
  } finally {
    await smith.close()
    await echo.close()
  }
})

void test("a tunnel closes when the dev server is gone or drops it", async () => {
  const echo = await echoServer()
  const servers = new PreviewServers()
  servers.record({ port: echo.port, path: "/", cwd: "/work/app" })
  const smith = await hub({ servers })
  try {
    const opened = await openTunnel(smith.port, `port=${echo.port}`)
    assert.ok(opened.ok)
    opened.websocket.send("drop")
    await closed(opened.websocket)
    // Nothing listens: the hub answers 502 before the upgrade.
    await echo.close()
    const refused = await openTunnel(smith.port, `port=${echo.port}`)
    assert.equal(!refused.ok && refused.status, 502)
    assert.match((!refused.ok && refused.body) || "", /Nothing listens/)
    assert.equal(smith.tunnels.openCount, 0)
  } finally {
    await smith.close()
  }
})

void test("the hub limits open tunnels", async () => {
  const echo = await echoServer()
  const servers = new PreviewServers()
  servers.record({ port: echo.port, path: "/", cwd: "/work/app" })
  const smith = await hub({ servers, limits: { maxOpen: 1 } })
  try {
    const first = await openTunnel(smith.port, `port=${echo.port}`)
    assert.ok(first.ok)
    const second = await openTunnel(smith.port, `port=${echo.port}`)
    assert.equal(!second.ok && second.status, 503)
    first.websocket.close()
    await closed(first.websocket)
    await new Promise((resolve) => setTimeout(resolve, 50))
    const third = await openTunnel(smith.port, `port=${echo.port}`)
    assert.ok(third.ok)
    if (third.ok) third.websocket.close()
  } finally {
    await smith.close()
    await echo.close()
  }
})

void test("a tunnel to a remote machine goes through its Smith server", async () => {
  const echo = await echoServer()
  // The remote machine knows the dev server; the hub does not.
  const remoteServers = new PreviewServers()
  remoteServers.record({ port: echo.port, path: "/", cwd: "/srv/api" })
  const remote = await hub({ servers: remoteServers })
  let features = [PREVIEW_TUNNEL_FEATURE]
  const connection = {
    profile: { label: "oasis" },
    info: () => ({ id: "m_oasis", features }),
    socket: () => netConnect(remote.port, "127.0.0.1"),
  }
  const machines = {
    get: (id: string) => (id === "m_oasis" ? connection : undefined),
    list: () => [],
  } as unknown as MachineManager
  const smith = await hub({ servers: new PreviewServers(), machines })
  try {
    const opened = await openTunnel(
      smith.port,
      `machine=m_oasis&port=${echo.port}`
    )
    assert.ok(opened.ok, JSON.stringify(opened))
    const reply = nextMessage(opened.websocket)
    opened.websocket.send("over ssh")
    assert.equal(await reply, "over ssh")
    opened.websocket.close()
    // The remote machine refuses a port that it does not know.
    const unknown = await openTunnel(smith.port, `machine=m_oasis&port=1234`)
    assert.equal(!unknown.ok && unknown.status, 403)
    // An old Smith on the machine has no tunnel.
    features = []
    const old = await openTunnel(
      smith.port,
      `machine=m_oasis&port=${echo.port}`
    )
    assert.equal(!old.ok && old.status, 502)
    assert.match((!old.ok && old.body) || "", /Update Smith on oasis/)
    const missing = await openTunnel(smith.port, `machine=m_nope&port=3000`)
    assert.equal(!missing.ok && missing.status, 404)
  } finally {
    await smith.close()
    await remote.close()
    await echo.close()
  }
})

void test("the machine side of a tunnel needs the hub header", async () => {
  const echo = await echoServer()
  const servers = new PreviewServers()
  servers.record({ port: echo.port, path: "/", cwd: "/work/app" })
  const smith = await hub({ servers })
  try {
    const answer = await new Promise<string>((resolve) => {
      const socket = netConnect(smith.port, "127.0.0.1", () =>
        socket.write(
          `GET /api/preview-tunnel/${echo.port} HTTP/1.1\r\nHost: 127.0.0.1\r\nConnection: Upgrade\r\nUpgrade: smith-tcp\r\n\r\n`
        )
      )
      let text = ""
      socket.on("data", (data) => (text += data.toString()))
      socket.on("close", () => resolve(text))
    })
    assert.match(answer, /^HTTP\/1\.1 403/)
  } finally {
    await smith.close()
    await echo.close()
  }
})

void test("PreviewServers keeps announced servers, in a file", async () => {
  const echo = await echoServer()
  const dir = await mkdtemp(join(tmpdir(), "smith-preview-servers-"))
  const file = join(dir, "preview-servers.json")
  const servers = new PreviewServers(file)
  servers.record(
    {
      port: echo.port,
      path: "/app",
      cwd: "/work/app",
      agentId: "a1",
      source: { kind: "job", name: "vite" },
    },
    1000
  )
  // The agent's browser does not replace a job's name.
  servers.record(
    {
      port: echo.port,
      path: "/",
      cwd: "/work/app",
      source: { kind: "browser" },
    },
    2000
  )
  servers.record({ port: "x", path: "/", cwd: "" })
  servers.record({ port: 1, path: "/", cwd: "/work/old" }, 0)
  const list = await servers.list(3000)
  assert.deepEqual(
    list.map((server) => [server.port, server.label, server.listening]),
    [
      [echo.port, "vite", true],
      [1, undefined, false],
    ]
  )
  // A port that did not listen for a day drops off.
  const later = await servers.list(25 * 60 * 60 * 1000)
  assert.deepEqual(
    later.map((server) => server.port),
    [echo.port]
  )
  await new Promise((resolve) => setTimeout(resolve, 700))
  const saved = JSON.parse(await readFile(file, "utf8")) as { port: number }[]
  assert.deepEqual(
    saved.map((server) => server.port),
    [echo.port]
  )
  assert.ok(new PreviewServers(file).has(echo.port))
  await echo.close()
})

void test("the open tunnels of smith forward are in the forwards list", async () => {
  const echo = await echoServer()
  const servers = new PreviewServers()
  servers.record({ port: echo.port, path: "/", cwd: "/work/tiny-next" })
  const smith = await hub({ servers })
  const status = new PreviewForwardsStatus({
    reverse: { list: () => [], onChange: () => () => {} },
    tunnels: smith.tunnels,
    servers,
    label: (id) => (id === "local" ? "hub-mac" : id),
    throttleMs: 0,
  })
  let events = 0
  const stop = status.subscribe(() => (events += 1))
  try {
    assert.deepEqual(smith.tunnels.helperTunnels(), [])
    const before = Date.now()
    const first = await openTunnel(
      smith.port,
      `machine=local&port=${echo.port}`
    )
    const second = await openTunnel(
      smith.port,
      `machine=local&port=${echo.port}`
    )
    assert.ok(first.ok && second.ok)
    const list = await status.list()
    assert.equal(list.reverse.length, 0)
    assert.equal(list.helper.length, 1)
    const [tunnel] = list.helper
    assert.equal(tunnel?.machineId, "local")
    assert.equal(tunnel?.machineLabel, "hub-mac")
    assert.equal(tunnel?.port, echo.port)
    assert.equal(tunnel?.open, 2)
    assert.equal(tunnel?.project, "tiny-next")
    assert.equal(tunnel?.remote, "127.0.0.1")
    assert.ok((tunnel?.since ?? 0) >= before)
    assert.equal(events, 2)
    first.websocket.close()
    await closed(first.websocket)
    await until(() => smith.tunnels.helperTunnels()[0]?.open === 1)
    second.websocket.close()
    await closed(second.websocket)
    await until(() => smith.tunnels.helperTunnels().length === 0)
    assert.equal(smith.tunnels.openCount, 0)
    assert.equal(events, 4)
  } finally {
    stop()
    status.close()
    await smith.close()
    await echo.close()
  }
})

async function until(check: () => boolean, ms = 3000) {
  const end = Date.now() + ms
  while (!check()) {
    if (Date.now() > end) throw new Error("timed out")
    await new Promise((resolve) => setTimeout(resolve, 20))
  }
}
