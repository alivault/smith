import assert from "node:assert/strict"
import { readFileSync, realpathSync } from "node:fs"
import { createRequire, findPackageJSON } from "node:module"
import { dirname, join } from "node:path"
import test from "node:test"
import {
  AHEAD,
  FIRST,
  formatTokens,
  levelProblem,
  levels,
  parseTokens,
  policyFor,
  RECENT,
  RESERVE,
} from "./levels.ts"

const at = (compactAt: number) => ({ automatic: true, compactAt })

test("a level holds for every larger window, and never above a smaller one", () => {
  for (const window of [250_000, 1_000_000, 2_000_000]) {
    const policy = policyFor(at(200_000), window)
    assert.equal(window - policy.reserveTokens, 200_000)
    assert.deepEqual(levels(at(200_000), window), {
      at: 200_000,
      early: 200_000 - AHEAD,
    })
  }
  // 200k is no room for an answer in a 200k window: the host's reserve stays.
  assert.equal(levels(at(200_000), 200_000)?.at, 200_000 - RESERVE)
  assert.equal(levels(at(200_000), 128_000)?.at, 128_000 - RESERVE)
})
test("without a level, or with an unknown window, nothing differs from the host", () => {
  const host = {
    enabled: true,
    reserveTokens: RESERVE,
    keepRecentTokens: RECENT,
    backgroundTokens: AHEAD,
  }
  assert.deepEqual(policyFor(FIRST, 200_000), host)
  assert.deepEqual(policyFor(FIRST, 0), host)
  assert.deepEqual(policyFor(at(100_000), 0), host)
  assert.equal(levels(FIRST, 0), undefined)
})
test("the host still has the numbers written here", () => {
  const roam = realpathSync(
    findPackageJSON("@earendil-works/pi-roam", import.meta.url)!
  )
  const durable = createRequire(roam).resolve("@earendil-works/pi-durable")
  const source = readFileSync(
    join(dirname(durable), "harness/agent.js"),
    "utf8"
  )
  const policy = /DEFAULT_COMPACTION_POLICY = \{([^}]+)\}/.exec(source)![1]!
  for (const [name, value] of [
    ["reserveTokens", RESERVE],
    ["keepRecentTokens", RECENT],
    ["backgroundTokens", AHEAD],
  ])
    assert.match(policy, new RegExp(`${name}: ${value}\\b`))
})
test("a low level keeps less, so an agent can work before the next one", () => {
  const { keepRecentTokens, backgroundTokens } = policyFor(at(40_000), 128_000)
  assert.equal(keepRecentTokens, 10_000)
  assert.equal(backgroundTokens, 10_000)
})
test("off is off at every level", () => {
  const off = { automatic: false, compactAt: 200_000 }
  assert.equal(policyFor(off, 1_000_000).enabled, false)
  assert.equal(levels(off, 1_000_000), undefined)
})
test("token counts read as people write them", () => {
  for (const [text, value] of [
    ["", 0],
    [" 200k ", 200_000],
    ["1.5M", 1_500_000],
    ["200,000", 200_000],
    ["80000", 80_000],
  ] as const)
    assert.equal(parseTokens(text), value)
  for (const text of ["abc", "-5", "20%", "k", "1.2.3k"])
    assert.equal(parseTokens(text), undefined, text)
  assert.equal(formatTokens(200_000), "200K")
  assert.equal(formatTokens(1_500_000), "1.5M")
  assert.equal(formatTokens(1_048_576), "1.05M")
  assert.equal(formatTokens(111_616), "112K")
  assert.equal(formatTokens(999_900), "1M")
  assert.equal(formatTokens(512), "512")
})
test("a level too low or not a number is refused in words", () => {
  assert.equal(levelProblem(0), undefined)
  assert.equal(levelProblem(200_000), undefined)
  assert.match(levelProblem(undefined)!, /such as 200K/)
  assert.match(levelProblem(1_000)!, /at least 40K/)
  assert.match(levelProblem(1e9)!, /at most 10M/)
})
