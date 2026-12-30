import assert from "node:assert/strict"
import { existsSync, mkdtempSync, writeFileSync } from "node:fs"
import { writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { test } from "node:test"

import { DEFERRED_TOOLS, summaryOf } from "../src/core/deferred.ts"
import { actionRemoved, findProfile } from "../src/core/profiles.ts"
import { DEFAULT_SETTINGS } from "../src/core/settings.ts"
import { HostBridge, type HostServices } from "../src/extensions/host.ts"
import {
  createThemeExtension,
  THEME_CHANGE_ACTION,
} from "../src/extensions/theme.ts"
import { ThemeFiles } from "../src/services/themes.ts"

const OCEAN = {
  name: "Ocean",
  dark: { background: "#0b1a24", foreground: "#d5e3ea", accent: "#4fb3d9" },
}

function themeFiles() {
  return new ThemeFiles(mkdtempSync(join(tmpdir(), "smith-themes-")))
}

void test("the files are the themes, and a broken one says why", async () => {
  const themes = themeFiles()
  assert.deepEqual(await themes.list(), { themes: [], broken: [] })
  const saved = await themes.save("ocean", OCEAN)
  assert.equal(saved.isNew, true)
  assert.equal((await themes.save("ocean", OCEAN)).isNew, false)
  await writeFile(join(themes.dir, "bad.json"), "{")
  await writeFile(join(themes.dir, "Big Name.json"), JSON.stringify(OCEAN))
  await writeFile(join(themes.dir, "notes.txt"), "not a theme")
  const { themes: own, broken } = await themes.list()
  assert.deepEqual(own, [{ id: "ocean", ...OCEAN }])
  assert.deepEqual(
    broken.map(({ file }) => file),
    ["Big Name.json", "bad.json"]
  )
  assert.match(broken[1]!.error, /not valid JSON/)

  assert.equal(await themes.read("gone"), undefined)
  assert.equal(await themes.read("../ocean"), undefined)
  await assert.rejects(themes.save("../x", OCEAN), /small letters/)
  assert.equal(await themes.remove("ocean"), true)
  assert.equal(await themes.remove("ocean"), false)
})

void test("a change of a file by hand reaches the pages", async () => {
  const themes = themeFiles()
  let stop: (() => void) | undefined
  let writes: NodeJS.Timeout | undefined
  try {
    await new Promise<void>((resolve) => {
      stop = themes.subscribe(resolve)
      // macOS can miss a write from just after the start of the watcher.
      const write = () =>
        writeFileSync(join(themes.dir, "ocean.json"), JSON.stringify(OCEAN))
      write()
      writes = setInterval(write, 500)
    })
  } finally {
    clearInterval(writes)
    stop?.()
  }
})

void test("the theme tool makes, reads and removes a theme", async () => {
  assert.ok(DEFERRED_TOOLS.includes("theme"))
  assert.ok(summaryOf({ name: "theme", description: "" }))
  for (const name of ["reviewer", "read-only"])
    assert.ok(actionRemoved(THEME_CHANGE_ACTION, findProfile(name)), name)
  assert.ok(!findProfile("researcher")?.extensions?.includes("theme"))

  const themes = themeFiles()
  let profile = "full"
  const host = new HostBridge()
  host.bind({
    agents: {
      has: (id: string | undefined): id is string => id === "s1",
      meta: () => ({ cwd: "/", profile, firstMessage: "", messageCount: 0 }),
    },
    settings: () => DEFAULT_SETTINGS,
    themes,
  } as unknown as HostServices)
  const tool = createThemeExtension(host).tools![0]!
  const run = async (args: Record<string, unknown>) => {
    const result = (await tool.execute(
      args as never,
      { conversationId: 1 } as never,
      { abortSignal: new AbortController().signal } as never
    )) as { output: Array<{ text: string }>; isError?: boolean }
    return { text: result.output[0]!.text, isError: result.isError === true }
  }

  const made = await run({ action: "save", id: "ocean", theme: OCEAN })
  assert.match(made.text, /Made the theme Ocean/)
  assert.match(made.text, /enough contrast/)
  assert.ok(existsSync(join(themes.dir, "ocean.json")))
  const faint = await run({
    action: "save",
    id: "ocean",
    theme: {
      ...OCEAN,
      dark: { ...OCEAN.dark, "muted-foreground": "#1b2a34" },
    },
  })
  assert.match(faint.text, /Changed the theme/)
  assert.match(faint.text, /muted-foreground on background has a contrast/)
  const wrong = await run({ action: "save", id: "x", theme: { name: "X" } })
  assert.equal(wrong.isError, true)
  assert.match(wrong.text, /light, dark, or both/)

  assert.match((await run({ action: "list" })).text, /- ocean: Ocean \(dark\)/)
  assert.match((await run({ action: "read", id: "ocean" })).text, /code-string/)
  assert.match(
    (await run({ action: "read", id: "everforest" })).text,
    /A theme of Smith.*#2d353b/s
  )

  profile = "reviewer"
  assert.equal((await run({ action: "remove", id: "ocean" })).isError, true)
  assert.equal((await run({ action: "list" })).isError, false)
  profile = "full"
  assert.match((await run({ action: "remove", id: "ocean" })).text, /Removed/)
})
