import assert from "node:assert/strict"
import { tmpdir } from "node:os"
import { test } from "node:test"

import {
  cpuLoad,
  cpuSample,
  systemName,
  systemResourcesReader,
} from "../src/services/system-resources.ts"

const core = (idle: number, user: number) => ({
  model: "test",
  speed: 1,
  times: { user, nice: 0, sys: 0, idle, irq: 0 },
})

void test("the CPU load is the busy part of all cores between two samples", () => {
  const before = cpuSample(0, [core(100, 100), core(100, 100)])
  const after = cpuSample(1, [core(150, 150), core(200, 100)])
  assert.equal(cpuLoad(before, after), 0.25)
  assert.equal(cpuLoad(after, after), undefined)
  assert.equal(cpuLoad(cpuSample(0, []), cpuSample(1, [])), undefined)
})

void test("the system has a name for people", () => {
  assert.equal(
    systemName(
      "darwin",
      () => "<key>ProductVersion</key>\n\t<string>26.1</string>"
    ),
    "macOS 26.1"
  )
  assert.equal(
    systemName("linux", () => 'NAME="Ubuntu"\nPRETTY_NAME="Ubuntu 24.04 LTS"'),
    "Ubuntu 24.04 LTS"
  )
  assert.equal(
    systemName("linux", () => ""),
    "Linux"
  )
})

void test("answers are read one time in some seconds", async () => {
  let now = 1000
  const read = systemResourcesReader({ dataDir: tmpdir(), now: () => now })
  const [first, same] = await Promise.all([read(), read()])
  assert.equal(first, same)
  assert.ok(first.memory.available > 0)
  assert.ok(first.memory.available <= first.memory.total)
  assert.ok((first.disk?.free ?? 0) > 0)
  assert.ok(first.uptime > 0)
  now += 5000
  assert.notEqual(await read(), first)
})

void test("a disk that fails is not in the answer", async () => {
  const answer = await systemResourcesReader({ dataDir: "/no/such/folder" })()
  assert.ok(!("disk" in answer))
  assert.ok(answer.memory.total > 0)
})
