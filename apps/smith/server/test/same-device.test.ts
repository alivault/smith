import assert from "node:assert/strict"
import { createServer, type IncomingHttpHeaders } from "node:http"
import type { AddressInfo } from "node:net"
import { test } from "node:test"

import {
  isLoopbackIp,
  isSameDevice,
  normalizeIp,
  parseTailscaleIps,
  SameDevice,
} from "../src/services/same-device.ts"

const SELF = ["100.64.0.1", "fd7a:115c:a1e0::1"]

/** Self IPs that count their calls. */
function selfIps(ips: readonly string[] = SELF) {
  const calls = { count: 0 }
  return {
    calls,
    get: async () => {
      calls.count++
      return ips
    },
  }
}

/** The headers that Tailscale Serve adds for a client. */
function serveHeaders(client: string): IncomingHttpHeaders {
  return {
    host: "macbook-pro.tail1234.ts.net",
    "x-forwarded-for": client,
    "x-forwarded-proto": "https",
    "x-forwarded-host": "macbook-pro.tail1234.ts.net",
    "tailscale-user-login": "ali@example.com",
    "tailscale-user-name": "Ali",
  }
}

void test("normalizeIp removes the IPv4-mapped prefix, brackets, and zones", () => {
  assert.equal(normalizeIp("::ffff:127.0.0.1"), "127.0.0.1")
  assert.equal(normalizeIp("[FD7A:115C:A1E0::1]"), "fd7a:115c:a1e0::1")
  assert.equal(normalizeIp("fe80::1%en0"), "fe80::1")
  assert.equal(isLoopbackIp("::ffff:127.0.0.1"), true)
  assert.equal(isLoopbackIp("127.1.2.3"), true)
  assert.equal(isLoopbackIp("::1"), true)
  assert.equal(isLoopbackIp("100.64.0.1"), false)
  assert.equal(isLoopbackIp(undefined), false)
})

void test("a loopback peer without forwarded headers is this device", async () => {
  const ips = selfIps()
  assert.equal(
    await isSameDevice("127.0.0.1", { host: "localhost:3141" }, ips.get),
    true
  )
  assert.equal(await isSameDevice("::1", {}, ips.get), true)
  assert.equal(ips.calls.count, 0, "no tailscale run for a plain loopback")
})

void test("Tailscale Serve with this device's tailnet IP is this device", async () => {
  const ips = selfIps()
  assert.equal(
    await isSameDevice("127.0.0.1", serveHeaders("100.64.0.1"), ips.get),
    true
  )
  assert.equal(
    await isSameDevice(
      "::ffff:127.0.0.1",
      serveHeaders("fd7a:115c:a1e0::1"),
      ips.get
    ),
    true
  )
})

void test("Tailscale Serve with another device's tailnet IP is not this device", async () => {
  const ips = selfIps()
  assert.equal(
    await isSameDevice("127.0.0.1", serveHeaders("100.64.0.2"), ips.get),
    false
  )
  // The client added its own header; Serve appends the real client last.
  assert.equal(
    await isSameDevice(
      "127.0.0.1",
      serveHeaders("100.64.0.1, 100.64.0.2"),
      ips.get
    ),
    false
  )
})

void test("a loopback peer with Tailscale headers but no client IP is not this device", async () => {
  const headers = serveHeaders("100.64.0.1")
  delete headers["x-forwarded-for"]
  assert.equal(await isSameDevice("127.0.0.1", headers, selfIps().get), false)
})

void test("a peer that is not loopback cannot claim this device with a header", async () => {
  const ips = selfIps()
  assert.equal(
    await isSameDevice("100.64.0.2", serveHeaders("100.64.0.1"), ips.get),
    false
  )
  assert.equal(
    await isSameDevice(
      "192.168.1.20",
      { "x-forwarded-for": "127.0.0.1" },
      ips.get
    ),
    false
  )
  // The peer's own address is this device's tailnet IP: direct tailnet access.
  assert.equal(await isSameDevice("100.64.0.1", {}, ips.get), true)
})

void test("without Tailscale, only loopback clients are this device", async () => {
  const device = new SameDevice({
    interfaces: () => [],
    run: async () => {
      const error = new Error(
        "The tailscale command is not installed"
      ) as NodeJS.ErrnoException
      error.code = "ENOENT"
      throw error
    },
  })
  const request = (remoteAddress: string, headers: IncomingHttpHeaders) => ({
    socket: { remoteAddress } as never,
    headers,
  })
  assert.deepEqual(await device.selfIps(), [])
  assert.equal(await device.check(request("127.0.0.1", {})), true)
  assert.equal(
    await device.check(request("127.0.0.1", serveHeaders("100.64.0.1"))),
    false
  )
  assert.equal(await device.check(request("100.64.0.1", {})), false)
})

void test("SameDevice runs tailscale ip and caches the answer", async () => {
  let runs = 0
  let now = 0
  const device = new SameDevice({
    run: async (args) => {
      runs++
      assert.deepEqual(args, ["ip"])
      return "100.64.0.1\nfd7a:115c:a1e0::1\n"
    },
    interfaces: () => [],
    now: () => now,
  })
  const request = {
    socket: { remoteAddress: "127.0.0.1" } as never,
    headers: serveHeaders("100.64.0.1"),
  }
  assert.equal(await device.check(request), true)
  assert.equal(await device.check(request), true)
  assert.equal(runs, 1)
  now += 61_000
  assert.equal(await device.check(request), true)
  assert.equal(runs, 2)
})

void test("parseTailscaleIps keeps only addresses", () => {
  assert.deepEqual(
    parseTailscaleIps("100.64.0.1\nFD7A:115C:A1E0::1\n\nwarning: x\n"),
    ["100.64.0.1", "fd7a:115c:a1e0::1"]
  )
})

void test("SameDevice reads the peer of a real connection", async () => {
  const device = new SameDevice({
    run: async () => "100.64.0.1\n",
    interfaces: () => [],
  })
  const server = createServer((request, response) => {
    void device.check(request).then((same) => {
      response.end(JSON.stringify({ same }))
    })
  })
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve))
  const { port } = server.address() as AddressInfo
  const ask = async (headers: Record<string, string>) =>
    (
      (await (
        await fetch(`http://127.0.0.1:${port}/`, { headers })
      ).json()) as { same: boolean }
    ).same
  try {
    assert.equal(await ask({}), true)
    assert.equal(await ask({ "x-forwarded-for": "100.64.0.1" }), true)
    assert.equal(await ask({ "x-forwarded-for": "100.64.0.9" }), false)
  } finally {
    server.close()
  }
})

void test("SameDevice counts the addresses of this machine's interfaces", async () => {
  const device = new SameDevice({
    run: async () => {
      throw new Error("Tailscale is not running")
    },
    interfaces: () => ["192.168.1.92"],
  })
  const request = (remoteAddress: string) => ({
    socket: { remoteAddress } as never,
    headers: {},
  })
  assert.deepEqual(await device.selfIps(), ["192.168.1.92"])
  assert.equal(await device.check(request("::ffff:192.168.1.92")), true)
  assert.equal(await device.check(request("192.168.1.20")), false)
})
