import assert from "node:assert/strict"
import test from "node:test"
import { askUsage, metered, UsageCache, usagePage } from "./ask.ts"

const signal = new AbortController().signal
const answers = (body: unknown, init?: ResponseInit) => {
  const calls: { url: string; init: RequestInit }[] = []
  const request = (async (url: string, options: RequestInit) => {
    calls.push({ url, init: options })
    return new Response(
      typeof body === "string" ? body : JSON.stringify(body),
      init
    )
  }) as unknown as typeof fetch
  return { calls, request }
}
test("a sign-in goes to its own provider's address, without redirects", async () => {
  const { calls, request } = answers({ five_hour: { utilization: 5 } })
  assert.equal(
    (await askUsage("anthropic", "secret", signal, request))?.length,
    1
  )
  await askUsage("openai-codex", "secret", signal, request)
  assert.deepEqual(
    calls.map(({ url }) => url),
    [
      "https://api.anthropic.com/api/oauth/usage",
      "https://chatgpt.com/backend-api/wham/usage",
    ]
  )
  assert.ok(calls.every(({ init }) => init.redirect === "error"))
  assert.deepEqual(await askUsage("radius", "secret", signal, request), [])
  assert.equal(calls.length, 2)
})
test("only subscriptions of these two have limits to show", () => {
  assert.ok(metered("anthropic", "oauth"))
  assert.ok(metered("openai-codex", "oauth"))
  assert.ok(!metered("anthropic", "api_key"))
  assert.ok(!metered("compatible", "oauth"))
  // Its token is for running models only. It is never sent anywhere else.
  assert.ok(!metered("openai", "oauth"))
  assert.equal(
    usagePage("openai", "oauth"),
    "https://chatgpt.com/settings/usage"
  )
  assert.equal(usagePage("openai", "api_key"), undefined)
  assert.equal(usagePage("anthropic", "oauth"), undefined)
})
test("a refusal and an oversized answer say nothing", async () => {
  const refused = answers({}, { status: 429 })
  assert.equal(
    await askUsage("anthropic", "x", signal, refused.request),
    undefined
  )
  const large = answers(" ".repeat(300 * 1024))
  assert.equal(
    await askUsage("anthropic", "x", signal, large.request),
    undefined
  )
})
test("one question a minute, shared, and the last good answer after a failure", async () => {
  const cache = new UsageCache()
  let time = 0
  let asked = 0
  let fails = false
  const ask = async () => {
    asked++
    if (fails) throw new Error("secret")
    return [{ label: "5h", used: asked }]
  }
  const read = () => cache.read("a", ask, undefined, () => time)
  const [one, two] = await Promise.all([read(), read()])
  assert.deepEqual(one, two)
  time = 59_000
  await read()
  assert.equal(asked, 1)
  fails = true
  time = 61_000
  assert.equal((await read())[0]!.used, 1)
  assert.equal(asked, 2)
  time = 16 * 60_000
  assert.deepEqual(await read(), [])
})
test("a question that never arrived is asked again soon, a refusal is not", async () => {
  for (const [answer, soon] of [
    [async () => Promise.reject(new Error("x")), true],
    [async () => undefined, false],
  ] as const) {
    const cache = new UsageCache()
    let time = 0
    let asked = 0
    const read = () =>
      cache.read(
        "a",
        () => (asked++, answer()),
        undefined,
        () => time
      )
    await read()
    time = 5_000
    await read()
    assert.equal(asked, 1)
    time = 10_000
    await read()
    assert.equal(asked, soon ? 2 : 1)
  }
})
