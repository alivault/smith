/**
 * The Linear integration against a fake Linear: the mappings, the OAuth
 * install as the app user, token refresh, issue queries, and Start agent.
 */
import assert from "node:assert/strict"
import { readFile, stat } from "node:fs/promises"
import { join } from "node:path"
import { after, before, test } from "node:test"

import type { AgentBackend, SpawnInput } from "../src/control/agent-route.ts"
import { LinearIntegration } from "../src/services/linear-routes.ts"
import { authorizeUrl } from "../src/services/linear-api.ts"
import { issueRef } from "../src/services/linear.ts"
import {
  mappingFor,
  parseMappings,
  type LinearMapping,
} from "../src/services/linear-store.ts"
import {
  APP_USER,
  ME,
  ORG,
  startFakeLinear,
  type FakeLinear,
} from "./fixtures/fake-linear.ts"
import { tempDir } from "./support.ts"

let fake: FakeLinear

before(async () => {
  fake = await startFakeLinear()
  process.env.SMITH_LINEAR_API_URL = fake.url
  process.env.SMITH_LINEAR_APP_URL = fake.url
})

after(async () => {
  await fake.close()
})

/** A backend that records spawns and never runs a model. */
function fakeBackend() {
  const spawns: SpawnInput[] = []
  const backend = {
    spawns,
    async spawn(input: SpawnInput) {
      spawns.push(input)
      return {
        agentId: "s7",
        title: input.name ?? "",
        cwd: input.cwd ?? "",
        busy: true,
        needsInput: false,
        request: `spawn:hub:${input.requestId}`,
      }
    },
  }
  return backend as unknown as AgentBackend & { spawns: SpawnInput[] }
}

async function connected(backend = fakeBackend()) {
  const dir = await tempDir("smith-linear-")
  const linear = new LinearIntegration({
    file: join(dir, "linear.json"),
    backendFor: () => backend,
    publicUrl: () => "",
    tailscale: async () =>
      JSON.stringify({ Self: { DNSName: "hub.tail1.ts.net." } }),
  })
  linear.updateSettings({ clientId: "client-1", clientSecret: "secret-1" })
  const { url } = linear.connect("https://hub.tail1.ts.net")
  const answer = await fetch(url, { redirect: "manual" })
  const location = new URL(answer.headers.get("location") ?? "")
  await linear.finish(
    location.searchParams.get("code") ?? "",
    location.searchParams.get("state") ?? ""
  )
  return { linear, dir, backend }
}

void test("an issue uses its project's mapping, else its team's", () => {
  const mappings: LinearMapping[] = [
    {
      kind: "team",
      id: "team-eng",
      name: "ENG",
      machineId: "local",
      cwd: "/a",
    },
    {
      kind: "project",
      id: "proj-1",
      name: "P",
      machineId: "m_box1",
      cwd: "/b",
    },
  ]
  assert.equal(
    mappingFor(mappings, {
      team: { id: "team-eng" },
      project: { id: "proj-1" },
    })?.cwd,
    "/b"
  )
  assert.equal(
    mappingFor(mappings, { team: { id: "team-eng" }, project: { id: "other" } })
      ?.cwd,
    "/a"
  )
  assert.equal(mappingFor(mappings, { team: { id: "team-des" } }), undefined)
  assert.throws(
    () => parseMappings([{ kind: "team", id: "t", cwd: "relative" }]),
    /absolute path/
  )
  assert.throws(
    () => parseMappings([{ kind: "org", id: "t", cwd: "/x" }]),
    /kind/
  )
  assert.deepEqual(
    parseMappings([
      { kind: "team", id: "t", cwd: "/x", name: "T" },
      { kind: "team", id: "t", cwd: "/y" },
    ]),
    [{ kind: "team", id: "t", name: "T", machineId: "local", cwd: "/x" }]
  )
})

void test("issue refs come from identifiers and Linear URLs", () => {
  assert.equal(issueRef("eng-12"), "ENG-12")
  assert.equal(
    issueRef("https://linear.app/acme/issue/ENG-12/checkout-button"),
    "ENG-12"
  )
  assert.throws(() => issueRef("12"), /issue ID/)
})

void test("the install asks for the app actor and stores the tokens on the hub only", async () => {
  const url = new URL(
    authorizeUrl({ clientId: "c", redirectUrl: "https://h/cb", state: "s" })
  )
  assert.equal(url.searchParams.get("actor"), "app")
  assert.equal(
    url.searchParams.get("scope"),
    "read,write,app:assignable,app:mentionable"
  )
  const { linear, dir } = await connected()
  const status = await linear.status("https://hub.tail1.ts.net")
  assert.equal(status.connected, true)
  assert.deepEqual(status.workspace, ORG)
  assert.equal(status.appUser?.id, APP_USER.id)
  assert.equal(
    status.redirectUrl,
    "https://hub.tail1.ts.net/api/linear/oauth/callback"
  )
  assert.equal(
    status.webhook.url,
    "https://hub.tail1.ts.net:8443/linear/webhook"
  )
  assert.equal(
    status.webhook.funnelCommand,
    "tailscale funnel --bg --https=8443 http://127.0.0.1:3151"
  )
  // No secret or token in the status for the web.
  const text = JSON.stringify(status)
  assert.ok(!text.includes("secret-1"))
  assert.ok(!text.includes("access-"))
  const file = join(dir, "linear.json")
  assert.equal((await stat(file)).mode & 0o777, 0o600)
  assert.match(await readFile(file, "utf8"), /"accessToken": "access-/)
  // A state works one time.
  await assert.rejects(linear.finish("fake-code", "unknown"), /old or unknown/)
})

void test("an access token that ends or is refused is refreshed", async () => {
  const { linear } = await connected()
  const first = linear.store.data.tokens!.accessToken
  // It ends soon: the next request refreshes it first.
  linear.store.update({
    tokens: { ...linear.store.data.tokens!, expiresAt: Date.now() + 1000 },
  })
  await linear.service.workspace()
  const second = linear.store.data.tokens!.accessToken
  assert.notEqual(second, first)
  // Linear refuses it before its end: refresh one time and try again.
  fake.tokens.delete(second)
  await linear.service.workspace()
  assert.notEqual(linear.store.data.tokens!.accessToken, second)
  await linear.disconnect()
  assert.equal(linear.store.connected, false)
})

void test("My issues are the user's and Smith's, with filters", async () => {
  const { linear } = await connected()
  linear.updateSettings({ me: { id: ME.id, name: ME.name } })
  const mine = await linear.service.listIssues({
    meId: ME.id,
    appUserId: APP_USER.id,
  })
  assert.ok(mine.length >= 4)
  assert.ok(
    mine.every(
      (issue) =>
        issue.assignee?.id === ME.id || issue.delegate?.id === APP_USER.id
    )
  )
  assert.ok(!mine.some((issue) => issue.identifier === "ENG-21"))
  const delegated = await linear.service.listIssues({
    scope: "delegated",
    meId: ME.id,
    appUserId: APP_USER.id,
  })
  assert.deepEqual(
    delegated.map((issue) => issue.identifier),
    ["ENG-15"]
  )
  const open = await linear.service.listIssues({
    meId: ME.id,
    stateType: "open",
    teamId: "team-eng",
    search: "checkout",
  })
  assert.deepEqual(
    open.map((issue) => issue.identifier),
    ["ENG-12"]
  )
  const issue = await linear.service.issue("ENG-12")
  assert.equal(issue.comments.length, 2)
  assert.equal(issue.comments[0]?.author, "sam")
  assert.deepEqual(await linear.service.teamKeys(), ["DES", "ENG"])
})

void test("Start agent uses the mapping, the branch, and the issue as the prompt", async () => {
  const backend = fakeBackend()
  const { linear } = await connected(backend)
  await assert.rejects(linear.startAgent("ENG-12"), /Settings → Linear/)
  linear.store.update({
    mappings: [
      {
        kind: "team",
        id: "team-eng",
        name: "ENG",
        machineId: "local",
        cwd: "/repo/eng",
      },
      {
        kind: "project",
        id: "proj-checkout",
        name: "Checkout",
        machineId: "m_box1",
        cwd: "/repo/checkout",
      },
    ],
  })
  const started = await linear.startAgent("ENG-12")
  assert.equal(started.machineId, "m_box1")
  assert.equal(started.agentId, "s7")
  const spawn = backend.spawns[0]!
  assert.equal(spawn.cwd, "/repo/checkout")
  assert.deepEqual(spawn.worktree, {
    branch: "ali/eng-12-checkout-button-does-nothing-i",
  })
  assert.equal(spawn.linearIssue?.identifier, "ENG-12")
  assert.match(spawn.goal, /Checkout button does nothing in Safari/)
  assert.match(spawn.goal, /Pay now/)
  assert.match(spawn.goal, /I can reproduce this on iOS too/)
  // DES has no mapping.
  await assert.rejects(linear.startAgent("DES-3"), /team Design/)
})
