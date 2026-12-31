import assert from "node:assert/strict"
import { test } from "node:test"

import { PLANETS, moonAt } from "../src/moon.js"

test("January 3, 2026 has a full moon", () => {
  assert.equal(moonAt(new Date("2026-01-03T10:00Z")).name, "Full moon")
})

test("the planets are in the order in which they rise", () => {
  const times = PLANETS.map((planet) => planet.rises)
  assert.deepEqual(times, times.toSorted())
})
