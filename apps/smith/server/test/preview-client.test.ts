import assert from "node:assert/strict"
import type { IncomingHttpHeaders } from "node:http"
import { test } from "node:test"

import type { MachineInfo, MachineManager } from "../src/machines/manager.ts"
import {
  matchMachine,
  parseWhois,
  PreviewClients,
  targetHost,
  type MachineFacts,
} from "../src/services/preview-client.ts"
import { PREVIEW_REVERSE_FEATURE } from "../src/services/preview-reverse.ts"
import { clientIp } from "../src/services/same-device.ts"

/** `tailscale whois --json 100.101.102.103`, shortened. */
const WHOIS = JSON.stringify({
  Node: {
    ID: 123,
    StableID: "nABC",
    Name: "macbook-air.tail1234.ts.net.",
    ComputedName: "macbook-air",
    Addresses: ["100.101.102.103/32", "fd7a:115c:a1e0::abcd/128"],
    Hostinfo: { Hostname: "Alis-MacBook-Air", OS: "macOS" },
  },
  UserProfile: { LoginName: "ali@github", DisplayName: "Ali" },
})

const DEVICE = parseWhois(WHOIS)!

void test("parseWhois reads the names and tailnet IPs", () => {
  assert.deepEqual(DEVICE, {
    name: "macbook-air",
    dnsName: "macbook-air.tail1234.ts.net",
    hostName: "Alis-MacBook-Air",
    ips: ["100.101.102.103", "fd7a:115c:a1e0::abcd"],
  })
  assert.equal(parseWhois("not json"), undefined)
  assert.equal(parseWhois("{}"), undefined)
  // Without ComputedName: the first label of the MagicDNS name.
  assert.equal(
    parseWhois(JSON.stringify({ Node: { Name: "oasis.tail1.ts.net." } }))?.name,
    "oasis"
  )
})

void test("targetHost removes the user, scheme, and port", () => {
  assert.equal(targetHost("ali@MacBook-Air"), "macbook-air")
  assert.equal(targetHost("ssh://ali@host.ts.net:2222"), "host.ts.net")
  assert.equal(targetHost("[fd7a::1]"), "fd7a::1")
  assert.equal(targetHost("100.1.2.3"), "100.1.2.3")
})

function facts(
  id: string,
  target: string,
  extra: Partial<MachineFacts> = {}
): MachineFacts {
  return { id, label: id.replace(/^m_/, ""), target, ...extra }
}

void test("matchMachine finds the machine of the browser's device", () => {
  const ip = "100.101.102.103"
  const oasis = facts("m_oasis", "ali@oasis")
  // The machine's own addresses.
  assert.equal(
    matchMachine(ip, undefined, [
      oasis,
      facts("m_air", "ali@air-alias", { ips: ["192.168.1.5", ip] }),
    ])?.id,
    "m_air"
  )
  // The MagicDNS name, short or full, as the SSH target.
  assert.equal(
    matchMachine(ip, DEVICE, [oasis, facts("m_air", "ali@macbook-air")])?.id,
    "m_air"
  )
  assert.equal(
    matchMachine(ip, DEVICE, [
      oasis,
      facts("m_air", "ssh://ali@macbook-air.tail1234.ts.net:22"),
    ])?.id,
    "m_air"
  )
  // A tailnet IP as the target.
  assert.equal(
    matchMachine(ip, DEVICE, [facts("m_air", "ali@fd7a:115c:a1e0::abcd")])?.id,
    "m_air"
  )
  // The addresses of the target's host (no Tailscale: a LAN address).
  assert.equal(
    matchMachine("192.168.1.20", undefined, [
      oasis,
      facts("m_air", "air.lan", { resolved: ["192.168.1.20"] }),
    ])?.id,
    "m_air"
  )
  // The machine's OS host name.
  assert.equal(
    matchMachine(ip, DEVICE, [
      facts("m_air", "ali@some-alias", { hostname: "Alis-MacBook-Air.local" }),
    ])?.id,
    "m_air"
  )
  // No match.
  assert.equal(matchMachine(ip, DEVICE, [oasis]), undefined)
  assert.equal(matchMachine("10.0.0.9", undefined, [oasis]), undefined)
})

void test("clientIp reads the peer, or the Tailscale Serve client", () => {
  assert.equal(clientIp("::ffff:100.1.2.3", {}), "100.1.2.3")
  assert.equal(clientIp("127.0.0.1", {}), undefined)
  const serve: IncomingHttpHeaders = {
    "x-forwarded-for": "100.101.102.103",
    "tailscale-user-login": "ali@github",
  }
  assert.equal(clientIp("127.0.0.1", serve), "100.101.102.103")
  // Only a loopback proxy may name the client.
  assert.equal(clientIp("100.9.9.9", serve), "100.9.9.9")
})

function request(peer: string, headers: IncomingHttpHeaders = {}) {
  return { headers, socket: { remoteAddress: peer } } as never
}

function machineInfo(
  id: string,
  target: string,
  extra: Partial<MachineInfo> = {}
): MachineInfo {
  return {
    id,
    label: id.replace(/^m_/, ""),
    target,
    dataDir: null,
    enabled: true,
    state: "online",
    since: 0,
    ...extra,
  }
}

void test("PreviewClients finds the machine, a candidate, or the hub, and caches", async () => {
  let whoisCalls = 0
  let infoCalls = 0
  let clock = 0
  const infos = [
    machineInfo("m_oasis", "ali@oasis", {
      features: [PREVIEW_REVERSE_FEATURE],
    }),
    machineInfo("m_air", "ali@air-alias", {
      features: [PREVIEW_REVERSE_FEATURE],
    }),
  ]
  const machines = {
    list: () => infos,
    get: (id: string) => ({
      request: async () => {
        infoCalls += 1
        return id === "m_air"
          ? { ok: true, ips: ["100.101.102.103"], hostname: "air" }
          : { ok: true, ips: ["100.64.0.9"], hostname: "oasis" }
      },
    }),
  } as unknown as MachineManager
  const clients = new PreviewClients({
    sameDevice: {
      check: async (value) =>
        value.socket.remoteAddress === "127.0.0.1" &&
        !value.headers["x-forwarded-for"],
    },
    machines,
    localLabel: () => "hub-mac",
    user: "ali",
    now: () => clock,
    lookup: async () => [],
    run: async (args) => {
      whoisCalls += 1
      assert.deepEqual(args.slice(0, 2), ["whois", "--json"])
      if (args[2] === "100.101.102.103") return WHOIS
      if (args[2] === "100.70.0.4")
        return JSON.stringify({
          Node: {
            Name: "ipad.tail1234.ts.net.",
            Addresses: ["100.70.0.4/32"],
          },
        })
      throw new Error("no such peer")
    },
  })
  assert.deepEqual(await clients.find(request("127.0.0.1")), {
    machineId: "local",
    machineLabel: "hub-mac",
  })
  // Over Tailscale Serve: the forwarded client.
  assert.deepEqual(
    await clients.find(
      request("127.0.0.1", { "x-forwarded-for": "100.101.102.103" })
    ),
    { machineId: "m_air", machineLabel: "air" }
  )
  assert.equal(whoisCalls, 1)
  assert.equal(infoCalls, 2)
  // Cached for a minute.
  await clients.find(request("100.101.102.103"))
  assert.equal(whoisCalls, 1)
  clock += 61_000
  await clients.find(request("100.101.102.103"))
  assert.equal(whoisCalls, 2)
  assert.equal(infoCalls, 2)
  // A tailnet device that is not a machine: a candidate.
  assert.deepEqual(await clients.find(request("100.70.0.4")), {
    candidate: { host: "ipad", user: "ali" },
  })
  // Not on the tailnet, and no machine: nothing.
  assert.deepEqual(await clients.find(request("192.168.1.77")), {})
})
