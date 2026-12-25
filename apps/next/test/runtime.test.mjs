import test from "node:test"
import assert from "node:assert/strict"
import {
  writeFileSync,
  readFileSync,
  mkdtempSync,
  rmSync,
  symlinkSync,
} from "node:fs"
import { findPackageJSON } from "node:module"
import { dirname, join } from "node:path"
import { tmpdir } from "node:os"
import { replaceOnce, supported } from "../lib/branding/patch.mjs"
import { runtime } from "../lib/runtime.mjs"
import { agentWords } from "../lib/branding/patch.mjs"
import { parts } from "../lib/settings-patch.mjs"

test("patches require exactly one matching site", () => {
  assert.equal(replaceOnce("abc", "b", "d", "base"), "adc")
  for (const source of ["abc", "dd"])
    assert.throws(() => replaceOnce(source, "d", "e", "base"), /review.*base/)
})

test("Smith patches a private cached runtime, never the installed package", (t) => {
  const base = dirname(
    findPackageJSON("@earendil-works/pi-roam", import.meta.url)
  )
  const dir = mkdtempSync(join(tmpdir(), "smith-next-runtime-"))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const source = join(base, "dist/src/web/messages.js")
  const before = readFileSync(source, "utf8")
  const cli = runtime({ dir, action: "start" })
  assert.equal(runtime({ dir, action: "restart" }), cli)
  const root = dirname(dirname(cli))
  assert.notEqual(root, base)
  const bundle = readFileSync(join(root, "dist/main.js"), "utf8")
  assert.ok(
    bundle.includes(
      'plugin("alivault.smith").name,{job:"enforces Smith session profiles"'
    )
  )
  assert.equal(
    JSON.parse(readFileSync(join(root, "package.json"), "utf8")).version,
    supported
  )
  assert.match(
    readFileSync(join(root, "dist/src/web/messages.js"), "utf8"),
    /Sign in to Smith/
  )
  assert.match(
    readFileSync(join(root, "plugins/sign-in/messages.ts"), "utf8"),
    /Continue to Smith/
  )
  assert.match(
    readFileSync(join(root, "dist/src/web/signed-out.js"), "utf8"),
    /smith-next login/
  )
  assert.doesNotMatch(
    readFileSync(join(base, "dist/src/web/signed-out.js"), "utf8"),
    /smith-next login/
  )
  const patched = (name) => readFileSync(join(root, "plugins", name), "utf8")
  assert.match(
    patched("sessions/contract.ts"),
    /expectedMain: opt\(ConversationKey\)/
  )
  assert.match(patched("sessions/store.ts"), /row.main !== expectedMain/)
  assert.match(
    patched("sessions/agent-thing.ts"),
    /store.setMain\(\{ agentThing, \.\.\.args \}, ctx\)/
  )
  assert.match(
    patched("transcript/rows/user-row.tsx"),
    /side.open\(branches, entry.id\)/
  )
  assert.match(patched("coding/start-composer.tsx"), /smithCreate\(known.model/)
  assert.match(patched("terminals/tools-object.ts"), /SMITH_JOB_TERMINALS/)
  assert.ok(
    patched("coding/start-composer.tsx").includes(
      "askedModel || models?.length === 0"
    )
  )
  // Settings: the page's own Base UI, Smith's controls and the replaced frame.
  const modules = readFileSync(
    join(root, "dist/src/web/web-modules.js"),
    "utf8"
  )
  for (const part of Object.values(parts)) {
    assert.ok(bundle.includes(`"@base-ui/react/${part}"`), part)
    assert.ok(modules.includes(`"@base-ui/react/${part}": BaseUi`), part)
  }
  assert.match(modules, /elanor-react": withSmith\(Elanor\)/)
  const shared = readFileSync(
    join(root, "dist/src/web/smith-controls.js"),
    "utf8"
  )
  assert.doesNotMatch(shared, /elanor/i, "Smith's controls never load Elanor")
  assert.match(patched("chrome/web.tsx"), /component: SmithSettings,/)
  assert.match(patched("things/web.tsx"), /SmithPlacePart/)
  for (const name of ["private-switch", "opens-with-choice", "private-choice"])
    assert.doesNotMatch(patched(`things/${name}.tsx`), /from "\.\/rows/)
  assert.match(patched("radius/messages.ts"), /Settings → Network → Radius/)
  assert.doesNotMatch(patched("radius/messages.ts"), /": "?.*Global → Radius/)
  assert.match(patched("sessions/messages.ts"), /Connect a model provider/)
  // People see agents. Ids, keys and code keep the host's word.
  for (const name of [
    "coding",
    "harness",
    "search",
    "sessions",
    "transcript",
  ]) {
    const text = patched(`${name}/messages.ts`)
    for (const line of text.split("\n"))
      if (!/^\s*(\/|\*)/.test(line))
        for (const [quoted] of line.matchAll(/"[^"]*"/g))
          assert.doesNotMatch(quoted, /\b[Ss]essions?\b/, line)
  }
  assert.match(patched("sessions/messages.ts"), /renameSession: "Rename agent"/)
  assert.match(patched("sessions/messages.ts"), /defaultsTitle: "New agents"/)
  assert.equal(
    agentWords("\tx: (session: number) => `A session, ${session} sessions`,"),
    "\tx: (session: number) => `An agent, ${session} agents`,"
  )
  assert.equal(agentWords("\t// a session"), "\t// a session")
  assert.match(
    patched("transcript/figures.tsx"),
    /return <SmithFigures choice=/
  )
  assert.match(patched("commands/menu.tsx"), /<SearchDialog.SmithCommands/)
  assert.match(patched("things/thing-settings.tsx"), /<\/SmithFrom>/)
  assert.match(modules, /v1\/web": withSmithWeb\(v1web\)/)
  assert.match(modules, /v1\/web\/kit": v1webKit,/)
  assert.match(patched("backup/messages.ts"), /smith-next start/)
  assert.match(
    patched("public-address/messages.ts"),
    /The host names this server answers/
  )
  assert.match(patched("ssh/messages.ts"), /How Smith signs in/)
  assert.ok(patched("ssh/messages.ts").includes("~/.ssh/authorized_keys"))
  assert.equal(readFileSync(source, "utf8"), before)
  writeFileSync(join(root, "plugins/coding/start-composer.tsx"), "edited cache")
  assert.throws(
    () => runtime({ dir, action: "start" }),
    /runtime patch changed/
  )
  assert.doesNotMatch(before, /Sign in to Smith/)
})

test("refuses a redirected runtime cache", (t) => {
  const dir = mkdtempSync(join(tmpdir(), "smith-next-cache-"))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  symlinkSync(dir, join(dir, ".smith-runtime"), "dir")
  assert.throws(
    () => runtime({ dir, action: "server" }),
    /private Smith runtime/
  )
})
