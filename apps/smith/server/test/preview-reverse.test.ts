import assert from "node:assert/strict"
import {
  createServer,
  request as httpRequest,
  type IncomingMessage,
  type Server,
} from "node:http"
import {
  connect as netConnect,
  createServer as createNetServer,
  type AddressInfo,
  type Server as NetServer,
  type Socket,
} from "node:net"
import type { Duplex } from "node:stream"
import { test } from "node:test"

import type { MachineManager } from "../src/machines/manager.ts"
import { Security } from "../src/security.ts"
import { PreviewForwardsStatus } from "../src/services/preview-forwards.ts"
import {
  LocalhostForwardSetting,
  PREVIEW_REVERSE_FEATURE,
  ReverseForwards,
  ReverseListeners,
} from "../src/services/preview-reverse.ts"
import {
  connectLoopback,
  PREVIEW_TUNNEL_FEATURE,
  PreviewServers,
  PreviewTunnels,
  upgradeMachineTunnel,
} from "../src/services/preview-tunnel.ts"

const SMITH_PORTS = new Set([3141, 3142, 3149, 3150])

async function listen(server: Server | NetServer, port = 0) {
  await new Promise<void>((resolve, reject) => {
    server.once("error", reject)
    server.listen(port, "127.0.0.1", () => resolve())
  })
  return (server.address() as AddressInfo).port
}

function close(server: Server | NetServer) {
  if ("closeAllConnections" in server) server.closeAllConnections()
  return new Promise<void>((resolve) => server.close(() => resolve()))
}

/** A free port that is not one of Smith's. */
async function freePort() {
  for (;;) {
    const server = createNetServer()
    const port = await listen(server)
    await close(server)
    if (!SMITH_PORTS.has(port)) return port
  }
}

/** The dev server on the target machine: a body, and a cookie. */
async function devServer() {
  const server = createServer((request, response) => {
    if (request.url === "/page") {
      response.setHeader("content-type", "text/html")
      response.setHeader("x-seen-host", request.headers.host ?? "")
      response.end("<html><head></head><body>page</body></html>")
      return
    }
    const cookie = request.headers.cookie ?? ""
    if (!cookie.includes("sid="))
      response.setHeader("set-cookie", "sid=abc123; Path=/; HttpOnly")
    response.setHeader("content-type", "text/plain")
    response.end(`hello ${request.url} cookie=${cookie}`)
  })
  const port = await listen(server)
  return { port, close: () => close(server) }
}

/** A GET to localhost:<port> on the "client machine" (this computer). */
function get(
  port: number,
  path = "/",
  cookie?: string,
  extra: Record<string, string> = {}
) {
  return new Promise<{ status: number; body: string; setCookie?: string }>(
    (resolve, reject) => {
      const request = httpRequest(
        {
          host: "127.0.0.1",
          port,
          path,
          agent: false,
          headers: {
            host: `localhost:${port}`,
            ...(cookie ? { cookie } : {}),
            ...extra,
          },
        },
        (response) => {
          let body = ""
          response.setEncoding("utf8")
          response.on("data", (chunk: string) => (body += chunk))
          response.once("end", () =>
            resolve({
              status: response.statusCode ?? 0,
              body,
              ...(response.headers["set-cookie"]
                ? { setCookie: response.headers["set-cookie"][0] }
                : {}),
            })
          )
        }
      )
      request.once("error", reject)
      request.end()
    }
  )
}

/** Whether something listens on 127.0.0.1:<port>. */
function listening(port: number) {
  return new Promise<boolean>((resolve) => {
    const socket = netConnect(port, "127.0.0.1")
    socket.once("connect", () => {
      socket.destroy()
      resolve(true)
    })
    socket.once("error", () => resolve(false))
  })
}

/** Wait until a check is true (a short poll: the close goes over sockets). */
async function until(check: () => boolean | Promise<boolean>, ms = 3000) {
  const end = Date.now() + ms
  while (!(await check())) {
    if (Date.now() > end) throw new Error("timed out")
    await new Promise((resolve) => setTimeout(resolve, 20))
  }
}

/**
 * A Smith server with the upgrades of server.ts: the machine tunnel
 * (`connect` maps ports, so that one computer can play all machines) and
 * the reverse listeners.
 */
async function smithServer(options: {
  servers: PreviewServers
  connect?: (port: number) => Promise<Socket>
}) {
  const security = new Security("127.0.0.1")
  const listeners = new ReverseListeners()
  const server = createServer((_request, response) => response.end())
  server.on(
    "upgrade",
    (request: IncomingMessage, socket: Duplex, head: Buffer) => {
      try {
        security.check(request)
      } catch {
        socket.destroy()
        return
      }
      if (
        upgradeMachineTunnel(
          request,
          socket,
          head,
          options.servers,
          options.connect
        )
      )
        return
      if (listeners.upgrade(request, socket, head)) return
      socket.destroy()
    }
  )
  const port = await listen(server)
  return {
    port,
    listeners,
    close: async () => {
      listeners.close()
      await close(server)
    },
  }
}

/** A machine connection of the hub, through the same fake SSH socket. */
function connection(
  label: string,
  port: number,
  features: string[],
  servers?: PreviewServers
) {
  return {
    profile: { label },
    online: true,
    state: "online",
    info: () => ({ id: `m_${label}`, features }),
    socket: () => netConnect(port, "127.0.0.1"),
    request: async (_method: string, path: string) =>
      path === "/api/preview/servers"
        ? { ok: true, servers: (await servers?.list()) ?? [] }
        : undefined,
  }
}

/**
 * A hub with two machines: `macbook-air` (the browser's computer) and
 * `oasis` (the dev server). The dev server listens on `devPort`; the
 * target machine maps the forwarded port to it.
 */
async function setup(
  options: {
    idleMs?: number
    clientFeatures?: string[]
    now?: () => number
  } = {}
) {
  const dev = await devServer()
  const port = await freePort()
  const targetServers = new PreviewServers()
  targetServers.record({ port, path: "/", cwd: "/srv/app" })
  const target = await smithServer({
    servers: targetServers,
    connect: (wanted) => connectLoopback(wanted === port ? dev.port : wanted),
  })
  const client = await smithServer({ servers: new PreviewServers() })
  const machinesById = new Map<string, ReturnType<typeof connection>>([
    [
      "m_macbook-air",
      connection(
        "macbook-air",
        client.port,
        options.clientFeatures ?? [
          PREVIEW_TUNNEL_FEATURE,
          PREVIEW_REVERSE_FEATURE,
        ]
      ),
    ],
    [
      "m_oasis",
      connection("oasis", target.port, [PREVIEW_TUNNEL_FEATURE], targetServers),
    ],
  ])
  const machines = {
    get: (id: string) => machinesById.get(id),
    list: () => [],
  } as unknown as MachineManager
  const tunnels = new PreviewTunnels({
    machines,
    servers: new PreviewServers(),
    localLabel: () => "hub-mac",
  })
  const setting = new LocalhostForwardSetting()
  const forwards = new ReverseForwards({
    machines,
    tunnels,
    setting,
    local: new ReverseListeners(),
    localLabel: () => "hub-mac",
    ...(options.idleMs ? { idleMs: options.idleMs } : {}),
    ...(options.now ? { now: options.now } : {}),
  })
  return {
    dev,
    port,
    client,
    target,
    setting,
    forwards,
    tunnels,
    close: async () => {
      forwards.close()
      tunnels.close()
      await client.close()
      await target.close()
      await dev.close()
    },
  }
}

void test("the client machine listens on localhost and pipes to the target's dev server", async () => {
  const hub = await setup()
  try {
    const answer = await hub.forwards.ensure({
      clientId: "m_macbook-air",
      targetId: "m_oasis",
      port: hub.port,
    })
    assert.deepEqual(answer, { url: `http://localhost:${hub.port}` })
    assert.deepEqual(hub.client.listeners.ports, [hub.port])
    // The body, and a cookie that goes back on the next request.
    const first = await get(hub.port, "/login")
    assert.equal(first.status, 200)
    assert.equal(first.body, "hello /login cookie=")
    assert.match(first.setCookie ?? "", /^sid=abc123/)
    const cookie = first.setCookie!.split(";")[0]!
    const second = await get(hub.port, "/me", cookie)
    assert.equal(second.body, "hello /me cookie=sid=abc123")
    assert.equal(second.setCookie, undefined)
    // A second ensure keeps the same listener.
    await hub.forwards.ensure({
      clientId: "m_macbook-air",
      targetId: "m_oasis",
      port: hub.port,
    })
    assert.equal(hub.forwards.list().length, 1)
    // Many connections at one time.
    const many = await Promise.all(
      Array.from({ length: 20 }, (_, index) => get(hub.port, `/${index}`))
    )
    assert.ok(
      many.every((item, index) => item.body.startsWith(`hello /${index} `))
    )
    // An iframe document gets the Preview's page script; a tab does not.
    const framed = await get(hub.port, "/page", undefined, {
      "sec-fetch-dest": "iframe",
    })
    assert.match(framed.body, /^<html><head><script data-smith-preview>/)
    const tab = await get(hub.port, "/page", undefined, {
      "sec-fetch-dest": "document",
    })
    assert.equal(tab.body, "<html><head></head><body>page</body></html>")
  } finally {
    await hub.close()
  }
})

void test("the hub's own machine can be the client", async () => {
  const hub = await setup()
  try {
    await hub.forwards.ensure({
      clientId: "local",
      targetId: "m_oasis",
      port: hub.port,
    })
    const answer = await get(hub.port, "/")
    assert.equal(answer.body, "hello / cookie=")
    await assert.rejects(
      hub.forwards.ensure({ clientId: "local", targetId: "local", port: 5173 }),
      /localhost/
    )
  } finally {
    await hub.close()
  }
})

void test("a busy port on the client machine is an error, with no other port", async () => {
  const hub = await setup()
  // The busy check connects and closes at once: on Linux the server side
  // then gets ECONNRESET, which must not throw.
  const other = createNetServer((socket) => {
    socket.on("error", () => {})
    socket.end("other")
  })
  await listen(other, hub.port)
  try {
    await assert.rejects(
      hub.forwards.ensure({
        clientId: "m_macbook-air",
        targetId: "m_oasis",
        port: hub.port,
      }),
      (error: Error & { status?: number }) =>
        error.status === 409 &&
        error.message === `Port ${hub.port} is busy on macbook-air.`
    )
    assert.deepEqual(hub.client.listeners.ports, [])
    assert.equal(hub.forwards.list().length, 0)
  } finally {
    await close(other)
    await hub.close()
  }
})

void test("a listener closes after the idle time", async () => {
  let clock = 1_000_000
  const hub = await setup({ idleMs: 60_000, now: () => clock })
  try {
    await hub.forwards.ensure({
      clientId: "m_macbook-air",
      targetId: "m_oasis",
      port: hub.port,
    })
    await get(hub.port, "/")
    // The connection closes over the tunnel a moment after the answer.
    await until(() => hub.forwards.list()[0]?.open === 0)
    clock += 30_000
    hub.forwards.sweep()
    assert.equal(hub.forwards.list().length, 1)
    clock += 30_000
    hub.forwards.sweep()
    assert.equal(hub.forwards.list().length, 0)
    // The client machine closes its listener when the control closes.
    await until(() => hub.client.listeners.ports.length === 0)
    await until(async () => !(await listening(hub.port)))
  } finally {
    await hub.close()
  }
})

void test("the setting off: no listener, and the open ones close", async () => {
  const hub = await setup()
  try {
    await hub.forwards.ensure({
      clientId: "m_macbook-air",
      targetId: "m_oasis",
      port: hub.port,
    })
    hub.setting.set("m_macbook-air", false)
    assert.equal(hub.forwards.list().length, 0)
    await until(() => hub.client.listeners.ports.length === 0)
    await assert.rejects(
      hub.forwards.ensure({
        clientId: "m_macbook-air",
        targetId: "m_oasis",
        port: hub.port,
      }),
      /off for macbook-air/
    )
    assert.deepEqual(hub.client.listeners.ports, [])
    hub.setting.set("m_macbook-air", true)
    await hub.forwards.ensure({
      clientId: "m_macbook-air",
      targetId: "m_oasis",
      port: hub.port,
    })
    assert.equal((await get(hub.port)).status, 200)
  } finally {
    await hub.close()
  }
})

void test("an old Smith on the client, and a dev server that is gone", async () => {
  const old = await setup({ clientFeatures: [PREVIEW_TUNNEL_FEATURE] })
  try {
    await assert.rejects(
      old.forwards.ensure({
        clientId: "m_macbook-air",
        targetId: "m_oasis",
        port: old.port,
      }),
      /Update Smith on macbook-air/
    )
  } finally {
    await old.close()
  }
  const hub = await setup()
  try {
    await hub.forwards.ensure({
      clientId: "m_macbook-air",
      targetId: "m_oasis",
      port: hub.port,
    })
    await hub.dev.close()
    // The next connection finds no dev server: the listener goes.
    await get(hub.port).catch(() => undefined)
    await until(() => hub.forwards.list().length === 0)
    await until(() => hub.client.listeners.ports.length === 0)
    // A new forward fails before it listens.
    await assert.rejects(
      hub.forwards.ensure({
        clientId: "m_macbook-air",
        targetId: "m_oasis",
        port: hub.port,
      }),
      /Nothing listens/
    )
  } finally {
    await hub.close()
  }
})

void test("the client's listen route needs the hub header", async () => {
  const client = await smithServer({ servers: new PreviewServers() })
  try {
    const answer = await new Promise<string>((resolve) => {
      const socket = netConnect(client.port, "127.0.0.1", () =>
        socket.write(
          `GET /api/preview-reverse/listen?port=40000 HTTP/1.1\r\nHost: 127.0.0.1\r\nConnection: Upgrade\r\nUpgrade: smith-reverse\r\n\r\n`
        )
      )
      let text = ""
      socket.on("data", (data) => (text += data.toString()))
      socket.on("close", () => resolve(text))
    })
    assert.match(answer, /^HTTP\/1\.1 403/)
    assert.deepEqual(client.listeners.ports, [])
  } finally {
    await client.close()
  }
})

/** A connection to localhost:<port> that stays open, with an error listener. */
function openConnection(port: number) {
  return new Promise<Socket>((resolve, reject) => {
    const socket = netConnect(port, "127.0.0.1", () => resolve(socket))
    socket.on("error", () => {})
    socket.once("error", reject)
  })
}

void test("the list shows each forward with labels and open connections", async () => {
  let clock = 5_000_000
  const hub = await setup({ now: () => clock })
  try {
    assert.deepEqual(hub.forwards.list(), [])
    await hub.forwards.ensure({
      clientId: "m_macbook-air",
      targetId: "m_oasis",
      port: hub.port,
    })
    const [first] = hub.forwards.list()
    assert.deepEqual(first, {
      clientId: "m_macbook-air",
      clientLabel: "macbook-air",
      targetId: "m_oasis",
      targetLabel: "oasis",
      port: hub.port,
      open: 0,
      connections: 0,
      openedAt: 5_000_000,
      lastUsedAt: 5_000_000,
    })
    // Two connections that stay open, then close.
    clock += 1000
    const sockets = await Promise.all([
      openConnection(hub.port),
      openConnection(hub.port),
    ])
    await until(() => hub.forwards.list()[0]?.connections === 2)
    for (const socket of sockets) socket.destroy()
    await until(() => hub.forwards.list()[0]?.connections === 0)
    assert.equal(hub.forwards.list()[0]?.lastUsedAt, 5_001_000)
    assert.equal(hub.forwards.list()[0]?.openedAt, 5_000_000)
  } finally {
    await hub.close()
  }
})

void test("stop closes the listener on the client machine", async () => {
  const hub = await setup()
  try {
    assert.equal(hub.forwards.stop("m_macbook-air", hub.port), false)
    await hub.forwards.ensure({
      clientId: "m_macbook-air",
      targetId: "m_oasis",
      port: hub.port,
    })
    assert.equal(await listening(hub.port), true)
    assert.equal(hub.forwards.stop("m_oasis", hub.port), false)
    assert.equal(hub.forwards.stop("m_macbook-air", hub.port), true)
    assert.deepEqual(hub.forwards.list(), [])
    await until(() => hub.client.listeners.ports.length === 0)
    await until(async () => !(await listening(hub.port)))
    // A new ensure listens again.
    await hub.forwards.ensure({
      clientId: "m_macbook-air",
      targetId: "m_oasis",
      port: hub.port,
    })
    assert.equal((await get(hub.port)).status, 200)
  } finally {
    await hub.close()
  }
})

void test("the forwards status lists projects and tells of changes, throttled", async () => {
  const hub = await setup()
  const status = new PreviewForwardsStatus({
    reverse: hub.forwards,
    tunnels: hub.tunnels,
    servers: new PreviewServers(),
    label: (id) => id,
    throttleMs: 300,
  })
  let events = 0
  const stop = status.subscribe(() => (events += 1))
  try {
    assert.deepEqual(await status.list(), { reverse: [], helper: [] })
    await hub.forwards.ensure({
      clientId: "m_macbook-air",
      targetId: "m_oasis",
      port: hub.port,
    })
    // The first change comes at once.
    assert.equal(events, 1)
    const list = await status.list()
    assert.equal(list.reverse.length, 1)
    assert.equal(list.reverse[0]?.project, "app")
    assert.equal(list.reverse[0]?.connections, 0)
    assert.equal("open" in list.reverse[0]!, false)
    // Ten changes of the count (an open and a close for each request):
    // fewer events, and the last change comes after the throttle time.
    await Promise.all(
      Array.from({ length: 5 }, (_, index) => get(hub.port, `/${index}`))
    )
    await until(() => hub.forwards.list()[0]?.connections === 0)
    await new Promise((resolve) => setTimeout(resolve, 400))
    assert.ok(events >= 2 && events <= 4, `events: ${events}`)
    const before = events
    hub.forwards.stop("m_macbook-air", hub.port)
    await until(() => events === before + 1, 1000)
    assert.deepEqual((await status.list()).reverse, [])
  } finally {
    stop()
    status.close()
    await hub.close()
  }
})
