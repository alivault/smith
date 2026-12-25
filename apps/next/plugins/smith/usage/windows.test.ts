import assert from "node:assert/strict"
import test from "node:test"
import {
  anthropicWindows,
  codexAccount,
  codexWindows,
  passed,
  resetsIn,
  shownWindows,
  usedNow,
} from "./windows.ts"

const at = Date.parse("2026-12-25T12:00:00Z")
const reset = "2026-12-25T12:00:00Z"
test("Anthropic: both windows, then the limits of single models", () => {
  const windows = anthropicWindows({
    five_hour: { utilization: 41.5, resets_at: reset },
    seven_day: { utilization: 140, resets_at: null },
    seven_day_opus: { utilization: 3 },
    limits: [
      {
        kind: "weekly_model",
        percent: 60,
        percent_precise: 60.4,
        resets_at: reset,
        scope: { model: { display_name: " Opus 4 " } },
      },
      { kind: "weekly", percent: 10, scope: null },
    ],
    email: "someone@example.invalid",
  })
  assert.deepEqual(windows, [
    { label: "5h", used: 41.5, at, seconds: 18000 },
    { label: "Week", used: 100 },
    { label: "Opus 4 week", used: 60.4, at, seconds: 604800, model: "Opus 4" },
  ])
  assert.deepEqual(
    shownWindows(windows, "claude-opus-4-7").map((w) => w.label),
    ["5h", "Opus 4 week"]
  )
  assert.deepEqual(
    shownWindows(windows, "claude-sonnet-5").map((w) => w.label),
    ["5h", "Week"]
  )
})
test("Codex: labels follow the length of a window", () => {
  assert.deepEqual(
    codexWindows({
      rate_limit: {
        primary_window: { used_percent: 12, reset_at: at / 1000 },
        secondary_window: {
          used_percent: 3,
          reset_at: at / 1000,
          limit_window_seconds: 604800,
        },
      },
    }).map((w) => [w.label, w.used, w.at]),
    [
      ["5h", 12, at],
      ["Week", 3, at],
    ]
  )
  const day = { used_percent: 1, limit_window_seconds: 86400, reset_at: 1 }
  assert.equal(
    codexWindows({ rate_limit: { primary_window: day } })[0]!.label,
    "24h"
  )
})
test("an answer of another shape says nothing", () => {
  for (const value of [
    null,
    [],
    "x",
    { five_hour: "x", limits: {} },
    { five_hour: { utilization: "5" } },
    { rate_limit: { primary_window: null } },
    { rate_limit: { primary_window: {} } },
  ]) {
    assert.deepEqual(anthropicWindows(value), [])
    assert.deepEqual(codexWindows(value), [])
  }
})
test("the account comes from the sign-in, and only a plain id", () => {
  const token = (id: unknown) =>
    `h.${Buffer.from(JSON.stringify({ "https://api.openai.com/auth": { chatgpt_account_id: id } })).toString("base64url")}.s`
  assert.equal(codexAccount(token("acc-1")), "acc-1")
  for (const bad of [token("a\r\nX: y"), token(5), "nope", ""])
    assert.equal(codexAccount(bad), undefined)
})
test("time passed, time left and a window that started anew", () => {
  const window = { label: "5h", used: 80, at, seconds: 18000 }
  assert.equal(passed(window, at - 9_000_000), 50)
  assert.equal(passed(window, at + 5), 100)
  assert.equal(passed({ label: "x", used: 1 }, at), undefined)
  assert.equal(usedNow(window, at - 1), 80)
  assert.equal(usedNow(window, at + 1), 0)
  assert.equal(resetsIn(at, at - 59_000), "now")
  assert.equal(resetsIn(at, at - 125 * 60_000), "2h 5m")
  assert.equal(resetsIn(at, at - 26 * 3_600_000), "1d 2h")
})
