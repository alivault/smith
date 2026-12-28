import { describe, expect, test } from "vite-plus/test"

import {
  assistantBlockDescriptors,
  assistantBlockIsVisible,
  assistantBlockRenderKeys,
  assistantBlockRuns,
  reconcileAssistantBlockDescriptors,
  type AssistantConversationBlock,
} from "./assistant-blocks"

function tool(
  callId: string,
  name: string | undefined,
  args: unknown,
  running = false
): AssistantConversationBlock {
  return {
    type: "tool",
    blockKey: `m1:tool:${callId}`,
    callId,
    ...(name ? { name } : {}),
    args,
    output: "",
    isError: false,
    running,
  }
}

const turn: Array<AssistantConversationBlock> = [
  tool("c1", "read", { path: "src/a.ts" }),
  tool("c2", "grep", { pattern: "TODO", path: "src" }),
  tool("c3", "bash", { command: "rg -n foo" }),
  tool("c4", "bash", { command: "pnpm test" }),
  { type: "text", text: "Done." },
]

const visible = (
  blocks: Array<AssistantConversationBlock>,
  hideToolBlocks = false
) =>
  blocks.filter((block) =>
    assistantBlockIsVisible({ block, hideThinking: false, hideToolBlocks })
  )

describe("assistant block rows", () => {
  test("each explore call has its own row, as other tool calls", () => {
    const keys = assistantBlockRenderKeys(turn)
    expect(assistantBlockDescriptors(turn, keys)).toEqual([
      { key: "m1:tool:c1", blockType: "tool" },
      { key: "m1:tool:c2", blockType: "tool" },
      { key: "m1:tool:c3", blockType: "tool" },
      { key: "m1:tool:c4", blockType: "tool" },
      { key: "text:Done.", blockType: "text" },
    ])
  })

  test("a tool call shows as soon as it starts to stream", () => {
    expect(visible([tool("c5", "bash", '{"command":"r', true)])).toHaveLength(1)
    expect(visible([tool("c6", "bash", undefined, true)])).toHaveLength(1)
    expect(visible([tool("c7", undefined, undefined, true)])).toHaveLength(1)
  })

  test("hidden tool blocks hide all tool calls", () => {
    expect(visible(turn, true)).toEqual([turn[4]])
  })

  test("rows keep their objects while a call streams", () => {
    const streaming = [tool("c1", "read", { path: "src/a.ts" }, true)]
    const first = assistantBlockDescriptors(
      streaming,
      assistantBlockRenderKeys(streaming)
    )
    const finished = [tool("c1", "read", { path: "src/a.ts" })]
    const same = reconcileAssistantBlockDescriptors(
      first,
      assistantBlockDescriptors(finished, assistantBlockRenderKeys(finished))
    )
    expect(same).toBe(first)

    const next = [...finished, tool("c2", "grep", { pattern: "x" }, true)]
    const grown = reconcileAssistantBlockDescriptors(
      first,
      assistantBlockDescriptors(next, assistantBlockRenderKeys(next))
    )
    expect(grown[0]).toBe(first[0])
    expect(grown).toHaveLength(2)
  })
})

describe("assistantBlockRuns", () => {
  const text = (value: string): AssistantConversationBlock => ({
    type: "text",
    text: value,
  })
  const thinking: AssistantConversationBlock = { type: "thinking", text: "Hm" }
  /** Steps as "2+1" (steps and texts of a run), other blocks as "-". */
  const runs = (
    blocks: Array<AssistantConversationBlock>,
    options: { hideThinking?: boolean; working?: boolean } = {}
  ) =>
    assistantBlockRuns(
      assistantBlockDescriptors(
        blocks,
        assistantBlockRenderKeys(blocks),
        (block) => block.name === "ask_user"
      ),
      { hideThinking: true, working: true, ...options }
    ).map((run) => {
      if (!run.steps) return "-"
      const texts = run.blocks.filter((block) => block.blockType === "text")
      return `${run.blocks.length - texts.length}+${texts.length}`
    })
  const bash = (id: string) => tool(id, "bash", {})

  test("short texts between steps are in the run", () => {
    const blocks = [text("I look."), thinking, bash("1"), text("Now this.")]
    expect(runs(blocks)).toEqual(["2+2"])
    expect(runs([...blocks, bash("2")])).toEqual(["3+2"])
    expect(runs([...blocks, bash("2")], { working: false })).toEqual(["3+2"])
  })

  test("the text at the end is an answer when it is long or the turn ended", () => {
    const steps = [bash("1"), bash("2")]
    expect(runs([...steps, text("Done.")], { working: false })).toEqual([
      "2+0",
      "-",
    ])
    expect(runs([...steps, text("Done.\n\nIt")])).toEqual(["2+0", "-"])
    expect(runs([...steps, text("a".repeat(241))])).toEqual(["2+0", "-"])
    expect(runs([...steps, text("Done.\n\nIt"), bash("3")])).toEqual(["3+1"])
  })

  test("a text without steps shows", () => {
    expect(runs([text("Hello.")])).toEqual(["-"])
  })

  test("the text before a question stays", () => {
    expect(
      runs([bash("1"), text("Two ways."), tool("2", "ask_user", {}), bash("3")])
    ).toEqual(["1+0", "-", "-", "1+0"])
  })

  test("shown thinking is not a step", () => {
    expect(
      runs([bash("1"), thinking, bash("2")], { hideThinking: false })
    ).toEqual(["1+0", "-", "1+0"])
  })
})
