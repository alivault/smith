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
 *   on --remote), and `m_fake02` "server" (Smith stopped, on 3.2.3: it
 *   can be repaired and updated).
 * - `POST /fake/show?machine=local&agent=s2` (or `&project=<folder>`, and
 *   `&id=` to send an ID again) sends a `ui_show` event on the window
 *   streams, as `smith open` makes the hub do. `POST /api/sidebar/action`
 *   with `{action: "show", machine?, agent?, path?}` does the same.
 * - Dev servers: `GET /api/preview/forward` lists one dev server on
 *   `local` (port `--dev-port`, default 3271, job "dev", project
 *   smith-demo). `POST /api/preview/open` answers a Tailscale Serve URL
 *   (`https://studio-mac.tail9da215.ts.net:8443`). The WebSocket
 *   `/api/preview/tunnel?machine=local&port=<p>` pipes to a dev server in
 *   this process (no TCP port): `/` counts visits in a cookie, `/page2` is
 *   a second page. Each tunnel logs "tunnel open" and "tunnel closed".
 *   `POST /fake/devserver?listening=0` stops listing it as running, and
 *   `?refuse=1` makes the tunnel answer 403, and `?stopped=3` adds three
 *   dev servers that do not run.
 * - `/m/m_fake01/...` goes to the --remote Smith without the prefix, as the
 *   hub's proxy does. Other paths go to the --local Smith.
 * - `POST /fake/machine?id=m_fake01&state=offline` changes a state (also
 *   `enabled=false` and `version=3.2.3`), and the events stream sends the new list.
 * - The hub's machine actions: `POST /api/machines/:id/retry|rename|enable|
 *   disable|remove`, and `POST /api/machines/update` (the update walks
 *   through installing, restarting, and reconnecting in about 4 s; a
 *   machine labeled "fail-update" fails).
 * - Machine setup: `POST /api/machines/setup` and `/:id/repair` start a
 *   job that walks through the steps (ssh, node, smith, install, start,
 *   connect), asks for the host key and to install Smith, and adds the
 *   machine. A target with "fail" fails at Node.js; a target with
 *   "password" fails at SSH and needs a terminal. `GET
 *   /api/machines/setup/:job` and `/events`, `POST …/answer` and
 *   `…/cancel` work as on the hub. `GET /api/tailscale/devices` answers
 *   three sample devices.
 * - Tailscale SSH checks: `m_fake03` "mini" waits for an approval (state
 *   attention, reason `tailscale-check`, a login URL); its update fails
 *   with that reason. `m_fake04` "old-box" shows the raw `#` lines of an
 *   older hub (no reason). A setup target with "tailscale" waits for an
 *   approval in the SSH step; "tailscale-timeout" fails without one.
 *   `POST /fake/approve?id=m_fake03` (or `?job=j1`) approves, as the
 *   browser would.
 * - A fake agent's browser: `POST /fake/browser?agent=s2` gives agent s2
 *   two pages (`&tabs=1..3`), `&handoff=<text>` a handoff that waits,
 *   `&closed=1` a closed browser, `&userTab=1` a tab of the user's Chrome,
 *   `&fileChooser=1` an open file dialog, `&subagents=1` two sample
 *   subagents in the Agent tab, `&clear=1` no browser. Then
 *   `/api/agent/extensions` of that agent has `browser` (and `questions`),
 *   and the WebSocket `/api/browser/ws?agent=smith:s2` sends `state` and
 *   drawn PNG frames of a 1280 × 800 page (a red dot at the last click,
 *   a bar for typed text). It logs each input ("browser input {…}") and
 *   keeps them at `GET /fake/browser/log` (`?reset=1` empties it). An
 *   answer to the fake handoff (`/api/agent/answer`) ends it. Streams of
 *   other agents go to the --local Smith (its real browser).
 * - `POST /fake/slow-prompt?ms=25000&count=1` holds the next prompts back
 *   (a Send that times out in the app; its retry must not run twice).
 *   `&fail=1` answers them with an error after `ms`, and Smith never gets
 *   them (a failed Send).
 * - APNs push (the hub's `/api/push/apns/status|register|unregister`,
 *   `/api/push/devices`, `/api/push/test`), with `apns-push` added to the
 *   features of `/api/client/manifest`. It never calls APNs: with
 *   `--simctl <simulator UDID>`, a test (and `POST /fake/push?agent=s2&
 *   machine=local&tag=done-s2`) sends the payload to that simulator with
 *   `xcrun simctl push`. `--no-apns-key` (or `POST /fake/apns?key=0`)
 *   makes the hub have no key; `--no-apns` drops the feature (an older hub).
 */
import { execFile } from "node:child_process"
import { randomUUID } from "node:crypto"
import { writeFileSync } from "node:fs"
import { createServer, request as httpRequest } from "node:http"
import { connect as netConnect } from "node:net"
import { deflateSync } from "node:zlib"
import { createRequire } from "node:module"
import { tmpdir } from "node:os"
import { join } from "node:path"

const args = process.argv.slice(2)
const option = (name, fallback) => {
  const index = args.indexOf(`--${name}`)
  return index >= 0 ? args[index + 1] : fallback
}
const port = Number(option("port", "3269"))
const localPort = Number(option("local", "3270"))
const remotePort = Number(option("remote", "3271"))
const devPort = Number(option("dev-port", "3271"))
let devListening = true
let devRefuse = false
let extraStopped = 0
// The server's `ws` package (a dependency of apps/smith/server).
const { WebSocketServer, createWebSocketStream } = createRequire(
  new URL("../../smith/server/package.json", import.meta.url)
)("ws")
const tunnelSockets = new WebSocketServer({ noServer: true })
const browserSockets = new WebSocketServer({ noServer: true })

// MARK: The fake browser

/** Fake browsers by agent ID (`/fake/browser`). */
const fakeBrowsers = new Map()
/** The inputs that the views sent, oldest first. */
let browserInputs = []
/** The open views, by agent ID. */
const browserViews = new Map()

const crcTable = Array.from({ length: 256 }, (_, n) => {
  let c = n
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1
  return c >>> 0
})
const crc32 = (bytes) => {
  let c = 0xffffffff
  for (const byte of bytes) c = crcTable[(c ^ byte) & 0xff] ^ (c >>> 8)
  return (c ^ 0xffffffff) >>> 0
}
/** A PNG of `width` × `height`: `color(x, y)` gives [r, g, b]. */
function png(width, height, color) {
  const raw = Buffer.alloc((width * 3 + 1) * height)
  for (let y = 0; y < height; y++) {
    const row = y * (width * 3 + 1)
    for (let x = 0; x < width; x++) {
      const [r, g, b] = color(x, y)
      raw[row + 1 + x * 3] = r
      raw[row + 2 + x * 3] = g
      raw[row + 3 + x * 3] = b
    }
  }
  const chunk = (type, data) => {
    const length = Buffer.alloc(4)
    length.writeUInt32BE(data.length)
    const body = Buffer.concat([Buffer.from(type), data])
    const crc = Buffer.alloc(4)
    crc.writeUInt32BE(crc32(body))
    return Buffer.concat([length, body, crc])
  }
  const header = Buffer.alloc(13)
  header.writeUInt32BE(width, 0)
  header.writeUInt32BE(height, 4)
  header[8] = 8
  header[9] = 2
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk("IHDR", header),
    chunk("IDAT", deflateSync(raw)),
    chunk("IEND", Buffer.alloc(0)),
  ])
}
const FAVICON = `data:image/png;base64,${png(16, 16, (x, y) =>
  (x - 7.5) ** 2 + (y - 7.5) ** 2 < 49 ? [232, 106, 51] : [255, 255, 255]
).toString("base64")}`
const PAGE = { width: 1280, height: 800 }
const fakeTabs = [
  {
    id: "t1",
    url: "https://shop.example.com/cart",
    title: "Cart – Acme Outdoor",
    favicon: FAVICON,
  },
  {
    id: "t2",
    url: "http://localhost:3000/settings",
    title: "Settings – Storefront",
  },
  { id: "t3", url: "https://docs.example.com/api", title: "API Reference" },
]
const TAB_COLORS = [
  [232, 106, 51],
  [52, 120, 246],
  [46, 160, 90],
]

/** The page of the active tab, drawn at half size (640 × 400). */
function drawPage(browser) {
  const index = Math.max(
    0,
    browser.tabs.findIndex((tab) => tab.id === browser.active)
  )
  const accent = TAB_COLORS[index % TAB_COLORS.length]
  const click = browser.lastClick
  const typed = Math.min(browser.typed.length, 60)
  const image = png(640, 400, (x, y) => {
    const px = x * 2
    const py = y * 2
    if (click && (px - click.x) ** 2 + (py - click.y) ** 2 < 14 ** 2)
      return [220, 30, 30]
    if (py < 80) return accent
    // A button at (1000…1200, 120…180) of the page.
    if (px >= 1000 && px <= 1200 && py >= 120 && py <= 180) return [20, 20, 20]
    // A text field at (80…780, 120…180), with a bar for the typed text.
    if (px >= 80 && px <= 780 && py >= 120 && py <= 180) {
      if (px >= 90 && px < 90 + typed * 11 && py >= 140 && py <= 160)
        return [30, 30, 30]
      return py <= 122 || py >= 178 || px <= 82 || px >= 778
        ? [160, 160, 160]
        : [250, 250, 250]
    }
    // Lines of text.
    if (
      py >= 240 &&
      px >= 80 &&
      px <= 1200 &&
      (py - 240) % 50 < 18 &&
      px < 1200 - ((py * 7) % 300)
    )
      return [205, 205, 210]
    return [244, 244, 246]
  })
  return { type: "frame", data: image.toString("base64"), ...PAGE }
}

function browserState(browser) {
  return {
    type: "state",
    open: browser.open,
    tabs: browser.tabs,
    ...(browser.active ? { active: browser.active } : {}),
    ...(browser.handoff ? { handoff: browser.handoff } : {}),
    ...(browser.fileChooser ? { fileChooser: { multiple: false } } : {}),
    ...(browser.userTab
      ? { userTab: { title: "Inbox – Mail", url: "https://mail.example.com" } }
      : {}),
  }
}

/** Send the state and a frame to the agent's open views. */
function showBrowser(agentId) {
  const browser = fakeBrowsers.get(agentId)
  for (const socket of browserViews.get(agentId) ?? []) {
    if (!browser) continue
    socket.send(JSON.stringify(browserState(browser)))
    if (browser.open && !browser.userTab)
      socket.send(JSON.stringify(drawPage(browser)))
  }
}

function browserInput(agentId, message) {
  browserInputs.push({ agent: agentId, ...message })
  console.log(`browser input ${JSON.stringify(message)}`)
  const browser = fakeBrowsers.get(agentId)
  if (!browser) return
  switch (message.type) {
    case "mouse":
      if (message.action === "up")
        browser.lastClick = { x: message.x, y: message.y }
      break
    case "text":
      browser.typed += message.text
      break
    case "key":
      if (message.key === "Backspace")
        browser.typed = browser.typed.slice(0, -1)
      break
    case "switch_tab":
      if (browser.tabs.some((tab) => tab.id === message.id))
        browser.active = message.id
      break
    case "close_tab":
      browser.tabs = browser.tabs.filter((tab) => tab.id !== message.id)
      if (browser.active === message.id) browser.active = browser.tabs[0]?.id
      break
    case "navigate": {
      const tab = browser.tabs.find((entry) => entry.id === browser.active)
      if (tab)
        tab.url = /^\w+:\/\//.test(message.url)
          ? message.url
          : `https://${message.url}`
      break
    }
    case "start":
      browser.open = true
      break
  }
  showBrowser(agentId)
}

/** The agent of a request (`agent=smith:s2`), without its prefix. */
const agentOf = (url) =>
  (url.searchParams.get("agent") ?? "").replace(/^smith:/, "")

// The dev server behind the tunnel: in this process, on no port.
const devServer = createServer((request, response) => {
  const visits =
    Number(
      /(?:^|; )smith_visits=(\d+)/.exec(request.headers.cookie ?? "")?.[1] ?? 0
    ) + 1
  const page2 = request.url?.startsWith("/page2")
  response.writeHead(200, {
    "content-type": "text/html; charset=utf-8",
    "set-cookie": `smith_visits=${visits}; Path=/; Max-Age=86400`,
    "cache-control": "no-store",
  })
  response.end(`<!doctype html><meta name="viewport" content="width=device-width">
<title>${page2 ? "Page 2" : "Tiny dev server"}</title>
<body style="font: 20px -apple-system; padding: 20px; color-scheme: light dark">
<h1 id="title">${page2 ? "Page 2" : "Tiny dev server"}</h1>
<p id="visits">Visits: ${visits}</p>
<p id="origin"></p>
<p><a id="link" href="${page2 ? "/" : "/page2"}">${page2 ? "Home" : "Page 2"}</a></p>
<script>document.getElementById("origin").textContent = "Origin: " + location.origin</script>`)
})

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
    state: "attention",
    since: Date.now(),
    version: "3.2.3",
    problem: {
      kind: "stopped",
      message:
        "Smith does not run on server. Run: smith machine reconnect server.",
      detail: "ssh ali@server: smith --version: exited with code 1",
    },
  },
]
const checkDetail = (url) =>
  `# Tailscale SSH requires an additional check.\n# To authenticate, visit: ${url}`
machines.push(
  {
    id: "m_fake03",
    label: "mini",
    target: "ali@mini",
    dataDir: null,
    enabled: true,
    state: "attention",
    since: Date.now(),
    version: "3.2.3",
    problem: {
      kind: "auth",
      reason: "tailscale-check",
      message: "Tailscale SSH needs approval to reach mini.",
      url: "https://login.tailscale.com/a/fake-mini",
      detail: checkDetail("https://login.tailscale.com/a/fake-mini"),
    },
  },
  {
    id: "m_fake04",
    label: "old-box",
    target: "ali@old-box",
    dataDir: null,
    enabled: true,
    state: "offline",
    since: Date.now(),
    version: "3.2.4",
    problem: {
      kind: "error",
      message: checkDetail("https://login.tailscale.com/a/fake-old-box."),
    },
  }
)
const remotes = { m_fake01: remotePort }
const streams = new Set()

const snapshot = () => ({ type: "machines", machines })
const broadcast = () => {
  for (const stream of streams)
    stream.write(`data: ${JSON.stringify(snapshot())}\n\n`)
}

const send = (response, status, body) => {
  response.writeHead(status, { "content-type": "application/json" })
  response.end(JSON.stringify(body))
}
const readBody = (request) =>
  new Promise((done) => {
    let text = ""
    request.on("data", (chunk) => (text += chunk))
    request.on("end", () => {
      try {
        done(JSON.parse(text || "{}"))
      } catch {
        done({})
      }
    })
  })
const later = (ms, action) => setTimeout(action, ms)

// The hub's version: the local machine's.
const hubVersion = () => machines[0].version

function startUpdate(machine) {
  const startedAt = Date.now()
  machine.update = { state: "updating", step: "installing", startedAt }
  const step = (name) => () => {
    if (machine.update?.startedAt !== startedAt) return
    machine.update = { ...machine.update, step: name }
    broadcast()
  }
  later(1500, step("restarting"))
  later(3000, step("reconnecting"))
  later(4500, () => {
    if (machine.update?.startedAt !== startedAt) return
    if (machine.problem?.reason === "tailscale-check") {
      machine.update = {
        state: "failed",
        startedAt,
        endedAt: Date.now(),
        reason: "tailscale-check",
        url: machine.problem.url,
        message: `Tailscale SSH needs approval to reach ${machine.label}.`,
      }
    } else if (machine.label === "fail-update") {
      machine.update = {
        state: "failed",
        startedAt,
        endedAt: Date.now(),
        message: "npm install failed: EACCES",
      }
    } else {
      machine.version = hubVersion()
      if (machine.problem?.kind === "update") delete machine.problem
      machine.update = {
        state: "done",
        startedAt,
        endedAt: Date.now(),
        version: hubVersion(),
      }
    }
    broadcast()
  })
}

const STEPS = ["ssh", "node", "smith", "install", "start", "connect"]
const jobs = new Map()
let jobCount = 0

function setJob(job, change) {
  Object.assign(job, change)
  for (const stream of job.streams)
    stream.write(
      `data: ${JSON.stringify({ type: "machine_setup", job: view(job) })}\n\n`
    )
}
const view = (job) => {
  const { streams, next, ...rest } = job
  return rest
}
const stepState = (job, id, state, detail) => ({
  steps: job.steps.map((step) =>
    step.id === id ? { id, state, ...(detail ? { detail } : {}) } : step
  ),
})
function fail(job, step, message, extra = {}) {
  setJob(job, {
    ...stepState(job, step, "failed"),
    state: "failed",
    error: { message, ...extra },
    endedAt: Date.now(),
  })
}

/** Walk a job through its steps; each step waits a moment. */
function run(job) {
  const target = job.target
  setJob(job, {
    ...stepState(job, "ssh", "running"),
    log: [...job.log, `ssh ${target}`],
  })
  later(800, () => {
    if (job.endedAt) return
    if (target.includes("tailscale")) {
      const link = `https://login.tailscale.com/a/fake-${job.id}`
      setJob(job, {
        approval: {
          reason: "tailscale-check",
          message: `Tailscale SSH needs approval to reach ${job.label}.`,
          url: link,
        },
      })
      if (target.includes("timeout")) {
        later(3000, () => {
          if (job.endedAt) return
          setJob(job, { approval: undefined })
          fail(
            job,
            "ssh",
            `Tailscale SSH needs approval to reach ${job.label}.`,
            {
              reason: "tailscale-check",
              url: link,
              detail: checkDetail(link),
            }
          )
        })
        return
      }
      job.next = (job) => {
        job.next = undefined
        setJob(job, {
          state: "waiting",
          prompt: {
            id: `p${job.id}-key`,
            kind: "host-key",
            text: "Trust the host key?",
            host: target.replace(/^.*@/, ""),
            port: 22,
            keyType: "ssh-ed25519",
            fingerprint: "SHA256:3f9Kx0yqP4m2s8VhQ1fLr7Tn5wZc6uJb0eAdGiHkXo",
          },
        })
        job.next = afterHostKey
      }
      return
    }
    if (target.includes("password")) {
      fail(job, "ssh", "SSH asks for a password.", {
        needsTerminal: true,
        detail: `${target}: Permission denied (publickey,password).`,
      })
      return
    }
    if (job.kind === "add") {
      setJob(job, {
        state: "waiting",
        prompt: {
          id: `p${job.id}-key`,
          kind: "host-key",
          text: "Trust the host key?",
          host: target.replace(/^.*@/, ""),
          port: 22,
          keyType: "ssh-ed25519",
          fingerprint: "SHA256:3f9Kx0yqP4m2s8VhQ1fLr7Tn5wZc6uJb0eAdGiHkXo",
        },
      })
      job.next = afterHostKey
    } else afterHostKey(job)
  })
}
function afterHostKey(job) {
  setJob(job, {
    state: "running",
    prompt: undefined,
    ...stepState(job, "ssh", "done"),
  })
  setJob(job, stepState(job, "node", "running"))
  later(800, () => {
    if (job.endedAt) return
    if (job.target.includes("fail")) {
      fail(
        job,
        "node",
        "Node.js 22 or newer is not installed on the machine.",
        {
          detail: "node: command not found",
        }
      )
      return
    }
    setJob(job, { ...stepState(job, "node", "done", "v22.12.0"), ...{} })
    setJob(job, stepState(job, "smith", "running"))
    later(700, () => {
      if (job.endedAt) return
      if (job.kind === "repair") return startAndConnect(job)
      setJob(job, {
        ...stepState(job, "smith", "skipped"),
        state: "waiting",
        prompt: {
          id: `p${job.id}-install`,
          kind: "install",
          text: "Install Smith?",
          version: hubVersion(),
        },
      })
      job.next = (job) => {
        setJob(job, {
          state: "running",
          prompt: undefined,
          ...stepState(job, "install", "running"),
        })
        later(1200, () => {
          if (job.endedAt) return
          setJob(
            job,
            stepState(job, "install", "done", `Smith ${hubVersion()}`)
          )
          startAndConnect(job)
        })
      }
    })
  })
}
function startAndConnect(job) {
  if (job.kind === "repair") setJob(job, stepState(job, "smith", "done"))
  setJob(job, stepState(job, "start", "running"))
  later(700, () => {
    if (job.endedAt) return
    setJob(job, stepState(job, "start", "done"))
    setJob(job, stepState(job, "connect", "running"))
    later(700, () => {
      if (job.endedAt) return
      let machine = machines.find((entry) => entry.id === job.machineId)
      if (!machine) {
        machine = {
          id: job.machineId,
          label: job.label,
          target: job.target,
          dataDir: job.dataDir,
          enabled: true,
          state: "online",
          since: Date.now(),
          version: hubVersion(),
        }
        machines.push(machine)
        remotes[machine.id] = remotePort
      } else {
        machine.state = "online"
        machine.since = Date.now()
        delete machine.problem
        remotes[machine.id] = remotePort
      }
      broadcast()
      setJob(job, {
        ...stepState(job, "connect", "done"),
        state: "done",
        added: job.kind === "add",
        endedAt: Date.now(),
      })
    })
  })
}

function startJob({ kind, target, label, dataDir, machineId }) {
  jobCount += 1
  const id = `j${jobCount}`
  const job = {
    id,
    kind,
    machineId: machineId ?? `m_new${String(jobCount).padStart(2, "0")}`,
    label: label || target.replace(/^.*@/, "").split(".")[0],
    target,
    dataDir: dataDir ?? null,
    state: "running",
    steps: STEPS.map((step) => ({ id: step, state: "pending" })),
    log: [],
    startedAt: Date.now(),
    streams: new Set(),
  }
  jobs.set(id, job)
  later(300, () => run(job))
  return job
}

async function admin(request, response, url) {
  const path = url.pathname
  if (path === "/api/tailscale/devices") {
    send(response, 200, {
      ok: true,
      available: true,
      self: { dnsName: "studio-mac.tail9da215.ts.net" },
      devices: [
        {
          id: "d1",
          name: "workbox",
          dnsName: "workbox.tail9da215.ts.net",
          os: "linux",
          online: true,
          ips: ["100.64.0.5"],
        },
        {
          id: "d2",
          name: "asahi",
          dnsName: "asahi.tail9da215.ts.net",
          os: "linux",
          online: true,
          ips: ["100.64.0.6"],
          smith: { url: "https://asahi.tail9da215.ts.net", version: "3.2.4" },
        },
        {
          id: "d3",
          name: "old-mini",
          dnsName: "old-mini.tail9da215.ts.net",
          os: "macOS",
          online: false,
          ips: ["100.64.0.7"],
        },
        {
          id: "d4",
          name: "iphone",
          dnsName: "iphone.tail9da215.ts.net",
          os: "iOS",
          online: true,
          ips: ["100.64.0.8"],
        },
      ],
    })
    return true
  }
  if (request.method === "POST" && path === "/api/machines/update") {
    const body = await readBody(request)
    const plan = []
    for (const id of body.ids ?? []) {
      const machine = machines.find((entry) => entry.id === id)
      if (!machine) continue
      if (!machine.enabled) {
        plan.push({
          id,
          label: machine.label,
          action: "skip",
          reason: "disabled",
        })
        continue
      }
      plan.push({ id, label: machine.label, action: "update" })
      startUpdate(machine)
    }
    broadcast()
    send(response, 200, {
      ok: true,
      hubVersion: hubVersion(),
      plan,
      ...snapshot(),
    })
    return true
  }
  if (request.method === "POST" && path === "/api/machines/setup") {
    const body = await readBody(request)
    const target = String(body.target ?? "").trim()
    if (!target || target.startsWith("-") || /\s/.test(target)) {
      send(response, 400, { ok: false, error: `Invalid SSH target: ${target}` })
      return true
    }
    const job = startJob({
      kind: "add",
      target,
      label: body.label,
      dataDir: body.dataDir,
    })
    send(response, 200, { ok: true, job: view(job) })
    return true
  }
  let match = /^\/api\/machines\/setup\/([^/]+)(\/[a-z]+)?$/.exec(path)
  if (match) {
    const job = jobs.get(match[1])
    if (!job) {
      send(response, 404, { ok: false, error: "This setup is not known" })
      return true
    }
    const action = match[2] ?? ""
    if (action === "" && request.method === "GET")
      send(response, 200, { ok: true, job: view(job) })
    else if (action === "/events") {
      response.writeHead(200, {
        "content-type": "text/event-stream",
        "cache-control": "no-cache",
      })
      response.write(
        `data: ${JSON.stringify({ type: "machine_setup", job: view(job) })}\n\n`
      )
      job.streams.add(response)
      response.on("close", () => job.streams.delete(response))
    } else if (action === "/answer") {
      const body = await readBody(request)
      if (!job.prompt || job.prompt.id !== body.prompt) {
        send(response, 409, {
          ok: false,
          error: "This question is not open any more",
        })
        return true
      }
      const next = job.next
      job.next = undefined
      if (body.yes === true) later(200, () => next(job))
      else {
        const step = job.prompt.kind === "host-key" ? "ssh" : "smith"
        fail(job, step, "The setup was canceled.", { canceled: true })
        setJob(job, { prompt: undefined })
      }
      send(response, 200, { ok: true, job: view(job) })
    } else if (action === "/cancel") {
      if (!job.endedAt) {
        const running = job.steps.find((step) => step.state === "running")
        fail(job, running?.id ?? "ssh", "The setup was canceled.", {
          canceled: true,
        })
        setJob(job, { prompt: undefined })
      }
      send(response, 200, { ok: true, job: view(job) })
    } else if (action === "/terminal") {
      send(response, 501, {
        ok: false,
        error: "This hub has no terminals for this",
      })
    } else send(response, 404, { ok: false, error: "Unknown route" })
    return true
  }
  match =
    /^\/api\/machines\/([^/]+)\/(retry|rename|enable|disable|remove|repair)$/.exec(
      path
    )
  if (match && request.method === "POST") {
    const [, id, action] = match
    const machine = machines.find((entry) => entry.id === id)
    if (id === "local") {
      send(response, 400, {
        ok: false,
        error:
          action === "repair"
            ? "The local machine needs no repair"
            : "The local machine cannot change",
      })
      return true
    }
    if (!machine) {
      send(response, 404, { ok: false, error: `Unknown machine: ${id}` })
      return true
    }
    const body = await readBody(request)
    if (action === "repair") {
      const job = startJob({
        kind: "repair",
        target: machine.target,
        label: machine.label,
        machineId: id,
      })
      send(response, 200, { ok: true, job: view(job) })
      return true
    }
    if (action === "rename") {
      const label = String(body.label ?? "").trim()
      if (!label) {
        send(response, 400, { ok: false, error: "A machine needs a name" })
        return true
      }
      if (machines.some((entry) => entry.id !== id && entry.label === label)) {
        send(response, 409, {
          ok: false,
          error: `A machine is already named ${label}`,
        })
        return true
      }
      machine.label = label
    } else if (action === "enable") {
      machine.enabled = true
      machine.state = "connecting"
      later(1000, () => {
        machine.state = remotes[id] ? "online" : "attention"
        broadcast()
      })
    } else if (action === "disable") {
      machine.enabled = false
      machine.state = "disabled"
    } else if (action === "retry") {
      machine.state = "connecting"
      later(1200, () => {
        machine.state = remotes[id] ? "online" : "attention"
        broadcast()
      })
    } else if (action === "remove") {
      machines.splice(machines.indexOf(machine), 1)
    }
    machine.since = Date.now()
    broadcast()
    send(response, 200, { ok: true, ...snapshot() })
    return true
  }
  return false
}

// APNs: the devices of the native app, kept in memory.
const apnsFeature = !args.includes("--no-apns")
const simulator = option("simctl", "")
let apnsKey = !args.includes("--no-apns-key")
const apnsDevices = []
const apnsStatus = () => ({
  configured: apnsKey,
  ...(apnsKey ? { keyId: "FAKEKEY123" } : {}),
  teamId: "ZJDZ622NMU",
  bundleId: "net.aliabbas.smith.native",
  ...(apnsKey ? {} : { error: "No APNs key" }),
  devices: apnsDevices.length,
})
const publicDevice = ({ token, ...device }) => device

/** Send a payload to the simulator, as APNs would (no real APNs). */
function simulatorPush(payload) {
  if (!simulator) return Promise.resolve(false)
  // The sound of the last registered device, as the hub's `aps.sound`.
  const sound = apnsDevices.at(-1)?.sound ?? "default"
  if (sound === "none") delete payload.aps.sound
  else payload.aps.sound = sound
  const file = join(tmpdir(), `fake-hub-push-${Date.now()}.apns`)
  writeFileSync(
    file,
    JSON.stringify({
      "Simulator Target Bundle": "net.aliabbas.smith.native",
      ...payload,
    })
  )
  return new Promise((done) =>
    execFile(
      "xcrun",
      ["simctl", "push", simulator, "net.aliabbas.smith.native", file],
      (error) => {
        if (error) console.error(`[fake-hub] simctl push: ${error.message}`)
        done(!error)
      }
    )
  )
}

function agentPayload(params) {
  const machine = params.get("machine") ?? "local"
  const agent = params.get("agent") ?? ""
  const tag = params.get("tag") ?? `done-${agent}`
  const ask = tag.startsWith("ask-")
  const query = new URLSearchParams({
    ...(machine !== "local" ? { machine } : {}),
    agent,
  })
  return {
    aps: {
      alert: {
        title:
          params.get("title") ??
          (ask ? "Smith: the agent asks a question" : "Smith: turn finished"),
        body: params.get("body") ?? "Agent",
      },
      sound: "default",
      "thread-id": `${machine}:${agent}`,
    },
    ...(params.get("noIds") ? {} : { machineId: machine, agentId: agent }),
    url: `/?${query}`,
    tag,
    level: ask ? "warning" : "success",
  }
}

async function apns(request, response, url) {
  const body = async () => {
    let text = ""
    for await (const chunk of request) text += chunk
    try {
      return JSON.parse(text || "{}")
    } catch {
      return {}
    }
  }
  if (url.pathname === "/api/push/apns/status") {
    const token = url.searchParams.get("token")
    send(response, 200, {
      ok: true,
      ...apnsStatus(),
      ...(token
        ? { registered: apnsDevices.some((device) => device.token === token) }
        : {}),
    })
    return true
  }
  if (url.pathname === "/api/push/apns/register" && request.method === "POST") {
    const { token, environment, label, bundleId, sound } = await body()
    if (sound !== undefined && !/^[\w.-]{1,64}$/.test(String(sound))) {
      send(response, 400, { ok: false, error: "Invalid sound" })
      return true
    }
    if (typeof token !== "string" || !/^[0-9a-f]{32,200}$/i.test(token)) {
      send(response, 400, {
        ok: false,
        error: "A hex device token is required",
      })
      return true
    }
    if (environment !== "development" && environment !== "production") {
      send(response, 400, {
        ok: false,
        error: "environment must be development or production",
      })
      return true
    }
    let device = apnsDevices.find((entry) => entry.token === token)
    if (!device) {
      device = {
        id: `a${apnsDevices.length + 1}`,
        token,
        addedAt: Date.now(),
        tokenSuffix: token.slice(-6),
      }
      apnsDevices.push(device)
    }
    Object.assign(device, {
      environment,
      ...(label ? { label } : {}),
      ...(bundleId ? { bundleId } : {}),
      ...(sound ? { sound } : {}),
    })
    console.log(
      `[fake-hub] APNs register ${label} ${environment} ${sound ?? ""} …${device.tokenSuffix}`
    )
    send(response, 200, {
      ok: true,
      device: publicDevice(device),
      status: apnsStatus(),
    })
    return true
  }
  if (
    url.pathname === "/api/push/apns/unregister" &&
    request.method === "POST"
  ) {
    const { token, id } = await body()
    const index = apnsDevices.findIndex(
      (entry) => entry.token === token || entry.id === id
    )
    if (index >= 0) apnsDevices.splice(index, 1)
    console.log(
      `[fake-hub] APNs unregister ${token ? `…${String(token).slice(-6)}` : id}`
    )
    send(response, 200, {
      ok: true,
      removed: index >= 0,
      devices: apnsDevices.length,
    })
    return true
  }
  if (url.pathname === "/api/push/devices") {
    send(response, 200, {
      ok: true,
      devices: [],
      apnsDevices: apnsDevices.map(publicDevice),
    })
    return true
  }
  if (url.pathname === "/api/push/test" && request.method === "POST") {
    const sent =
      apnsKey &&
      (await simulatorPush({
        aps: {
          alert: { title: "Smith", body: "A test notification" },
          sound: "default",
        },
        url: "/",
        tag: "test",
        level: "info",
      }))
    const count = apnsKey ? apnsDevices.length : 0
    send(response, 200, {
      ok: true,
      delivered: count,
      webPush: { sent: 0, failed: 0, removed: 0 },
      apns: {
        sent: count,
        failed: apnsKey ? 0 : apnsDevices.length,
        removed: 0,
        errors: apnsKey ? [] : apnsDevices.length ? ["No APNs key"] : [],
      },
      simulator: sent,
    })
    return true
  }
  return false
}

let slowPrompts = { ms: 0, count: 0, fail: false }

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
  if (url.pathname === "/fake/show" && request.method === "POST") {
    const show = {
      type: "ui_show",
      id: url.searchParams.get("id") ?? randomUUID(),
      machineId: url.searchParams.get("machine") ?? "local",
      ...(url.searchParams.get("project")
        ? { project: url.searchParams.get("project") }
        : {}),
      ...(url.searchParams.get("agent")
        ? { agentId: url.searchParams.get("agent") }
        : {}),
    }
    for (const stream of streams)
      stream.write(`data: ${JSON.stringify(show)}\n\n`)
    send(response, 200, { ok: true, clients: streams.size, show })
    return
  }
  if (url.pathname === "/api/sidebar/action" && request.method === "POST") {
    let raw = ""
    request.on("data", (chunk) => (raw += chunk))
    request.on("end", () => {
      const body = JSON.parse(raw || "{}")
      if (body.action !== "show") {
        send(response, 400, { ok: false, error: "The fake hub only shows." })
        return
      }
      const show = {
        type: "ui_show",
        id: randomUUID(),
        machineId: body.machine ?? "local",
        ...(body.path ? { project: body.path } : {}),
        ...(body.agent
          ? { agentId: String(body.agent).replace(/^smith:/, "") }
          : {}),
      }
      for (const stream of streams)
        stream.write(`data: ${JSON.stringify(show)}\n\n`)
      send(response, 200, { ok: true, clients: streams.size })
    })
    return
  }
  if (url.pathname === "/api/preview/forward") {
    send(response, 200, {
      ok: true,
      machines: [
        { id: "local", label: "studio-mac", state: "online", tunnel: true },
      ],
      servers: [
        {
          port: devPort,
          path: "/",
          cwd: "/Users/me/code/smith-demo",
          agentId: "s2",
          label: "dev",
          seenAt: Date.now(),
          listening: devListening,
          machineId: "local",
          machineLabel: "studio-mac",
          project: "smith-demo",
        },
        ...Array.from({ length: extraStopped }, (_, index) => ({
          port: 4000 + index,
          path: "/",
          cwd: "/Users/me/code/website",
          label: `old job ${index + 1}`,
          seenAt: Date.now() - (index + 1) * 3_600_000,
          listening: false,
          machineId: "local",
          machineLabel: "studio-mac",
          project: "website",
        })),
      ],
    })
    return
  }
  if (url.pathname === "/api/preview/open" && request.method === "POST") {
    send(response, 200, {
      ok: true,
      port: 8443,
      url: "https://studio-mac.tail9da215.ts.net:8443",
      sameDevice: false,
    })
    return
  }
  if (url.pathname === "/fake/devserver") {
    if (url.searchParams.has("listening"))
      devListening = url.searchParams.get("listening") !== "0"
    if (url.searchParams.has("stopped"))
      extraStopped = Number(url.searchParams.get("stopped")) || 0
    if (url.searchParams.has("refuse"))
      devRefuse = url.searchParams.get("refuse") === "1"
    send(response, 200, { ok: true, devListening, devRefuse, extraStopped })
    return
  }
  if (url.pathname === "/fake/browser" && request.method === "POST") {
    const agent = url.searchParams.get("agent") ?? "s2"
    if (url.searchParams.get("clear") === "1") {
      fakeBrowsers.delete(agent)
    } else {
      const count = Math.min(
        3,
        Math.max(1, Number(url.searchParams.get("tabs") ?? 2))
      )
      const reason = url.searchParams.get("handoff")
      fakeBrowsers.set(agent, {
        open: url.searchParams.get("closed") !== "1",
        tabs: fakeTabs.slice(0, count).map((tab) => ({ ...tab })),
        active: "t1",
        handoff: reason
          ? { questionId: `handoff-${agent}`, reason }
          : undefined,
        userTab: url.searchParams.get("userTab") === "1",
        fileChooser: url.searchParams.get("fileChooser") === "1",
        subagents: url.searchParams.get("subagents") === "1",
        typed: "",
      })
    }
    showBrowser(agent)
    send(response, 200, { ok: true })
    return
  }
  if (url.pathname === "/fake/browser/log") {
    if (url.searchParams.get("reset") === "1") browserInputs = []
    send(response, 200, { ok: true, inputs: browserInputs })
    return
  }
  // A fake browser's agent: its extension state with the browser.
  if (
    url.pathname === "/api/agent/extensions" &&
    fakeBrowsers.has(agentOf(url))
  ) {
    const browser = fakeBrowsers.get(agentOf(url))
    const upstream = httpRequest(
      { host: "127.0.0.1", port: localPort, path: request.url },
      async (answer) => {
        let text = ""
        for await (const chunk of answer) text += chunk
        try {
          const body = JSON.parse(text)
          body.state ??= {}
          body.state.browser = { tabs: browser.tabs, active: browser.active }
          if (browser.subagents)
            body.state.subagents = [
              {
                id: "s90",
                title: "Check the links",
                busy: true,
                needsInput: false,
                unread: false,
              },
              {
                id: "s91",
                title: "Write the tests",
                busy: false,
                needsInput: false,
                unread: true,
              },
            ]
          if (browser.handoff)
            body.state.questions = [
              {
                id: browser.handoff.questionId,
                prompt: browser.handoff.reason,
                kind: "choice",
                options: [{ label: "Done" }, { label: "I can't do it" }],
                allowOther: true,
                browser: true,
                createdAt: Date.now(),
              },
            ]
          send(response, 200, body)
        } catch {
          send(response, 502, { ok: false })
        }
      }
    )
    upstream.on("error", () => send(response, 502, { ok: false }))
    upstream.end()
    return
  }
  // `POST /fake/slow-prompt?ms=25000&count=1`: the next prompts reach
  // Smith only after `ms` (to try a Send that times out in the app).
  if (url.pathname === "/fake/slow-prompt" && request.method === "POST") {
    slowPrompts = {
      ms: Number(url.searchParams.get("ms") ?? 25000),
      count: Number(url.searchParams.get("count") ?? 1),
      fail: url.searchParams.get("fail") === "1",
    }
    send(response, 200, { ok: true, ...slowPrompts })
    return
  }
  if (url.pathname === "/api/prompt" && slowPrompts.count > 0) {
    slowPrompts.count -= 1
    console.log(`slow prompt: ${slowPrompts.ms} ms`)
    const fail = slowPrompts.fail
    setTimeout(
      () =>
        fail
          ? send(response, 500, { ok: false, error: "Fake failure" })
          : proxy(request, response, localPort, request.url ?? "/"),
      slowPrompts.ms
    )
    return
  }
  // The answer to a fake handoff ends it.
  if (
    url.pathname === "/api/agent/answer" &&
    request.method === "POST" &&
    fakeBrowsers.has(agentOf(url))
  ) {
    void readBody(request).then((parsed) => {
      const body =
        typeof parsed === "string" ? JSON.parse(parsed || "{}") : (parsed ?? {})
      const text = JSON.stringify(body)
      const agent = agentOf(url)
      const browser = fakeBrowsers.get(agent)
      if (browser?.handoff && body.questionId === browser.handoff.questionId) {
        browserInputs.push({ agent, type: "answer", value: body.value })
        console.log(`browser handoff answered ${JSON.stringify(body.value)}`)
        browser.handoff = undefined
        showBrowser(agent)
        send(response, 200, { ok: true })
        return
      }
      // Another question: to the Smith.
      const upstream = httpRequest(
        {
          host: "127.0.0.1",
          port: localPort,
          method: "POST",
          path: request.url,
          headers: { "content-type": "application/json" },
        },
        (answer) => {
          response.writeHead(answer.statusCode ?? 502, answer.headers)
          answer.pipe(response)
        }
      )
      upstream.on("error", () => send(response, 502, { ok: false }))
      upstream.end(text)
    })
    return
  }
  if (url.pathname === "/fake/apns") {
    apnsKey = url.searchParams.get("key") !== "0"
    send(response, 200, { ok: true, ...apnsStatus() })
    return
  }
  if (url.pathname === "/fake/push") {
    void simulatorPush(agentPayload(url.searchParams)).then((ok) =>
      send(response, 200, { ok })
    )
    return
  }
  if (apnsFeature && url.pathname.startsWith("/api/push/")) {
    void apns(request, response, url).then((handled) => {
      if (!handled) proxy(request, response, localPort, request.url ?? "/")
    })
    return
  }
  if (apnsFeature && url.pathname === "/api/client/manifest") {
    // The local Smith's manifest, with the hub's push feature.
    const upstream = httpRequest(
      { host: "127.0.0.1", port: localPort, path: request.url },
      async (answer) => {
        let text = ""
        for await (const chunk of answer) text += chunk
        try {
          const manifest = JSON.parse(text)
          manifest.capabilities ??= {}
          manifest.capabilities.features = [
            ...(manifest.capabilities.features ?? []),
            "apns-push",
          ]
          send(response, 200, manifest)
        } catch {
          send(response, 502, { ok: false })
        }
      }
    )
    upstream.on("error", () => send(response, 502, { ok: false }))
    upstream.end()
    return
  }
  if (url.pathname === "/fake/approve") {
    const machine = machines.find(
      (entry) => entry.id === url.searchParams.get("id")
    )
    if (machine) {
      machine.state = "online"
      machine.since = Date.now()
      delete machine.problem
      remotes[machine.id] = remotePort
      broadcast()
    }
    const job = jobs.get(url.searchParams.get("job") ?? "")
    if (job?.approval) {
      setJob(job, { approval: undefined })
      job.next?.(job)
    }
    response.writeHead(200, { "content-type": "application/json" })
    response.end(JSON.stringify({ ok: Boolean(machine || job) }))
    return
  }
  if (url.pathname === "/fake/machine") {
    const machine = machines.find(
      (entry) => entry.id === url.searchParams.get("id")
    )
    if (machine) {
      const state = url.searchParams.get("state")
      if (state) machine.state = state
      const version = url.searchParams.get("version")
      if (version) machine.version = version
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
  if (
    url.pathname.startsWith("/api/machines/") ||
    url.pathname === "/api/tailscale/devices"
  ) {
    void admin(request, response, url).then((handled) => {
      if (!handled) proxy(request, response, localPort, request.url ?? "/")
    })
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
})
  .on("upgrade", (request, socket, head) => {
    const url = new URL(request.url ?? "/", "http://hub")
    if (url.pathname === "/api/browser/ws" && fakeBrowsers.has(agentOf(url))) {
      const agent = agentOf(url)
      browserSockets.handleUpgrade(request, socket, head, (websocket) => {
        console.log(`browser view open ${agent}`)
        if (!browserViews.has(agent)) browserViews.set(agent, new Set())
        browserViews.get(agent).add(websocket)
        websocket.on("message", (data) => {
          try {
            browserInput(agent, JSON.parse(String(data)))
          } catch {
            // Not JSON.
          }
        })
        websocket.on("close", () => {
          browserViews.get(agent)?.delete(websocket)
          console.log(`browser view closed ${agent}`)
        })
        showBrowser(agent)
      })
      return
    }
    if (url.pathname !== "/api/preview/tunnel") {
      // Other WebSockets (a real browser view, a terminal): to the Smith of
      // the machine, as bytes.
      const match = /^\/m\/([^/]+)(\/.*)$/.exec(url.pathname)
      const target = match ? remotes[match[1]] : localPort
      if (!target) {
        socket.destroy()
        return
      }
      const path = match ? match[2] + url.search : request.url
      const upstream = netConnect(target, "127.0.0.1", () => {
        const headers = Object.entries(request.headers)
          .map(
            ([name, value]) =>
              `${name}: ${name === "host" ? `127.0.0.1:${target}` : value}`
          )
          .join("\r\n")
        upstream.write(
          `${request.method} ${path} HTTP/1.1\r\n${headers}\r\n\r\n`
        )
        if (head?.length) upstream.write(head)
        socket.pipe(upstream).pipe(socket)
      })
      upstream.on("error", () => socket.destroy())
      socket.on("error", () => upstream.destroy())
      return
    }
    const target = Number(url.searchParams.get("port"))
    if (
      devRefuse ||
      target !== devPort ||
      url.searchParams.get("machine") !== "local"
    ) {
      socket.end(
        "HTTP/1.1 403 Forbidden\r\nContent-Length: 0\r\nConnection: close\r\n\r\n"
      )
      console.log(`tunnel refused port ${target}`)
      return
    }
    tunnelSockets.handleUpgrade(request, socket, head, (websocket) => {
      console.log(
        `tunnel open port ${target} origin=${request.headers.origin ?? "-"}`
      )
      const stream = createWebSocketStream(websocket)
      stream.on("error", () => stream.destroy())
      stream.once("close", () => console.log(`tunnel closed port ${target}`))
      devServer.emit("connection", stream)
    })
  })
  .listen(port, "127.0.0.1", () => {
    console.log(
      `Fake hub on http://127.0.0.1:${port}: local ${localPort}, m_fake01 ${remotePort}`
    )
  })
