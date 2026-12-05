/**
 * The server keeps a copy of each client's items (`applyClientDelta` in
 * `server/src/core/client-items.ts`), so a state sync can be a patch. The
 * copy must change the same way as the client's items here.
 */
import { describe, expect, it } from "vite-plus/test"

import { applyClientDelta } from "../../../server/src/core/client-items.ts"
import type { ConversationDeltaEvent, ConversationItem } from "@/lib/smith"
import { applyConversationDelta } from "@/lib/smith/sync"

type Operations = ConversationDeltaEvent["operations"]

/** The items without `renderKey`: only the client sets it. */
function comparable(items: Array<ConversationItem>) {
  return JSON.parse(
    JSON.stringify(items, (key, value: unknown) =>
      key === "renderKey" ? undefined : value
    )
  ) as unknown
}

const committed: Array<ConversationItem> = [
  { kind: "user", itemKey: "entry:1", text: "go", images: [] },
  {
    kind: "assistant",
    itemKey: "entry:2",
    blocks: [
      {
        type: "tool",
        blockKey: "entry:2:tool:a",
        callId: "a",
        name: "bash",
        args: {},
        output: "",
        isError: false,
        running: true,
        startedAt: 1_000,
      },
    ],
    streaming: false,
    done: true,
  },
]

const steps: Array<Operations> = [
  [{ op: "updateTool", callId: "a", output: "line 1\n", running: true }],
  [
    {
      op: "appendBlock",
      contentIndex: 0,
      blockKey: "s:thinking:0",
      blockType: "thinking",
      delta: "Let me ",
    },
  ],
  [
    {
      op: "replaceBlock",
      contentIndex: 0,
      block: {
        type: "thinking",
        blockKey: "s:thinking:0",
        text: "Let me ",
        startedAt: 1_000,
      },
    },
    // An append keeps the block's start.
    {
      op: "appendBlock",
      contentIndex: 0,
      blockKey: "s:thinking:0",
      blockType: "thinking",
      delta: "think.",
    },
    {
      op: "appendBlock",
      contentIndex: 1,
      blockKey: "s:text:1",
      blockType: "text",
      delta: "Hello",
    },
  ],
  [
    {
      op: "replaceBlock",
      contentIndex: 1,
      block: { type: "text", blockKey: "s:text:1", text: "Hello there" },
    },
  ],
  [
    {
      op: "replaceBlock",
      contentIndex: 2,
      block: {
        type: "tool",
        blockKey: "s:tool:b",
        callId: "b",
        name: "bash",
        args: { command: "ls" },
        output: "",
        isError: false,
        running: true,
      },
    },
  ],
  [{ op: "updateTool", callId: "b", output: "file\n", running: true }],
  // A thinking block whose signature says narration turns into text in
  // place, and appends keep its narration flag.
  [
    {
      op: "appendBlock",
      contentIndex: 3,
      blockKey: "s:part:3:thinking",
      blockType: "thinking",
      delta: "Here are",
    },
  ],
  [
    {
      op: "replaceBlock",
      contentIndex: 3,
      block: {
        type: "text",
        blockKey: "s:part:3:thinking",
        text: "Here are the steps.",
        narration: true,
      },
    },
  ],
  [
    {
      op: "appendBlock",
      contentIndex: 3,
      blockKey: "s:part:3:thinking",
      blockType: "text",
      delta: " More.",
    },
  ],
  [
    {
      op: "updateTool",
      callId: "a",
      output: "line 1\nline 2\n",
      running: false,
    },
  ],
  [
    {
      op: "replaceItem",
      item: {
        kind: "assistant",
        itemKey: "streaming",
        renderKey: "streaming",
        blocks: [{ type: "text", blockKey: "s:text:0", text: "New" }],
        streaming: true,
        done: false,
      },
    },
  ],
  [
    {
      op: "appendBlock",
      contentIndex: 0,
      blockKey: "s:text:0",
      blockType: "text",
      delta: " answer",
    },
  ],
]

describe("the server's copy of the client items", () => {
  it("changes the same way as the client's items", () => {
    let client = committed
    let server: Array<ConversationItem> = committed
    for (const operations of steps) {
      client = applyConversationDelta(client, {
        type: "conversation_delta",
        agentId: "s1",
        operations,
      })
      const next = applyClientDelta(server as never, operations as never)
      expect(next).toBeDefined()
      server = next as unknown as Array<ConversationItem>
      expect(comparable(server)).toEqual(comparable(client))
    }
  })

  it("turns a streaming thinking block into narration text in place", () => {
    let client = committed
    for (const operations of steps.slice(0, 9)) {
      client = applyConversationDelta(client, {
        type: "conversation_delta",
        agentId: "s1",
        operations,
      })
    }
    const streaming = client.at(-1)
    const blocks = streaming?.kind === "assistant" ? streaming.blocks : []
    expect(blocks).toHaveLength(4)
    expect(blocks[3]).toMatchObject({
      type: "text",
      text: "Here are the steps. More.",
      narration: true,
    })
  })

  it("keeps a thinking block's times when text is appended", () => {
    let client = committed
    for (const operations of steps.slice(0, 3)) {
      client = applyConversationDelta(client, {
        type: "conversation_delta",
        agentId: "s1",
        operations,
      })
    }
    const streaming = client.at(-1)
    const thinking =
      streaming?.kind === "assistant" ? streaming.blocks[0] : undefined
    expect(thinking).toMatchObject({
      type: "thinking",
      text: "Let me think.",
      startedAt: 1_000,
    })
  })
})
