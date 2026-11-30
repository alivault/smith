import assert from "node:assert/strict"
import { test } from "node:test"

import {
  commandReason,
  parseTailscaleStatus,
  probeSmith,
  sortDevices,
  TailscaleDevices,
  type SmithProber,
  type TailscaleDevice,
} from "../src/services/tailscale-devices.ts"

/** A trimmed `tailscale status --json` of Tailscale 1.90. */
const STATUS = {
  Version: "1.90.0",
  BackendState: "Running",
  Self: {
    ID: "nSelf",
    HostName: "MacBook Pro",
    DNSName: "macbook-pro.tail1234.ts.net.",
    OS: "macOS",
    TailscaleIPs: ["100.64.0.1", "fd7a:115c:a1e0::1"],
    Online: true,
    LastSeen: "0001-01-01T00:00:00Z",
  },
  Peer: {
    "nodekey:a": {
      ID: "nOasis",
      HostName: "oasis",
      DNSName: "oasis.tail1234.ts.net.",
      OS: "linux",
      TailscaleIPs: ["100.64.0.2"],
      Online: false,
      LastSeen: "2026-11-16T16:38:29.1Z",
    },
    "nodekey:b": {
      ID: "nAsahi",
      HostName: "asahi",
      DNSName: "asahi.tail1234.ts.net.",
      OS: "linux",
      TailscaleIPs: ["100.64.0.3"],
      Online: true,
      LastSeen: "0001-01-01T00:00:00Z",
    },
    "nodekey:c": {
      ID: "nPhone",
      HostName: "localhost",
      DNSName: "iphone182.tail1234.ts.net.",
      OS: "iOS",
      TailscaleIPs: ["100.64.0.4"],
      Online: true,
    },
    "nodekey:d": {
      ID: "nServer",
      HostName: "Server",
      DNSName: "server.tail1234.ts.net.",
      OS: "macOS",
      TailscaleIPs: ["100.64.0.5"],
      Online: true,
    },
    "nodekey:e": {
      ID: "nMullvad",
      HostName: "us-lax-wg-001",
      DNSName: "us-lax-wg-001.mullvad.ts.net.",
      OS: "linux",
      Online: true,
    },
  },
}

void test("parseTailscaleStatus reads self, online and offline peers", () => {
  const result = parseTailscaleStatus(JSON.stringify(STATUS))
  assert.equal(result.available, true)
  assert.deepEqual(result.self, {
    name: "macbook-pro",
    dnsName: "macbook-pro.tail1234.ts.net",
    os: "macOS",
    ips: ["100.64.0.1", "fd7a:115c:a1e0::1"],
    smith: null,
  })
  assert.deepEqual(
    result.devices.map((device) => device.id),
    ["nOasis", "nAsahi", "nPhone", "nServer"]
  )
  assert.deepEqual(result.devices[0], {
    id: "nOasis",
    name: "oasis",
    dnsName: "oasis.tail1234.ts.net",
    os: "linux",
    online: false,
    lastSeen: "2026-11-16T16:38:29.100Z",
    ips: ["100.64.0.2"],
    smith: null,
  })
  // An online device has no zero time.
  assert.equal(result.devices[1]!.lastSeen, undefined)
  // The name is the MagicDNS label, not the OS host name.
  assert.equal(result.devices[2]!.name, "iphone182")
})

void test("parseTailscaleStatus uses the host name without MagicDNS", () => {
  const result = parseTailscaleStatus(
    JSON.stringify({
      BackendState: "Running",
      Peer: { a: { ID: "n1", HostName: "box", DNSName: "", Online: true } },
    })
  )
  assert.equal(result.self, undefined)
  assert.equal(result.devices[0]!.name, "box")
  assert.equal(result.devices[0]!.dnsName, "")
  assert.deepEqual(result.devices[0]!.ips, [])
})

void test("parseTailscaleStatus reports Tailscale that cannot list devices", () => {
  for (const [state, reason] of [
    ["NeedsLogin", "Tailscale is logged out"],
    ["Stopped", "Tailscale is stopped"],
    ["NoState", "Tailscale is not running"],
    ["Starting", "Tailscale is not running"],
  ]) {
    assert.deepEqual(
      parseTailscaleStatus(JSON.stringify({ ...STATUS, BackendState: state })),
      { ok: true, available: false, reason, devices: [] }
    )
  }
  assert.equal(parseTailscaleStatus("not json").available, false)
})

void test("commandReason explains a failed tailscale command", () => {
  const missing = Object.assign(
    new Error("The tailscale command is not installed"),
    { code: "ENOENT" }
  )
  assert.equal(commandReason(missing), "Tailscale is not installed")
  assert.equal(
    commandReason(
      new Error(
        "failed to connect to local Tailscale service; is Tailscale running?"
      )
    ),
    "Tailscale is not running"
  )
  assert.equal(
    commandReason(new Error("Logged out.")),
    "Tailscale is logged out"
  )
})

void test("sortDevices puts Smith first, then online, then names", () => {
  const device = (
    name: string,
    online: boolean,
    smith = false
  ): TailscaleDevice => ({
    id: name,
    name,
    dnsName: `${name}.ts.net`,
    os: "linux",
    online,
    ips: [],
    smith: smith ? { url: `https://${name}.ts.net` } : null,
  })
  const sorted = sortDevices([
    device("zeta", false),
    device("Beta", true),
    device("alpha", true),
    device("omega", true, true),
    device("delta", false),
  ])
  assert.deepEqual(
    sorted.map((entry) => entry.name),
    ["omega", "alpha", "Beta", "delta", "zeta"]
  )
})

void test("probeSmith asks online devices and self, at most N at a time", async () => {
  const asked: string[] = []
  let running = 0
  let most = 0
  const probe: SmithProber = async (url) => {
    asked.push(url)
    running++
    most = Math.max(most, running)
    await new Promise((resolve) => setTimeout(resolve, 5))
    running--
    if (url === "https://server.tail1234.ts.net")
      return { url, version: "1.2.3" }
    if (url === "https://macbook-pro.tail1234.ts.net") return { url }
    if (url === "https://asahi.tail1234.ts.net") throw new Error("boom")
    return null
  }
  const result = await probeSmith(
    parseTailscaleStatus(JSON.stringify(STATUS)),
    probe,
    2
  )
  assert.deepEqual(asked.sort(), [
    "https://asahi.tail1234.ts.net",
    "https://iphone182.tail1234.ts.net",
    "https://macbook-pro.tail1234.ts.net",
    "https://server.tail1234.ts.net",
  ])
  assert.ok(most <= 2)
  assert.deepEqual(result.self?.smith, {
    url: "https://macbook-pro.tail1234.ts.net",
  })
  assert.deepEqual(
    result.devices.map((device) => [device.name, device.smith?.version]),
    [
      ["server", "1.2.3"],
      ["asahi", undefined],
      ["iphone182", undefined],
      ["oasis", undefined],
    ]
  )
  assert.equal(result.devices[1]!.smith, null)
})

void test("TailscaleDevices caches for 30 s and shares one run", async () => {
  let runs = 0
  let now = 1_000
  const devices = new TailscaleDevices({
    run: async (args, options) => {
      runs++
      assert.deepEqual(args, ["status", "--json"])
      assert.equal(options?.timeoutMs, 5_000)
      return JSON.stringify(STATUS)
    },
    probe: async () => null,
    now: () => now,
  })
  const [a, b] = await Promise.all([devices.list(), devices.list()])
  assert.equal(runs, 1)
  assert.equal(a, b)
  now += 29_000
  await devices.list()
  assert.equal(runs, 1)
  now += 2_000
  await devices.list()
  assert.equal(runs, 2)
})

void test("TailscaleDevices reports a missing tailscale command", async () => {
  const devices = new TailscaleDevices({
    run: () =>
      Promise.reject(
        Object.assign(new Error("The tailscale command is not installed"), {
          code: "ENOENT",
        })
      ),
    probe: () => assert.fail("no probe without Tailscale"),
  })
  assert.deepEqual(await devices.list(), {
    ok: true,
    available: false,
    reason: "Tailscale is not installed",
    devices: [],
  })
})
