import assert from "node:assert/strict"
import { spawnSync } from "node:child_process"
import { createServer, type IncomingMessage, type Server } from "node:http"
import {
  connect as netConnect,
  createServer as createNetServer,
  type AddressInfo,
  type Server as NetServer,
} from "node:net"
import type { Duplex } from "node:stream"
import { test } from "node:test"

import {
  chooseForwards,
  formatStatus,
  Forwarder,
  hubOrigin,
  parseForwardArgs,
  type HubServer,
} from "../src/forward/cli.ts"
import type { MachineManager } from "../src/machines/manager.ts"
import { Security } from "../src/security.ts"
import {
  PreviewServers,
  PreviewTunnels,
} from "../src/services/preview-tunnel.ts"

async function listen(server: Server | NetServer, port = 0) {
  await new Promise<void>((resolve) =>
    server.listen(port, "127.0.0.1", resolve)
  )
  return (server.address() as AddressInfo).port
}

function close(server: Server | NetServer) {
  if ("closeAllConnections" in server) server.closeAllConnections()
  return new Promise<void>((resolve) => server.close(() => resolve()))
}

/** A port that is free now. */
async function freePort() {
  const server = createNetServer()
  const port = await listen(server)
  await close(server)
  return port
}

function server(
  fields: Partial<HubServer> & { port: number; machineId: string }
): HubServer {
  return {
    machineLabel: fields.machineId,
    path: "/",
    project: "app",
    seenAt: 0,
    listening: true,
    ...fields,
  }
}

const MACHINES = [
  { id: "local", label: "macbook", state: "online" },
  { id: "m_oasis", label: "oasis", state: "online" },
]

void test("parseForwardArgs reads the options", () => {
  assert.deepEqual(
    parseForwardArgs(
      ["--hub", "macbook-pro.tail9da215.ts.net/x", "--ports=3000,5173"],
      {}
    ),
    {
      hub: "https://macbook-pro.tail9da215.ts.net",
      ports: [3000, 5173],
      all: false,
      anyPort: false,
      statusPort: 3149,
    }
  )
  assert.equal(parseForwardArgs(["--help"], {}), "help")
  assert.match(String(parseForwardArgs([], {})), /--hub is required/)
  assert.match(
    String(parseForwardArgs(["--hub", "h", "--ports", "x"], {})),
    /--ports needs ports/
  )
  assert.match(
    String(parseForwardArgs(["--hub", "h", "--status-port", "3141"], {})),
    /Smith uses this port/
  )
  const fromEnv = parseForwardArgs(
    ["--machine", "oasis", "--all", "--any-port", "--no-status"],
    { SMITH_HUB: "http://hub:3141" }
  )
  assert.deepEqual(fromEnv, {
    hub: "http://hub:3141",
    all: true,
    machine: "oasis",
    anyPort: true,
  })
  assert.equal(hubOrigin("ftp://x"), undefined)
})

void test("chooseForwards picks one machine for each port and warns", () => {
  const list = {
    machines: MACHINES,
    servers: [
      server({ port: 3000, machineId: "local", seenAt: 1 }),
      server({ port: 3000, machineId: "m_oasis", seenAt: 2 }),
      server({ port: 5173, machineId: "local", listening: false }),
      server({ port: 8080, machineId: "m_oasis", seenAt: 5 }),
    ],
  }
  const chosen = chooseForwards(list, { all: false })
  assert.deepEqual(
    chosen.targets.map((target) => [target.port, target.machineId]),
    [
      [3000, "m_oasis"],
      [8080, "m_oasis"],
    ]
  )
  assert.match(chosen.warnings[0]!, /Port 3000 runs on m_oasis and local/)
  // --all keeps the dev servers that do not listen.
  assert.deepEqual(
    chooseForwards(list, { all: true }).targets.map((target) => target.port),
    [3000, 5173, 8080]
  )
  // --machine picks one; --ports adds a port the hub does not know.
  const picked = chooseForwards(list, {
    all: false,
    machine: "macbook",
    ports: [3000, 4000],
  })
  assert.deepEqual(
    picked.targets.map((target) => [
      target.port,
      target.machineId,
      target.explicit,
    ]),
    [
      [3000, "local", false],
      [4000, "local", true],
    ]
  )
  assert.deepEqual(picked.warnings, [])
  assert.match(
    chooseForwards(list, { all: false, machine: "nope" }).warnings[0]!,
    /No machine is called nope/
  )
})

/** A dev server that sets a cookie and reads it back. */
async function devServer() {
  const server = createServer((request, response) => {
    if (request.url === "/page") {
      response.writeHead(200, { "content-type": "text/html" })
      response.end("<html><head></head><body>page</body></html>")
      return
    }
    if (request.url === "/big") {
      // The whole body must arrive before the close goes through.
      response.writeHead(200, { connection: "close" })
      response.end(Buffer.alloc(3 * 1024 * 1024, "y"))
      return
    }
    if (request.url === "/login") {
      response.writeHead(200, {
        "set-cookie": "session=abc123; Path=/; HttpOnly",
        "content-type": "text/plain",
      })
      response.end("logged in")
      return
    }
    response.writeHead(200, { "content-type": "application/json" })
    response.end(
      JSON.stringify({
        url: request.url,
        host: request.headers.host,
        cookie: request.headers.cookie ?? null,
      })
    )
  })
  return { server, port: await listen(server) }
}

/**
 * A fake hub: `/api/preview/forward` and the real tunnel endpoint. The
 * hub's "machine port" `remotePort` goes to the dev server's real port,
 * because the helper needs that port free on this computer.
 */
async function fakeHub(remotePort: number, devPort: number) {
  const servers = new PreviewServers()
  servers.record({ port: remotePort, path: "/", cwd: "/work/shop" })
  const tunnels = new PreviewTunnels({
    machines: {
      get: () => undefined,
      list: () => [],
    } as unknown as MachineManager,
    servers,
    localLabel: () => "hub-mac",
    connectLocal: (port) =>
      new Promise((resolve, reject) => {
        assert.equal(port, remotePort)
        const socket = netConnect(devPort, "127.0.0.1", () => resolve(socket))
        socket.once("error", reject)
      }),
  })
  const security = new Security("127.0.0.1")
  let listed = true
  const hub = createServer((request, response) => {
    if (request.url === "/api/preview/forward") {
      response.writeHead(200, { "content-type": "application/json" })
      response.end(
        JSON.stringify({
          ok: true,
          machines: [{ id: "local", label: "macbook", state: "online" }],
          servers: listed
            ? [
                server({
                  port: remotePort,
                  machineId: "local",
                  machineLabel: "macbook",
                  project: "shop",
                  label: "vite",
                }),
              ]
            : [],
        })
      )
      return
    }
    response.writeHead(404).end()
  })
  // Upgraded sockets leave the server's connection list: close them in
  // close(), or one left open keeps the test process waiting.
  const upgraded = new Set<Duplex>()
  hub.on("upgrade", (request: IncomingMessage, socket: Duplex, head) => {
    upgraded.add(socket)
    socket.on("error", () => {})
    socket.once("close", () => upgraded.delete(socket))
    try {
      security.check(request)
    } catch {
      socket.destroy()
      return
    }
    if (!tunnels.upgrade(request, socket, head as Buffer)) socket.destroy()
  })
  const port = await listen(hub)
  return {
    url: `http://127.0.0.1:${port}`,
    port,
    hub,
    tunnels,
    unlist: () => (listed = false),
    close: async () => {
      tunnels.close()
      for (const socket of upgraded) socket.destroy()
      await close(hub)
    },
  }
}

void test("smith forward forwards a hub's dev server to localhost, with cookies", async () => {
  const dev = await devServer()
  const remotePort = await freePort()
  const statusPort = await freePort()
  const hub = await fakeHub(remotePort, dev.port)
  const forwarder = new Forwarder({
    hub: hub.url,
    all: false,
    anyPort: false,
    statusPort,
    pollMs: 100,
    hosts: ["127.0.0.1"],
  })
  try {
    await forwarder.start()
    const status = forwarder.status()
    assert.equal(status.hubState, "connected")
    assert.deepEqual(
      status.entries.map((entry) => [entry.port, entry.state, entry.project]),
      [[remotePort, "ready", "shop"]]
    )
    const local = `http://127.0.0.1:${remotePort}`
    const login = await fetch(`${local}/login`)
    assert.equal(await login.text(), "logged in")
    const cookie = login.headers.get("set-cookie")!.split(";")[0]!
    assert.equal(cookie, "session=abc123")
    const me = await fetch(`${local}/me?x=1`, { headers: { cookie } })
    assert.deepEqual(await me.json(), {
      url: "/me?x=1",
      // Raw bytes: the dev server sees the browser's own Host.
      host: `127.0.0.1:${remotePort}`,
      cookie: "session=abc123",
    })

    // An iframe document gets the Preview's page script; a tab does not.
    const framed = await fetch(`${local}/page`, {
      headers: { "sec-fetch-dest": "iframe" },
    })
    assert.match(
      await framed.text(),
      /^<html><head><script data-smith-preview>/
    )
    const tab = await fetch(`${local}/page`, {
      headers: { "sec-fetch-dest": "document" },
    })
    assert.equal(
      await tab.text(),
      "<html><head></head><body>page</body></html>"
    )

    const big = await fetch(`${local}/big`)
    assert.equal((await big.arrayBuffer()).byteLength, 3 * 1024 * 1024)

    // The status endpoint answers the hub's page only.
    const statusUrl = `http://127.0.0.1:${statusPort}/smith-forward`
    const fromHub = await fetch(statusUrl, { headers: { origin: hub.url } })
    assert.equal(fromHub.status, 200)
    assert.equal(fromHub.headers.get("access-control-allow-origin"), hub.url)
    assert.deepEqual(await fromHub.json(), {
      ok: true,
      hub: hub.url,
      ports: [{ port: remotePort, machineId: "local" }],
    })
    const preflight = await fetch(statusUrl, {
      method: "OPTIONS",
      headers: { origin: hub.url },
    })
    assert.equal(preflight.status, 204)
    assert.equal(
      preflight.headers.get("access-control-allow-private-network"),
      "true"
    )
    const other = await fetch(statusUrl, {
      headers: { origin: "https://evil.example" },
    })
    assert.equal(other.status, 403)
    assert.equal(other.headers.get("access-control-allow-origin"), null)
    const rebound = await new Promise<string>((resolve) => {
      const socket = netConnect(statusPort, "127.0.0.1", () =>
        socket.write(
          "GET /smith-forward HTTP/1.1\r\nHost: evil.example\r\nConnection: close\r\n\r\n"
        )
      )
      let text = ""
      socket.on("data", (data) => (text += data.toString()))
      socket.on("close", () => resolve(text))
    })
    assert.match(rebound, /^HTTP\/1\.1 403/)

    const lines = formatStatus(forwarder.status()).join("\n")
    assert.match(
      lines,
      new RegExp(
        `localhost:${remotePort}\\s+→\\s+macbook / shop / vite\\s+ready`
      )
    )
  } finally {
    await forwarder.stop()
    await hub.close()
    await close(dev.server)
  }
})

void test("smith forward skips a busy port, or moves with --any-port, and survives a hub drop", async () => {
  const dev = await devServer()
  // The port is busy on this computer.
  const busy = createNetServer()
  const remotePort = await listen(busy)
  const hub = await fakeHub(remotePort, dev.port)
  const plain = new Forwarder({
    hub: hub.url,
    all: false,
    anyPort: false,
    hosts: ["127.0.0.1"],
    pollMs: 60_000,
  })
  const moving = new Forwarder({
    hub: hub.url,
    all: false,
    anyPort: true,
    hosts: ["127.0.0.1"],
    pollMs: 60_000,
  })
  try {
    await plain.start()
    const [skipped] = plain.status().entries
    assert.equal(skipped?.state, "busy")
    assert.match(skipped?.message ?? "", /busy here/)
    assert.deepEqual(plain.statusBody().ports, [])

    await moving.start()
    const [moved] = moving.status().entries
    assert.equal(moved?.state, "ready")
    assert.ok(moved?.localPort && moved.localPort > remotePort)
    const answer = await fetch(`http://127.0.0.1:${moved!.localPort}/x`)
    assert.equal(((await answer.json()) as { url: string }).url, "/x")
    assert.deepEqual(moving.statusBody().ports, [
      { port: remotePort, localPort: moved!.localPort, machineId: "local" },
    ])

    // The hub goes away: the helper says so and keeps its ports.
    await hub.close()
    await moving.poll()
    assert.equal(moving.status().hubState, "unreachable")
    assert.equal(moving.status().entries[0]?.state, "ready")
  } finally {
    await plain.stop()
    await moving.stop()
    await close(busy)
    await close(dev.server)
  }
})

void test("smith-server forward --help needs no data directory", () => {
  const result = spawnSync(
    process.execPath,
    ["dist/smith-server.mjs", "forward", "--help"],
    { encoding: "utf8", env: { ...process.env, HOME: "/nonexistent" } }
  )
  assert.equal(result.status, 0, result.stderr)
  assert.match(result.stdout, /smith forward --hub <url>/)
  const missing = spawnSync(
    process.execPath,
    ["dist/smith-server.mjs", "forward"],
    { encoding: "utf8", env: { ...process.env, SMITH_HUB: "" } }
  )
  assert.equal(missing.status, 2)
  assert.match(missing.stderr, /--hub is required/)
})
