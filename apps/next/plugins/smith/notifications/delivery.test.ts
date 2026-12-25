import assert from "node:assert/strict"
import test from "node:test"
import { Delivery, config } from "./delivery.ts"
test("phone delivery ignores history, replays, and desktop input up to ten minutes old", () => {
  const d = new Delivery(100)
  assert.equal(d.shouldSend("a", 99, false, 120), false)
  assert.equal(d.shouldSend("a", 101, true, 120), true)
  assert.equal(d.shouldSend("a", 101, true, 121), false)
  d.input(50, 200)
  assert.equal(d.shouldSend("b", 220, true, 221), false)
  assert.equal(d.shouldSend("a", 222, false, 223), true)
  assert.equal(d.shouldSend("b", 220, false, 225), false)
  assert.equal(d.shouldSend("a", 600149, true, 600149), false)
  assert.equal(d.shouldSend("a", 600150, true, 600150), true)
})
test("ntfy rejects credentials and insecure or ambiguous destinations", () => {
  for (const ntfy of [
    "http://ntfy.sh/private",
    "https://a:b@ntfy.sh/private",
    "https://ntfy.sh/",
    "https://ntfy.sh/private?q=1",
    "file:///tmp",
    "https://ntfy.sh/one/two",
  ])
    assert.throws(() => config({ ntfy }))
  assert.equal(config({ ntfy: "https://example.com/topic" }).quiet, false)
})
