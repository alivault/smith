import assert from "node:assert/strict"
import { tmpdir } from "node:os"
import { test } from "node:test"

import {
  cpuLoad,
  cpuSample,
  smithUse,
  systemName,
  systemResourcesReader,
} from "../src/services/system-resources.ts"

const core = (idle: number, user: number) => ({
  model: "test",
  speed: 1,
  times: { user, nice: 0, sys: 0, idle, irq: 0 },
})

const smith = {
  server: { pid: 1, rss: 100, heapUsed: 0, heapTotal: 0, uptime: 1 },
  ptyHost: { pid: 2, rss: 20 },
  browser: undefined,
  jobs: [
    { memory: 300, id: "j1" },
    { id: "j2" }, // Its memory is not known.
  ] as never,
}

void test("the CPU load is the busy part of all cores between two samples", () => {
  const before = cpuSample(0, [core(100, 100), core(100, 100)])
  const after = cpuSample(1, [core(150, 150), core(200, 100)])
  assert.deepEqual(cpuLoad(before, after), { load: 0.25, cores: 2 })
  assert.equal(cpuLoad(after, after), undefined)
  assert.equal(cpuLoad(cpuSample(0, []), cpuSample(1, [])), undefined)
})

void test("Smith's use is its server, terminals, and jobs", () => {
  assert.deepEqual(smithUse(smith), { memory: 420, jobs: 2 })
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
  let reads = 0
  const read = systemResourcesReader({
    dataDir: tmpdir(),
    now: () => now,
    resources: async () => {
      reads += 1
      return smith
    },
  })
  const [first, same] = await Promise.all([read(), read()])
  assert.equal(first, same)
  assert.equal(reads, 1)
  assert.ok(first.memory.available > 0)
  assert.ok(first.memory.available <= first.memory.total)
  assert.ok((first.disk?.free ?? 0) > 0)
  assert.ok(first.uptime > 0)
  assert.deepEqual(first.smith, { memory: 420, jobs: 2 })
  now += 5000
  await read()
  assert.equal(reads, 2)
})

void test("a part that is late or fails is not in the answer", async () => {
  const late = systemResourcesReader({
    dataDir: "/no/such/folder",
    partTimeoutMs: 20,
    resources: () => new Promise(() => undefined),
  })
  const answer = await late()
  assert.ok(!("smith" in answer))
  assert.ok(!("disk" in answer))
  assert.ok(answer.memory.total > 0)
})
