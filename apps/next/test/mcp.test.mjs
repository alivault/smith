import assert from "node:assert/strict"
import test from "node:test"
import { Client } from "@modelcontextprotocol/sdk/client/index.js"
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js"
import { mcpServer } from "../lib/mcp.mjs"

for (const writes of [false, true])
  test(`MCP ${writes ? "control" : "read-only"} uses only validated local actions`, async (t) => {
    const calls = []
    const server = mcpServer(async (request) => {
      calls.push(request.payload)
      return { answer: { ok: true }, code: 0 }
    }, writes)
    const client = new Client({ name: "fixture", version: "1" })
    const [local, remote] = InMemoryTransport.createLinkedPair()
    t.after(async () => {
      await client.close()
      await server.close()
    })
    await server.connect(remote)
    await client.connect(local)
    const tools = (await client.listTools()).tools.map((t) => t.name)
    assert.equal(tools.includes("start_agent"), writes)
    assert.ok(tools.includes("search_agents"))
    const read = await client.callTool({
      name: "read_agent",
      arguments: { id: "abc" },
    })
    assert.ok(!read.isError)
    assert.deepEqual(calls, [{ action: "read", session: "abc" }])
    const inject = await client.callTool({
      name: "read_agent",
      arguments: { id: "abc", action: "send" },
    })
    assert.ok(inject.isError)
    assert.equal(calls.length, 1)
    const send = await client.callTool({
      name: "send_message",
      arguments: { id: "abc", message: "-" },
    })
    assert.equal(!send.isError, writes)
    if (writes)
      assert.deepEqual(calls.at(-1), {
        action: "send",
        session: "abc",
        message: "-",
      })
  })

for (const allowed of [false, true])
  test(`answer_agent ${allowed ? "accepts a specific question" : "is absent without --allow-control"}`, async (t) => {
    const requests = []
    const server = mcpServer(async (request) => {
      requests.push(request)
      if (request.payload.text === "private") throw Error("private")
      return { answer: { answered: true }, code: 0 }
    }, allowed)
    const client = new Client({ name: "fixture", version: "1" })
    const [local, remote] = InMemoryTransport.createLinkedPair()
    t.after(async () => {
      await client.close()
      await server.close()
    })
    await server.connect(remote)
    await client.connect(local)
    const tool = (await client.listTools()).tools.find(
      (t) => t.name === "answer_agent"
    )
    assert.equal(!!tool, allowed)
    const call = (args) =>
      client.callTool({
        name: "answer_agent",
        arguments: { id: "s", question_id: "q", text: "Grid", ...args },
      })
    const result = await call({ wait: true, timeout: 9 })
    assert.equal(!result.isError, allowed)
    if (!allowed) {
      assert.deepEqual(requests, [])
      return
    }
    assert.equal(tool.annotations.readOnlyHint, false)
    assert.deepEqual(requests, [
      {
        payload: {
          action: "answer",
          session: "s",
          questionId: "q",
          text: "Grid",
        },
        wait: true,
        timeout: 9,
      },
    ])
    for (const args of [{ question_id: "" }, { text: " " }, { action: "send" }])
      assert.ok((await call(args)).isError)
    assert.equal(requests.length, 1)
    const failed = await call({ text: "private" })
    assert.ok(failed.isError)
    assert.doesNotMatch(JSON.stringify(failed), /private/)
  })
