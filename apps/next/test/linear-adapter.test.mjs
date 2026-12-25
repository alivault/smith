// No live authentication, listeners or requests: both HTTP boundaries and
// the browser are replaced, and all account data lives in temporary fixtures.
import assert from "node:assert/strict"
import { createHash, createHmac } from "node:crypto"
import { EventEmitter } from "node:events"
import {
  chmodSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import test from "node:test"
import { createLinear, linear } from "../lib/linear/index.mjs"
import { parseMappings } from "../lib/linear/store.mjs"
import { verifyWebhook, parseSessionEvent } from "../lib/linear/webhook.mjs"

const settings = {
  clientId: "example",
  clientSecret: "mock-client-secret",
  webhookSecret: "mock-signature-key",
  webhookPort: 4311,
  mappings: [
    { kind: "team", id: "team", workspace: "first" },
    { kind: "project", id: "project", workspace: "second" },
  ],
}
const identity = { organizationId: "org", appUserId: "bot" }
const event = {
  type: "AgentSessionEvent",
  action: "created",
  agentSession: {
    id: "session",
    issueId: "issue",
    comment: { body: "request" },
  },
  ...identity,
}
const sign = (raw) =>
  createHmac("sha256", settings.webhookSecret).update(raw).digest("hex")
const response = (value, status = 200) =>
  new Response(JSON.stringify(value), { status })
function fixture(t) {
  const dir = mkdtempSync(join(tmpdir(), "smith-linear-test-"))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const config = join(dir, "smith-linear.json"),
    account = join(dir, "smith-linear-account.json")
  writeFileSync(join(dir, ".smith-next"), "alivault.smith\n")
  const configure = (value) =>
    writeFileSync(config, JSON.stringify(value), { mode: 0o600 })
  configure(settings)
  const servers = [],
    requests = []
  let reply = () => {
    throw new Error("Unexpected mock request")
  }
  const options = {
    makeServer(_, handler) {
      const server = new EventEmitter()
      servers.push(server)
      server.setTimeout = () => {}
      server.listen = (port, host, ready) => {
        server.port = port || 12345
        server.host = host
        ready()
      }
      server.address = () => ({ port: server.port })
      server.close = (done) => {
        server.closed = true
        done()
      }
      server.closeAllConnections = () => {}
      server.send = (url, method = "GET", body, headers = {}) => {
        const req = Object.assign(new EventEmitter(), {
          method,
          url,
          headers: { host: `127.0.0.1:${server.port}`, ...headers },
        })
        const res = new EventEmitter()
        res.writeHead = (status, headers) => {
          res.status = status
          res.headers = headers
        }
        res.end = (message) => {
          res.message = message
          res.emit("finish")
        }
        handler(req, res)
        if (body) req.emit("data", body)
        req.emit("end")
        return res
      }
      return server
    },
    open(url) {
      const server = servers.at(-1)
      assert.equal(url, `http://127.0.0.1:${server.port}/linear/start`)
      const begin = server.send("/linear/start")
      const target = new URL(begin.headers.Location)
      const query = target.searchParams
      assert.equal(target.origin, "https://linear.app")
      assert.equal(query.get("actor"), "app")
      assert.equal(
        query.get("redirect_uri"),
        `http://127.0.0.1:${server.port}/linear/callback`
      )
      assert.ok(!target.href.includes(settings.clientSecret))
      server.challenge = query.get("code_challenge")
      const callback = `/linear/callback?code=example-code&state=${query.get("state")}`
      assert.equal(server.send(callback + "x").status, 400)
      assert.equal(
        server.send(callback, "GET", null, { host: "example.org" }).status,
        404
      )
      assert.equal(server.send(callback).status, 200)
      assert.equal(server.send(callback).status, 404)
    },
    async fetch(url, init) {
      const path = new URL(url).pathname
      assert.equal(new URL(url).origin, "https://api.linear.app")
      assert.equal(init.redirect, "error")
      assert.equal(init.method, "POST")
      const body =
        path === "/graphql"
          ? JSON.parse(init.body)
          : Object.fromEntries(new URLSearchParams(init.body))
      requests.push({ path, body })
      if (body.grant_type === "authorization_code") {
        assert.equal(
          createHash("sha256").update(body.code_verifier).digest("base64url"),
          servers.at(-1).challenge
        )
        return response({
          access_token: "mock-access",
          refresh_token: "mock-refresh",
        })
      }
      if (body.query?.includes("SmithWorkspace"))
        return response({
          data: { viewer: { id: "bot" }, organization: { id: "org" } },
        })
      return reply(path, body, init)
    },
  }
  return {
    dir,
    config,
    account,
    configure,
    servers,
    requests,
    options,
    service: createLinear(dir, options),
    answer: (fn) => {
      reply = fn
    },
  }
}

test("no implicit login, redacted local status, PKCE callback, pinned config and logout", async (t) => {
  const { service, requests, servers, account, answer } = fixture(t)
  assert.equal(service.status().connected, false)
  assert.deepEqual(requests, [])
  assert.deepEqual(servers, [])
  await assert.rejects(service.listen(() => {}))
  await service.login()
  assert.equal(servers[0].host, "127.0.0.1")
  assert.equal(servers[0].closed, true)
  assert.equal(statSync(account).mode & 0o777, 0o600)
  const install = service.installation()
  assert.ok(install)
  const status = service.status()
  assert.deepEqual(status, {
    connected: true,
    ...identity,
    webhookPort: 4311,
    mappings: settings.mappings,
  })
  assert.ok(!JSON.stringify(status).includes(install))
  assert.equal(
    service.workspaceFor({ team: { id: "team" }, project: { id: "project" } }),
    "second"
  )
  assert.equal(service.workspaceFor({ team: { id: "team" } }), "first")
  assert.equal(service.workspaceFor({ cwd: "/tmp" }), undefined)
  answer(() => {
    throw new Error("private error")
  })
  assert.equal(await service.logout(), false)
  assert.equal(service.installation(), undefined)
  assert.equal(service.status().connected, false)
  assert.throws(() => readFileSync(account))
  assert.equal(requests.at(-1).path, "/oauth/revoke")
})
test("credentials never accepted as flags; reject links, loose permissions and path mappings", async (t) => {
  const { service, config, dir } = fixture(t)
  await assert.rejects(
    linear(["login", "--client-secret=mock-secret", "--dir", dir]),
    (error) => !error.message.includes("mock-secret")
  )
  assert.throws(() =>
    parseMappings([{ kind: "team", id: "t", workspace: "../x" }])
  )
  assert.throws(() =>
    parseMappings([settings.mappings[0], settings.mappings[0]])
  )
  chmodSync(config, 0o644)
  assert.throws(() => service.status())
  rmSync(config)
  symlinkSync(join(dir, ".smith-next"), config)
  assert.throws(() => service.status())
})
test("login timeout shuts down callback; webhook requires explicit port", async (t) => {
  const { options, servers, service, configure } = fixture(t)
  options.open = () => {}
  options.timeout = 5
  await assert.rejects(service.login(), /timed out/)
  assert.ok(servers[0].closed)
  configure({ ...settings, webhookPort: undefined })
  await assert.rejects(service.listen(() => {}))
  assert.equal(servers.length, 1)
})
test("parallel issue reads refresh once; only requested issue fields returned; never retry uncertain activity", async (t) => {
  const { service, answer } = fixture(t)
  await service.login()
  let refreshes = 0,
    posts = 0
  answer((path, body, init) => {
    if (path === "/oauth/token") {
      refreshes++
      return response({ access_token: "rotated" })
    }
    if (body.query.includes("SmithActivity")) {
      posts++
      assert.deepEqual(body.variables.input, {
        agentSessionId: "session",
        content: { type: "response", body: "answer" },
      })
      return response({ errors: [{ message: "mock-secret" }] }, 401)
    }
    if (init.headers.authorization !== "Bearer rotated")
      return response({}, 401)
    return response({
      data: {
        issue: {
          id: "issue",
          identifier: "T-1",
          team: { id: "team", cwd: "not forwarded" },
          project: { id: "project" },
          title: "Example",
          url: "https://other.test",
          comments: { nodes: [{ body: "note", user: { name: "user" } }] },
        },
      },
    })
  })
  const install = service.installation()
  const [issue] = await Promise.all([
    service.issue("issue"),
    service.issue("T-1"),
  ])
  assert.equal(refreshes, 1)
  assert.equal(service.installation(), install)
  assert.equal(issue.comments[0].author, "user")
  assert.equal(issue.url, "")
  assert.ok(!("cwd" in issue.team))
  await assert.rejects(
    service.activity("session", {
      type: "response",
      body: "answer",
      ignored: "extra",
    }),
    (error) => !error.message.includes("mock-secret")
  )
  assert.equal(posts, 1)
  assert.equal(refreshes, 1)
})
test("signed raw body freshness, tenant identity and input bounds", () => {
  const now = 12345678,
    raw = Buffer.from(JSON.stringify({ ...event, webhookTimestamp: now }))
  assert.ok(verifyWebhook(raw, sign(raw), settings.webhookSecret, now))
  for (const when of [now + 60001, now - 60001])
    assert.equal(
      verifyWebhook(raw, sign(raw), settings.webhookSecret, when),
      undefined
    )
  assert.equal(
    verifyWebhook(raw, sign(raw) + "0", settings.webhookSecret, now),
    undefined
  )
  for (const invalid of [
    { organizationId: "other" },
    { appUserId: "other" },
    { agentSession: { ...event.agentSession, organizationId: "other" } },
    { agentActivity: { signal: "other" } },
    { agentActivity: { body: "x".repeat(16001) } },
  ])
    assert.equal(
      parseSessionEvent({ ...event, ...invalid }, identity),
      undefined
    )
})
test("only signed agent events queued; immediate response, replay guard, invalidation on config change", async (t) => {
  const { service, servers, configure } = fixture(t)
  await service.login()
  const queued = [],
    approval = Promise.withResolvers()
  let stopped = false
  const listener = await service.listen(
    (e) => {
      queued.push(e)
      return approval.promise
    },
    () => {
      stopped = true
    }
  )
  const server = servers.at(-1)
  assert.equal(server.host, "127.0.0.1")
  assert.equal(listener.port, 4311)
  const raw = Buffer.from(
    JSON.stringify({ ...event, webhookTimestamp: Date.now(), cwd: "/private" })
  )
  const post = (body, signature) =>
    server.send("/linear/webhook", "POST", body, {
      "linear-signature": signature,
    }).status
  assert.equal(server.send("/linear/callback").status, 404)
  assert.equal(post(raw, "invalid"), 401)
  assert.equal(post(Buffer.alloc(2097153), sign(raw)), 413)
  assert.equal(post(raw, sign(raw)), 200)
  assert.equal(post(raw, sign(raw)), 200)
  assert.equal(queued.length, 1)
  assert.equal(queued[0].sessionId, "session")
  assert.ok(!("cwd" in queued[0]))
  configure({ ...settings, mappings: [] })
  assert.equal(listener.active(), false)
  approval.resolve()
  await listener.close()
  assert.ok(stopped)
  assert.ok(server.closed)
})

test("listener stops on logout, replacement identity or unsafe file permissions", async (t) => {
  for (const reason of ["logout", "identity", "permissions"]) {
    const { service, account, answer } = fixture(t)
    await service.login()
    let stopped = 0
    const listener = await service.listen(
      () => assert.fail("no deliveries expected"),
      () => stopped++
    )
    assert.equal(listener.active(), true)
    if (reason === "logout") {
      answer(() => response({}))
      assert.equal(await service.logout(), true)
    } else if (reason === "identity") {
      const mock = JSON.parse(readFileSync(account, "utf8"))
      writeFileSync(
        account,
        JSON.stringify({ ...mock, organizationId: "another" })
      )
    } else chmodSync(account, 0o644)
    assert.equal(listener.active(), false)
    assert.equal(listener.active(), false)
    await listener.close()
    assert.equal(stopped, 1)
  }
})
