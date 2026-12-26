import assert from "node:assert/strict"
import test from "node:test"
import { Delivery, config } from "./delivery.ts"
test("phone delivery ignores history and replays, and knows the last ten minutes at a desk", () => {
  const d = new Delivery(100)
  assert.equal(d.isNew("a", 99, 120), false)
  assert.equal(d.isNew("a", 101, 120), true)
  assert.equal(d.isNew("a", 101, 121), false)
  assert.equal(d.isNew("a", 222, 223), true)
  assert.equal(d.atComputer(223), false)
  d.input(50, 200)
  assert.equal(d.atComputer(600149), true)
  assert.equal(d.atComputer(600150), false)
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
