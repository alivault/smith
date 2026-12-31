import assert from "node:assert/strict"
import { test } from "node:test"

import { CONSTELLATIONS, brightest, placeStar } from "../src/stars.js"

test("each line joins two stars of its constellation", () => {
  for (const { stars, lines } of CONSTELLATIONS)
    for (const [from, to] of lines) assert.ok(stars[from] && stars[to])
})

test("a turn moves a star to the left", () => {
  const [star] = CONSTELLATIONS[0].stars
  const before = placeStar(star, 0, 1200, 800)
  const after = placeStar(star, 0.5, 1200, 800)
  assert.ok(after.left < before.left)
})

test("Betelgeuse is the brightest star of Orion", () => {
  assert.equal(brightest(CONSTELLATIONS[0]), "Betelgeuse")
})
