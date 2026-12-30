import assert from "node:assert/strict"
import { mkdir, rm, writeFile } from "node:fs/promises"
import { join } from "node:path"
import { test } from "node:test"

import type { ConversationId, Harness } from "@earendil-works/pi-durable"

import { questionText, questionView } from "../src/core/question-text.ts"
import { DEFAULT_SETTINGS } from "../src/core/settings.ts"
import {
  answerQuestion,
  createAskExtension,
  pendingQuestions,
  QuestionsDoc,
  type QuestionsState,
} from "../src/extensions/ask.ts"
import { HostBridge, type HostServices } from "../src/extensions/host.ts"
import { QuestionImages } from "../src/services/question-images.ts"
import {
  ctx,
  lastToolResult,
  openHarness,
  tempDir,
  TEST_MODEL,
} from "./support.ts"

const PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==",
  "base64"
)

async function waitFor<T>(read: () => Promise<T | undefined>, ms = 5000) {
  const deadline = Date.now() + ms
  while (Date.now() < deadline) {
    const value = await read()
    if (value !== undefined) return value
    await new Promise((done) => setTimeout(done, 20))
  }
  throw new Error("Timed out")
}

async function workspace() {
  const root = await tempDir("smith-ask-images-test-")
  const cwd = join(root, "project")
  await mkdir(cwd)
  await writeFile(join(cwd, "a.png"), PNG)
  await writeFile(join(cwd, "b.svg"), "<svg/>")
  await writeFile(join(cwd, "notes.txt"), "text")
  return { root, cwd, images: new QuestionImages(join(root, "copies")) }
}

void test("a question keeps copies of its images", async () => {
  const { cwd, images } = await workspace()
  const files = await images.keep(cwd, ["a.png", join(cwd, "b.svg"), "a.png"])
  assert.deepEqual(Object.keys(files), ["a.png", join(cwd, "b.svg")])
  const png = files["a.png"]!
  assert.deepEqual(
    [png.path, png.width, png.height],
    [join(cwd, "a.png"), 1, 1]
  )
  const key = png.url.split("/").at(-1)!
  await rm(join(cwd, "a.png"))
  assert.equal((await images.find(key))?.mimeType, "image/png")
  assert.equal(await images.find("../a.png"), undefined)
  await assert.rejects(images.keep(cwd, ["a.png"]), /Image not found: a\.png/)
  await assert.rejects(images.keep(cwd, ["notes.txt"]), /Not an image/)
})

void test("another agent gets the absolute paths of the images", () => {
  const text = questionText([
    questionView({
      prompt: "Which one?",
      kind: "choice",
      options: [{ label: "A", image: "a.png" }, { label: "B" }],
      images: ["now.png"],
      imageFiles: {
        "a.png": { path: "/p/a.png" },
        "now.png": { path: "/p/now.png" },
      },
    }),
  ])
  assert.match(text, /- A \(image: \/p\/a\.png\)\n- B/)
  assert.match(text, /Images: \/p\/now\.png/)
})

void test("ask_user shows images, also after a restart without the files", async () => {
  const { root, cwd, images } = await workspace()
  const calls = [
    { question: "Which?", options: [{ label: "A", image: "gone.png" }] },
    {
      question: "Which?",
      options: [{ label: "A", image: "a.png" }, "Neither"],
    },
  ]
  const results: string[] = []
  const open = async () => {
    const host = new HostBridge()
    const harness = await openHarness(
      join(root, "db.sqlite"),
      [createAskExtension(host)],
      (messages) => {
        const result = lastToolResult(messages)
        if (result !== undefined) results.push(result)
        const next = calls.shift()
        return next
          ? { tools: [{ name: "ask_user", arguments: next }] }
          : { text: "done" }
      },
      cwd
    )
    host.bind({
      agents: {} as HostServices["agents"],
      events: { push: () => undefined },
      terminals: {} as HostServices["terminals"],
      harness,
      settings: () => ({ ...DEFAULT_SETTINGS }),
      dataDir: root,
      questionImages: images,
    })
    return harness
  }
  const pending = (harness: Harness, id: ConversationId) =>
    waitFor(async () => {
      const state = await harness.snapshot(QuestionsDoc, id, ctx)
      return pendingQuestions(state as QuestionsState | undefined)[0]
    })

  let harness = await open()
  let id: ConversationId
  try {
    const conversation = await harness.createConversation(
      { ownership: { kind: "ownerless" }, agent: { model: TEST_MODEL, cwd } },
      ctx
    )
    id = conversation.id
    await conversation.submit({ type: "input", content: "ask me" }, ctx)
    const question = await pending(harness, id)
    // The first call named a file that does not exist: the model hears it.
    assert.match(results[0] ?? "", /Image not found: gone\.png/)
    assert.match(
      question.imageFiles?.["a.png"]?.url ?? "",
      /^\/api\/question-image\/[0-9a-f]{64}$/
    )
  } finally {
    await harness.close(ctx)
  }

  await rm(join(cwd, "a.png"))
  harness = await open()
  try {
    const conversation = (await harness.conversation(id, ctx))!
    const question = await pending(harness, id)
    assert.ok(question.imageFiles?.["a.png"])
    await answerQuestion(harness, id, question.id, "A", "ui", ctx)
    await conversation.waitForIdle(ctx)
    assert.match(results.at(-1) ?? "", /The user answered: A/)
    const { entries } = await conversation.context(ctx)
    assert.match(JSON.stringify(entries), /question-image/)
  } finally {
    await harness.close(ctx)
  }
})
