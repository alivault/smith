import { test } from "node:test"
import assert from "node:assert/strict"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { mkdtempSync, rmSync, writeFileSync, chmodSync } from "node:fs"
import {
  approvedHosts,
  publicAddress,
  target,
  bodyText,
  fetchDocumentation,
} from "./research.ts"
import { selection } from "./selection.ts"

test("web capability is explicit, scoped to a snapshot of private host settings", (t) => {
  const root = mkdtempSync(join(tmpdir(), "smith-research-"))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  const path = join(root, "smith-research.json")
  assert.deepEqual(selection(root, "researcher"), { name: "researcher" })
  assert.throws(() => selection(root, "researcher-web"))
  writeFileSync(path, '["docs.example.org"]', { mode: 0o600 })
  const saved = selection(root, "researcher-web")
  assert.deepEqual(saved, {
    name: "researcher",
    snapshot: 'docs:["docs.example.org"]',
  })
  chmodSync(path, 0o644)
  assert.throws(() => selection(root, "researcher-web"))
  for (const input of [
    "[]",
    '["localhost"]',
    '["foo.local"]',
    '["*.org"]',
    '["127.0.0.1"]',
    '["name:pass@domain.org"]',
  ])
    assert.throws(() => approvedHosts(input))
})
test("research rejects other origins, credentials, alternate transports, private addresses and noncanonical URLs", async () => {
  const sites = new Set(["docs.example.org"])
  assert.equal(
    target("https://docs.example.org/guide", sites).pathname,
    "/guide"
  )
  for (const bad of [
    "http://docs.example.org/",
    "https://user@docs.example.org/",
    "https://docs.example.org:8443/",
    "https://docs.example.org/?secret",
    "https://sub.docs.example.org/",
    "https://docs.example.org/../test",
    "file:///tmp",
  ])
    assert.throws(() => target(bad, sites))
  for (const ip of [
    "::1",
    "127.0.0.1",
    "10.0.0.3",
    "192.168.0.1",
    "172.20.0.2",
    "100.64.1.2",
    "169.254.169.254",
    "198.18.0.1",
    "0.0.0.0",
    "239.0.0.1",
    "192.0.2.10",
  ])
    assert.equal(publicAddress(ip), false)
  assert.ok(publicAddress("8.8.8.8"))
  await assert.rejects(
    fetchDocumentation(
      "https://docs.example.org/",
      () => sites,
      AbortSignal.abort()
    )
  )
})
test("only bounded text responses; rejects redirects, compressed content and truncates display", async () => {
  function response(
    text: string,
    statusCode = 200,
    headers: Record<string, string> = {}
  ) {
    return {
      statusCode,
      headers: { "content-type": "text/html", ...headers },
      async *[Symbol.asyncIterator]() {
        yield Buffer.from(text)
      },
    }
  }
  const check = () => {}
  assert.equal(
    await bodyText(
      response("<script>do not display</script><h1>Heading</h1>"),
      check
    ),
    "Heading"
  )
  assert.equal(
    (await bodyText(response("x".repeat(17000)), check)).length,
    16000
  )
  await assert.rejects(bodyText(response("x", 302), check))
  await assert.rejects(
    bodyText(response("x", 200, { "content-encoding": "gzip" }), check)
  )
  await assert.rejects(bodyText(response("x".repeat(524289)), check))
  await assert.rejects(
    bodyText(response("x"), () => {
      throw Error("revoked")
    })
  )
})
