import assert from "node:assert/strict"
import { readdirSync, readFileSync, realpathSync } from "node:fs"
import { findPackageJSON } from "node:module"
import { dirname, join } from "node:path"
import test from "node:test"
import { groupOf, groups } from "./commands.ts"

const root = dirname(
  realpathSync(findPackageJSON("@earendil-works/pi-roam", import.meta.url)!)
)
test("every icon the host offers has one of Smith's", () => {
  const web = readFileSync(join(root, "src/api/v1/web.ts"), "utf8")
  const names = Array.from(
    web.matchAll(
      /export \{ (\w+) \} from "@earendil-works\/elanor-icons-react/g
    ),
    (match) => match[1]!
  )
  assert.ok(names.length > 90)
  const ours = readFileSync(new URL("./icons.tsx", import.meta.url), "utf8")
  const map = /const icons = \{([\s\S]+?)\n\} satisfies/.exec(ours)![1]!
  const mapped = new Set(Array.from(map.matchAll(/^ {2}(\w+)/gm), (m) => m[1]!))
  assert.deepEqual(
    names.filter((name) => !mapped.has(name)),
    []
  )
  assert.deepEqual(
    [...mapped].filter((name) => !names.includes(name)),
    []
  )
})
test("a command has one heading, and an unknown one is still listed", () => {
  assert.equal(groupOf("pi.transcript.compact"), "Agent")
  assert.equal(groupOf("pi.sessions.rename"), "Agent")
  assert.equal(groupOf("pi.sessions.switch"), "Go to")
  assert.equal(groupOf("pi.sessions.default-model"), "Settings")
  assert.equal(groupOf("pi.terminals.new"), "New")
  assert.equal(groupOf("pi.layout.split-right"), "Panes")
  assert.equal(groupOf("alivault.smith.open-github"), "Panes")
  assert.equal(groupOf("alivault.smith.open-settings"), "Settings")
  assert.equal(groupOf("someone.else.run"), "More")
  assert.equal(groupOf(""), "More")
  assert.equal(new Set(groups).size, groups.length)
})
test("the commands named by themselves are still the host's", () => {
  const source = readFileSync(new URL("./commands.ts", import.meta.url), "utf8")
  for (const [, plugin, name] of source.matchAll(
    /"pi\.([a-z-]+)\.([a-z-]+)"/g
  )) {
    const folder = join(root, "plugins", plugin!)
    const found = readdirSync(folder)
      .filter((file) => /\.tsx?$/.test(file))
      .some((file) =>
        readFileSync(join(folder, file), "utf8").includes(`.id("${name}")`)
      )
    assert.ok(found, `pi.${plugin}.${name}`)
  }
})
