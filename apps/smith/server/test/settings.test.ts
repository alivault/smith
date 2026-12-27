import assert from "node:assert/strict"
import { readFile, writeFile } from "node:fs/promises"
import { join } from "node:path"
import { test } from "node:test"

import { SmithSettings } from "../src/core/settings.ts"
import { tempDir } from "./support.ts"

void test("old job memory settings move into the Jobs plugin configuration", async () => {
  const dir = await tempDir()
  const file = join(dir, "settings.json")
  await writeFile(
    file,
    JSON.stringify({
      jobMemoryHigh: "4G",
      jobMemoryMax: "off",
      pluginConfig: {
        jobs: { jobMemoryHigh: "8G" },
        other: { key: "value" },
      },
    })
  )

  const settings = new SmithSettings(file)
  assert.deepEqual(settings.data.pluginConfig, {
    jobs: { jobMemoryHigh: "8G", jobMemoryMax: "off" },
    other: { key: "value" },
  })
  assert.equal("jobMemoryHigh" in settings.data, false)
  assert.equal("jobMemoryMax" in settings.data, false)

  const stored = JSON.parse(await readFile(file, "utf8")) as Record<
    string,
    unknown
  >
  assert.equal(stored.jobMemoryHigh, undefined)
  assert.equal(stored.jobMemoryMax, undefined)
  assert.deepEqual(stored.pluginConfig, {
    jobs: { jobMemoryHigh: "8G", jobMemoryMax: "off" },
    other: { key: "value" },
  })
})
