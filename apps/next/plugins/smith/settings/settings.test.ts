import test from "node:test"
import assert from "node:assert/strict"
import { readFileSync, readdirSync, realpathSync } from "node:fs"
import { findPackageJSON } from "node:module"
import { dirname, join } from "node:path"
import { formatPlace, parsePlace, settingsLink } from "./address.ts"
import { categories, categoryOf, matchesSearch } from "./categories.ts"

const origin = "http://127.0.0.1:3143"
const link = (path: string, base?: string) =>
  settingsLink(path.startsWith("http") ? path : origin + path, origin, base)

test("every host settings address opens the one dialog", () => {
  const thing = { workspace: "w1", thing: "t1" }
  const place = { workspace: "w1", thing: undefined }
  assert.deepEqual(link("/at/w/w1/settings"), place)
  assert.deepEqual(link("/at/w/w1/settings?from=pi.home.app"), place)
  assert.deepEqual(link("/at/w/w1/t/t1/settings"), thing)
  assert.deepEqual(link("/w/pi/w1/settings"), place)
  assert.deepEqual(link("/w/pi/w1/t/t1/-/~settings?app=pi.coding.app"), thing)
  assert.deepEqual(link("/-/~settings?app=pi.coding.app"), {
    workspace: undefined,
    thing: undefined,
  })
  const side = "/at/w/w1/-/~side/pi.coding.session-settings"
  assert.deepEqual(link(side), place)
  assert.deepEqual(link(side + "/thing/t1"), thing)
  assert.deepEqual(
    link("https://host.test/pi/at/w/w1/settings", "https://host.test/pi"),
    place
  )
})
test("other links stay the page's own", () => {
  for (const path of [
    "/",
    "/w/pi/w1",
    "/at/w/w1/t/t1",
    "/at/w/w1/p/someone",
    "/at/w/w1/p/someone/settings",
    "/at/w/w1/-/~side/alivault.smith.agent",
    "/at/w/w1/settings/-/extra",
    "/settings",
    "/x/settings",
    "/at/w/%E0%A4%A/settings",
    "/w/pi?modal=pi.chrome.me/profile",
    "https://elsewhere.test/at/w/w1/settings",
  ])
    assert.equal(link(path), undefined, path)
  assert.equal(
    link("https://host.test/other/at/w/w1/settings", "https://host.test/pi"),
    undefined
  )
})
test("a settings page survives its address and rejects a made-up one", () => {
  for (const inner of [["w1"], ["w1", "models"], ["w1", "item", "t1"]])
    assert.deepEqual(formatPlace(parsePlace(inner)!), inner)
  for (const inner of [
    [],
    ["w1", "nope"],
    ["w1", "item"],
    ["w1", "models", "t1"],
    ["w1", "item", "t1", "more"],
  ])
    assert.equal(parsePlace(inner), undefined)
})
test("named kinds win over their interface and nothing is left out", () => {
  const tools = "pi.harness.agent-tools"
  assert.equal(categoryOf("pi.ports.forwards", tools, true), "machines")
  assert.equal(categoryOf("pi.terminals.tools", tools, true), "tools")
  assert.equal(categoryOf("x.y.z", "x.y.z", true), "other")
  assert.equal(categoryOf("pi.canvas.canvas", "", false), "content")
  assert.equal(new Set(categories.map((c) => c.id)).size, categories.length)
})
// A renamed upstream kind would quietly drop into Other. Fail instead.
test("the categories name kinds and interfaces the runtime still has", () => {
  const root = join(
    dirname(
      realpathSync(findPackageJSON("@earendil-works/pi-roam", import.meta.url)!)
    ),
    "plugins"
  )
  const kinds = categories.flatMap((c) => c.kinds)
  for (const name of kinds.filter((kind) => kind.startsWith("pi."))) {
    const [, folder, short] = /^pi\.([^.]+)\.(.+)$/.exec(name)!
    const found = readdirSync(join(root, folder!), { recursive: true })
      .map(String)
      .filter((file) => file.endsWith(".ts"))
      .some((file) =>
        new RegExp(`\\.(thing|interface)(<[^(]*>)?\\(\\s*"${short}"`).test(
          readFileSync(join(root, folder!, file), "utf8")
        )
      )
    assert.ok(found, name)
  }
})
test("search needs every word", () => {
  assert.ok(matchesSearch("ssh  host", "Machines", "ssh host ports"))
  assert.ok(!matchesSearch("ssh vault", "Machines", "ssh host ports"))
  assert.ok(matchesSearch("", "anything"))
})
