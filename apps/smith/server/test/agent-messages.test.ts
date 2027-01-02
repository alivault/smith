import assert from "node:assert/strict"
import { test } from "node:test"

import {
  AgentMessages,
  parseAgentMessage,
  type AgentMessage,
} from "../src/services/agent-messages.ts"

void test("a message between agents is passed on as its first plain words", () => {
  const messages = new AgentMessages()
  const seen: AgentMessage[] = []
  const stop = messages.subscribe((message) => seen.push(message))
  messages.note({
    from: "s1",
    to: "s2",
    text: "## Done\n\n- **Tests** pass, see [the log](https://x.y)\n```\ncode\n```",
  })
  messages.note({ from: "s2", to: "s1", text: "word ".repeat(60) })
  stop()
  messages.note({ from: "s1", to: "s2", text: "late" })
  assert.deepEqual(seen[0], {
    machineId: "local",
    from: "s1",
    to: "s2",
    text: "Done Tests pass, see the log",
  })
  assert.equal(seen.length, 2)
  assert.ok(seen[1]!.text.length <= 90 && seen[1]!.text.endsWith("…"))
})

void test("a message of another machine keeps that machine, and other events are no message", () => {
  const payload = { type: "agent_message", from: "s1", to: "s2", text: "Hi" }
  assert.deepEqual(parseAgentMessage("m_1", payload), {
    machineId: "m_1",
    from: "s1",
    to: "s2",
    text: "Hi",
  })
  assert.equal(
    parseAgentMessage("m_1", { ...payload, type: "agent_done" }),
    undefined
  )
  assert.equal(parseAgentMessage("m_1", { ...payload, to: 4 }), undefined)
})
