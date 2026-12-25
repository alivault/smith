import assert from "node:assert/strict"
import { mkdtempSync, readFileSync, rmSync, statSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import test, { type TestContext } from "node:test"
import { WebSocket } from "ws"
import { ChromeHub } from "./hub.ts"
import { Pairings } from "./pairing.ts"

type Message = Record<string, any>
/** Keeps what comes, and answers the next message of a type. */
function talk(url: string, origin?: string) {
  const socket = new WebSocket(url, origin ? { origin } : {})
  const heard: Message[] = []
  const waiting: (() => void)[] = []
  socket.on("error", () => {})
  socket.on("message", (data) => {
    heard.push(JSON.parse(String(data)))
    for (const each of waiting.splice(0)) each()
  })
  const closed = new Promise<number>((resolve) =>
    socket.once("close", (code) => {
      resolve(code)
      for (const each of waiting.splice(0)) each()
    })
  )
  return {
    socket,
    closed,
    open: new Promise<boolean>((resolve) => {
      socket.once("open", () => resolve(true))
      socket.once("close", () => resolve(false))
    }),
    say: (message: Message) => socket.send(JSON.stringify(message)),
    async next(want: (message: Message) => unknown): Promise<Message> {
      for (;;) {
        const at = heard.findIndex(want)
        if (at >= 0) return heard.splice(at, 1)[0]!
        if (socket.readyState > 1) throw new Error("closed")
        await new Promise<void>((resolve) => waiting.push(resolve))
      }
    },
  }
}
const extension = `chrome-extension://${"abcdefghijklmnop".repeat(2)}`
async function setup(t: TestContext) {
  const dataDir = mkdtempSync(join(tmpdir(), "smith-hub-"))
  const hub = new ChromeHub({ dataDir, port: 0 })
  t.after(async () => {
    await hub.close()
    rmSync(dataDir, { recursive: true, force: true })
  })
  const port = await hub.start()
  const base = `ws://127.0.0.1:${port}`
  const chrome = async (hello: Message) => {
    const own = talk(`${base}/api/browser/extension`, extension)
    assert.ok(await own.open)
    own.say(hello)
    return own
  }
  const paired = async () => {
    const own = await chrome({
      type: "pair",
      code: hub.pairings.code().code,
      name: "Mine",
    })
    const { token } = await own.next(({ type }) => type === "paired")
    return { ...own, token }
  }
  const never = new AbortController().signal
  const ask = (session = "s", signal = never) =>
    hub.ask({ session, title: `Agent ${session}`, reason: "Why" }, signal)
  const asked = (own: Awaited<ReturnType<typeof chrome>>, title: string) =>
    own
      .next(
        ({ type, requests }) =>
          type === "requests" &&
          requests.some((each: Message) => each.title === title)
      )
      .then(({ requests }) =>
        requests.find((each: Message) => each.title === title)
      )
  return { hub, base, dataDir, chrome, paired, ask, asked }
}
const tab = { title: "My page", url: "https://example.org/a" }

test("a tab goes to the agent that asked, until either side is done", async (t) => {
  const { hub, paired, ask, asked } = await setup(t)
  const own = await paired()
  const wait = ask()
  const request = await asked(own, "Agent s")
  own.say({
    type: "share",
    shareId: "1",
    tab,
    target: { machineId: "local", conversationId: request.conversationId },
  })
  const { address, tab: got } = await wait
  assert.deepEqual(got, tab)
  await own.next(({ type }) => type === "bound")
  const agent = talk(address)
  assert.ok(await agent.open)
  agent.say({ id: 1, method: "Page.enable" })
  const sent = await own.next(({ type }) => type === "cdp")
  assert.deepEqual([sent.shareId, sent.message.method], ["1", "Page.enable"])
  own.say({ type: "cdp", shareId: "1", message: { id: 1, result: {} } })
  assert.deepEqual(await agent.next(() => true), { id: 1, result: {} })
  assert.equal(hub.status().shares[0]!.agent, "Agent s")
  // One process, one time.
  assert.equal(await talk(address).open, false)
  agent.socket.close()
  assert.match((await own.next(({ type }) => type === "ended")).reason, /done/)
  assert.deepEqual(hub.status().shares, [])

  // A tab offered to whoever asks next, then taken back.
  own.say({ type: "share", shareId: "2", tab, target: null })
  const next = talk((await ask("t")).address)
  assert.ok(await next.open)
  own.say({ type: "unshare", shareId: "2", reason: "" })
  await next.closed
})
test("only a paired Chrome extension on this device may join", async (t) => {
  const { hub, base, dataDir, chrome, paired } = await setup(t)
  const path = `${base}/api/browser/extension`
  for (const origin of ["https://example.org", "http://localhost:3143", "null"])
    assert.equal(await talk(path, origin).open, false, origin)
  assert.equal(await talk(`${base}/tab/${"a".repeat(43)}`).open, false)
  assert.equal(await talk(`${base}/`).open, false)
  const rebound = new WebSocket(path, {
    origin: extension,
    headers: { host: "evil.example" },
  })
  await new Promise((resolve) => rebound.once("error", resolve))

  const wrong = await chrome({ type: "hello", token: "nope" })
  await wrong.next(({ type }) => type === "refused")
  assert.equal(await wrong.closed, 4401)
  const early = await chrome({ type: "share", shareId: "1", tab, target: null })
  assert.equal(await early.closed, 4401)

  const own = await paired()
  const file = join(dataDir, "smith-chrome.json")
  assert.ok(!readFileSync(file, "utf8").includes(own.token))
  assert.equal(statSync(file).mode & 0o777, 0o600)
  const again = await chrome({ type: "hello", token: own.token, name: "Mine" })
  const { extensionId } = await again.next(({ type }) => type === "welcome")
  hub.remove(extensionId)
  assert.equal(await again.closed, 4401)
  const removed = await chrome({ type: "hello", token: own.token })
  assert.equal(await removed.closed, 4401)
})
test("an agent that stops waiting gets no tab, and an unused one ends", async (t) => {
  const { hub, paired, ask, asked } = await setup(t)
  const own = await paired()
  const stop = new AbortController()
  const wait = ask("s", stop.signal)
  const request = await asked(own, "Agent s")
  stop.abort(new Error("stopped"))
  await assert.rejects(wait, /stopped/)
  own.say({
    type: "share",
    shareId: "1",
    tab,
    target: { machineId: "local", conversationId: request.conversationId },
  })
  assert.match(
    (await own.next(({ type }) => type === "ended")).reason,
    /does not wait/
  )
  // The page's own Stop.
  own.say({ type: "share", shareId: "2", tab, target: null })
  const agent = talk((await ask("t")).address)
  await agent.open
  hub.stop(hub.status().shares[0]!.id, "Stopped in Smith")
  await agent.closed
  // Chrome is closed.
  own.say({ type: "share", shareId: "3", tab, target: null })
  const last = talk((await ask("u")).address)
  await last.open
  own.socket.terminate()
  await last.closed
  assert.deepEqual(hub.status().shares, [])
})
test("a code works once, for ten minutes, for five tries", (t) => {
  const dir = mkdtempSync(join(tmpdir(), "smith-pair-"))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  let now = 1000
  const pairings = new Pairings(dir, () => now)
  const { code } = pairings.code()
  assert.match(code, /^[A-HJKMNP-Z2-9]{8}$/)
  const typed = `${code.slice(0, 4).toLowerCase()}-${code.slice(4)} `
  const { token } = pairings.pair(typed, " My\u202e Chrome ")
  assert.equal(pairings.list()[0]!.name, "My Chrome")
  assert.throws(() => pairings.pair(code, ""), /expired/)
  assert.ok(new Pairings(dir).verify(token, ""))
  assert.equal(pairings.verify("", ""), undefined)
  const late = pairings.code().code
  now += 10 * 60_000 + 1
  assert.throws(() => pairings.pair(late, ""), /expired/)
  const tried = pairings.code().code
  for (let i = 0; i < 5; i++)
    assert.throws(() => pairings.pair("WRONG234", ""), /not correct/)
  assert.throws(() => pairings.pair(tried, ""), /expired/)
})

test("remote sharing requires the same device, live request and one-use reply", async (t) => {
  const { hub, paired, ask, asked } = await setup(t)
  const chrome = await paired()
  const { extensionId } = await chrome.next((m) => m.type === "welcome")
  chrome.say({ type: "remote-tabs-status", enabled: true })
  chrome.say({ type: "ping" })
  await chrome.next((m) => m.type === "pong")
  const wait = ask()
  const request = await asked(chrome, "Agent s")
  const target = {
    extension: extensionId,
    number: request.conversationId,
    at: request.at,
  }
  const list = { ...target, action: "list" } as const
  assert.throws(
    () => hub.remote({ ...list, at: list.at + 1 }, "phone"),
    /no longer/
  )
  const next = () => chrome.next((m) => m.type === "remote-tabs")
  const listing = hub.remote(list, "phone")
  const first = await next()
  assert.ok(!JSON.stringify(hub.status()).includes("deviceKey"))
  chrome.say({
    type: "remote-tabs-result",
    id: first.id,
    tabs: [{ id: "tab", title: "Page", origin: "https://example.org/private" }],
  })
  await assert.rejects(listing, /invalid tab/)
  const other = hub.remote(list, "computer")
  const second = await next()
  assert.notEqual(first.token, second.token)
  chrome.say({
    type: "remote-tabs-result",
    id: second.id,
    error: "do not echo",
  })
  await assert.rejects(other, /refused the request/)
  const share = { ...target, action: "share", tabId: "tab" } as const
  const rejected = hub.remote(share, "phone")
  const offer = await next()
  assert.equal(first.token, offer.token)
  chrome.say({
    type: "share",
    tab,
    shareId: "wrong",
    target: { ...offer.target, at: request.at + 1 },
    remoteId: offer.id,
  })
  await assert.rejects(rejected, /no longer/)
  await chrome.next((m) => m.type === "ended" && m.shareId === "wrong")
  const sent = hub.remote(share, "phone")
  const good = await next()
  chrome.say({
    type: "share",
    tab,
    shareId: "right",
    target: good.target,
    remoteId: good.id,
  })
  await sent
  const agent = talk((await wait).address)
  assert.ok(await agent.open)
  chrome.say({ type: "remote-tabs-status", enabled: false })
  await agent.closed
  assert.equal(hub.status().shares.length, 0)
})
