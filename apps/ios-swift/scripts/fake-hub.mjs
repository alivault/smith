#!/usr/bin/env node
/**
 * A fake Smith hub with remote machines, for checks of the app's machines.
 * Start two fake Smiths first (`fake-smith.mjs --port 3270` and
 * `--port 3271`), then:
 *
 *   node scripts/fake-hub.mjs [--port 3269] [--local 3270] [--remote 3271]
 *
 * - `GET /api/machines` and `/api/machines/events` list three machines:
 *   `local` (the Smith on --local), `m_fake01` "asahi" (online: the Smith
 *   on --remote), and `m_fake02` "server" (offline).
 * - `/m/m_fake01/...` goes to the --remote Smith without the prefix, as the
 *   hub's proxy does. Other paths go to the --local Smith.
 * - `POST /fake/machine?id=m_fake01&state=offline` changes a state (also
 *   `enabled=false`), and the events stream sends the new list.
 */
import { createServer, request as httpRequest } from "node:http"

const args = process.argv.slice(2)
const option = (name, fallback) => {
  const index = args.indexOf(`--${name}`)
  return index >= 0 ? args[index + 1] : fallback
}
const port = Number(option("port", "3269"))
const localPort = Number(option("local", "3270"))
const remotePort = Number(option("remote", "3271"))

const machines = [
  {
    id: "local",
    label: "studio-mac",
    target: "",
    dataDir: null,
    enabled: true,
    state: "online",
    since: Date.now(),
    version: "3.2.4",
    summary: {
      hostname: "studio-mac",
      version: "3.2.4",
      projects: [],
      agents: [],
    },
  },
  {
    id: "m_fake01",
    label: "asahi",
    target: "ali@asahi",
    dataDir: null,
    enabled: true,
    state: "online",
    since: Date.now(),
    version: "3.2.4",
  },
  {
    id: "m_fake02",
    label: "server",
    target: "ali@server",
    dataDir: null,
    enabled: true,
    state: "offline",
    since: Date.now(),
    version: "3.2.3",
    problem: {
      kind: "error",
      message: "ssh: connect to host server port 22: Connection refused",
    },
  },
]
const remotes = { m_fake01: remotePort }
const streams = new Set()

const snapshot = () => ({ type: "machines", machines })
const broadcast = () => {
  for (const stream of streams)
    stream.write(`data: ${JSON.stringify(snapshot())}\n\n`)
}

function proxy(request, response, target, path) {
  const upstream = httpRequest(
    {
      host: "127.0.0.1",
      port: target,
      method: request.method,
      path,
      headers: { ...request.headers, host: `127.0.0.1:${target}` },
    },
    (answer) => {
      response.writeHead(answer.statusCode ?? 502, answer.headers)
      answer.pipe(response)
    }
  )
  upstream.on("error", () => {
    if (!response.headersSent) response.writeHead(502)
    response.end()
  })
  request.pipe(upstream)
  response.on("close", () => upstream.destroy())
}

createServer((request, response) => {
  const url = new URL(request.url ?? "/", "http://hub")
  if (url.pathname === "/api/machines") {
    response.writeHead(200, { "content-type": "application/json" })
    response.end(JSON.stringify({ ok: true, ...snapshot() }))
    return
  }
  if (url.pathname === "/api/machines/events") {
    response.writeHead(200, {
      "content-type": "text/event-stream",
      "cache-control": "no-cache",
    })
    response.write(`data: ${JSON.stringify(snapshot())}\n\n`)
    streams.add(response)
    const keepalive = setInterval(
      () => response.write(": keepalive\n\n"),
      15000
    )
    response.on("close", () => {
      clearInterval(keepalive)
      streams.delete(response)
    })
    return
  }
  if (url.pathname === "/fake/machine") {
    const machine = machines.find(
      (entry) => entry.id === url.searchParams.get("id")
    )
    if (machine) {
      const state = url.searchParams.get("state")
      if (state) machine.state = state
      const enabled = url.searchParams.get("enabled")
      if (enabled) machine.enabled = enabled === "true"
      machine.since = Date.now()
      broadcast()
    }
    response.writeHead(machine ? 200 : 404, {
      "content-type": "application/json",
    })
    response.end(JSON.stringify({ ok: Boolean(machine) }))
    return
  }
  const match = /^\/m\/([^/]+)(\/.*)$/.exec(url.pathname)
  if (match) {
    const machine = machines.find((entry) => entry.id === match[1])
    const target = remotes[match[1]]
    if (!machine || !target || machine.state !== "online" || !machine.enabled) {
      response.writeHead(502, { "content-type": "application/json" })
      response.end(
        JSON.stringify({ ok: false, error: "The machine is offline" })
      )
      return
    }
    proxy(request, response, target, match[2] + url.search)
    return
  }
  proxy(request, response, localPort, request.url ?? "/")
}).listen(port, "127.0.0.1", () => {
  console.log(
    `Fake hub on http://127.0.0.1:${port}: local ${localPort}, m_fake01 ${remotePort}`
  )
})
