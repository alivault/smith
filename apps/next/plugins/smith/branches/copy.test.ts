import assert from "node:assert/strict"
import test from "node:test"
import { BACKGROUND_CONTEXT as ctx } from "@earendil-works/pi-roam/v1"
import {
  createRegistry,
  type EntryDraft,
  type EntryId,
  Harness,
  MemoryStorage,
} from "@earendil-works/pi-roam/v1/worker"
import { exportEntries, importEntries } from "./copy.ts"

async function agent() {
  const h = await Harness.open(
    new MemoryStorage(),
    {
      registry: createRegistry(),
      models: () => {
        throw Error("unexpected model request")
      },
    },
    ctx
  )
  const { id } = await h.root(ctx)
  const append = (value: EntryDraft) =>
    h.commit((tx) => tx.appendEntry(id, value), ctx)
  return { h, id, append }
}
const said = (text: string): EntryDraft => ({
  kind: "test.said",
  data: { text },
  model: [{ role: "user", timestamp: 1, content: text }],
})
type Agent = Awaited<ReturnType<typeof agent>>
async function copy(from: Agent, to: Agent) {
  let after = 0
  let pages = 0
  for (;;) {
    const page = await from.h.commit(
      (tx) => exportEntries(tx, from.id, after),
      ctx
    )
    pages++
    const entries = JSON.parse(JSON.stringify(page.entries))
    await to.h.commit((tx) => importEntries(tx, to.id, entries, page.done), ctx)
    if (page.done) return pages
    after = page.entries.at(-1)!.id
  }
}
async function context({ h, id }: Agent) {
  const talk = await h.conversation(id, ctx)
  return (await talk!.context(ctx)).messages.map((each) => each.content)
}

test("the model sees in a copy what it saw in the original", async (t) => {
  const from = await agent()
  const to = await agent()
  t.after(() => Promise.all([from.h.close(ctx), to.h.close(ctx)]))
  // Other numbers there, as in any agent that did something first.
  await to.h.commit(async (tx) => {
    const other = await tx.createConversation({
      ownership: { kind: "ownerless" },
    })
    for (let i = 0; i < 5; i++) await tx.appendEntry(other.id, said("other"))
  }, ctx)
  await from.append(said("before the summary"))
  const kept = await from.append(said("kept"))
  await from.append({ ...said("summary"), head: kept.id })
  const wrong = await from.append(said("left out"))
  await from.append({
    kind: "test.edit",
    edits: [{ target: wrong.id, action: "omit" }],
  })
  for (let i = 0; i < 70; i++) await from.append(said(`more ${i}`))
  assert.equal(await copy(from, to), 2)
  const expected = await context(from)
  assert.ok(expected.includes("kept") && !expected.includes("left out"))
  assert.ok(!expected.includes("before the summary"))
  assert.deepEqual(await context(to), expected)
  // Whole: it takes no second copy, and what is said next is only there.
  await assert.rejects(copy(from, to))
  await to.append(said("only here"))
  assert.equal((await context(to)).length, (await context(from)).length + 1)
})
test("an agent that said something, or a hole, is refused", async (t) => {
  const from = await agent()
  const to = await agent()
  t.after(() => Promise.all([from.h.close(ctx), to.h.close(ctx)]))
  await from.append(said("one"))
  await to.append(said("own"))
  await assert.rejects(copy(from, to), /new agent/)
  const fresh = await agent()
  t.after(() => fresh.h.close(ctx))
  await assert.rejects(
    fresh.h.commit(
      (tx) =>
        importEntries(
          tx,
          fresh.id,
          [{ id: 9 as EntryId, kind: "x", head: 4 as EntryId }],
          true
        ),
      ctx
    ),
    /misses/
  )
})
