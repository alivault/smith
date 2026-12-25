import assert from "node:assert/strict"
import test from "node:test"
import {
  BACKGROUND_CONTEXT as ctx,
  AssistantEntry,
  type PersonId,
} from "@earendil-works/pi-roam/v1"
import {
  type ConversationKey,
  conversationId,
  inputDraft,
} from "@earendil-works/pi-roam/v1/harness"
import { ROOT_MAIN } from "@earendil-works/pi-roam/v1/sessions"
import {
  AgentDoc,
  createRegistry,
  type EntryDraft,
  Harness,
  MemoryStorage,
} from "@earendil-works/pi-roam/v1/worker"
import { mayBranch, Switches } from "./guards.ts"
import { branchState } from "./worker.ts"

const person = "person-a" as PersonId
const other = "person-b" as PersonId
const author = { kind: "person", person, name: "Person" } as const
function input(text: string): EntryDraft {
  const value = inputDraft(author, text, [])
  return {
    ...value.entry,
    model: [{ role: "user", timestamp: 10, content: [...value.content] }],
  }
}
async function setup() {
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
  const root = await h.root(ctx)
  const append = (value: EntryDraft) =>
    h.commit((tx) => tx.appendEntry(root.id, value), ctx)
  const first = await append(input("first"))
  const marker = await append({ kind: "test.marker" })
  const last = await append(input("  second  "))
  const main = ROOT_MAIN
  const position = { main, head: last.id }
  const edit = { ...position, person, entry: last.id }
  const run = <T>(
    work: (s: Awaited<ReturnType<typeof branchState>>) => Promise<T>,
    key = main,
    busy = false
  ) => h.commit(async (tx) => work(await branchState(tx, key, () => busy)), ctx)
  return { h, root, append, first, marker, last, position, edit, run }
}

test("only owners with all session permissions can switch; reject concurrent changes, release on failure", async () => {
  const ticks = ["read", "send", "configure"]
  assert.ok(mayBranch(true, ticks))
  assert.ok(!mayBranch(false, ticks))
  for (const tick of ticks)
    assert.ok(
      !mayBranch(
        true,
        ticks.filter((value) => value !== tick)
      )
    )
  const mutex = new Switches()
  const busy = () => Error("busy")
  await assert.rejects(
    mutex.run(
      "A",
      async () => {
        await assert.rejects(
          mutex.run("A", async () => 0, busy),
          /busy/
        )
        assert.equal(await mutex.run("B", async () => 1, busy), 1)
        throw Error("interrupted")
      },
      busy
    ),
    /interrupted/
  )
  assert.equal(await mutex.run("A", async () => 2, busy), 2)
})

test("real Durable branches retain original, inherit raw predecessor and can be restored", async (t) => {
  const { h, run, edit, first, marker, last, root } = await setup()
  t.after(() => h.close(ctx))
  await h.commit(async (tx) => {
    ;(await tx.doc(AgentDoc, root.id)).tools = ["read"]
  }, ctx)
  const child = await run((s) => s.prepare(edit))
  assert.equal(child.text, "  second  ")
  const current = await run((s) => s.list(person), child.conversation)
  assert.equal(current.head, marker.id)
  assert.deepEqual(current.messages, [
    { entry: first.id, kind: "editable", text: "first" },
  ])
  assert.equal(current.branches.length, 2)
  assert.deepEqual(
    (await h.snapshot(AgentDoc, conversationId(child.conversation), ctx))
      ?.tools,
    ["read"]
  )
  await run(
    (s) =>
      s.check({
        main: child.conversation,
        head: marker.id,
        conversation: ROOT_MAIN,
      }),
    child.conversation
  )
  assert.equal((await run((s) => s.list(person))).head, last.id)
  const blank = await run(
    (s) =>
      s.prepare({
        main: child.conversation,
        head: marker.id,
        entry: first.id,
        person,
      }),
    child.conversation
  )
  assert.equal((await run((s) => s.list(person), blank.conversation)).head, 0)
})

test("fail closed for stale heads, busy state, unknown targets, non-owner input and non-text entries", async (t) => {
  const { h, run, edit, position, append, marker } = await setup()
  t.after(() => h.close(ctx))
  for (const bad of [
    { person: other },
    { entry: marker.id },
    { head: 0 },
    { main: "2" as ConversationKey },
  ])
    await assert.rejects(run((s) => s.prepare({ ...edit, ...bad })))
  await assert.rejects(run((s) => s.prepare(edit), ROOT_MAIN, true))
  const unrelated = await h.createConversation(
    { ownership: { kind: "ownerless" } },
    ctx
  )
  await assert.rejects(
    run((s) =>
      s.check({
        ...position,
        conversation: String(unrelated.id) as ConversationKey,
      })
    )
  )
  const base = input("secret")
  const unsupported: EntryDraft[] = [
    { ...base, kind: "test.synthetic" },
    { ...base, data: { author, mentions: [{ blocks: 1 }] } },
    { ...base, data: { author, chat: { messages: 1 } } },
    {
      ...base,
      model: [
        {
          role: "user" as const,
          timestamp: 1,
          content: [
            { type: "text" as const, text: "sender" },
            { type: "image" as const, mimeType: "image/png", data: "AA==" },
          ],
        },
      ],
    },
  ]
  for (const value of unsupported) {
    const { id } = await append(value)
    await assert.rejects(
      run((s) => s.prepare({ ...edit, head: id, entry: id }))
    )
  }
  assert.deepEqual((await run((s) => s.list(other))).messages, [])
  assert.equal((await run((s) => s.list(person))).branches.length, 1)
})

test("a send racing the final activation check leaves both histories intact", async (t) => {
  const { h, run, edit, position, append, marker } = await setup()
  t.after(() => h.close(ctx))
  const child = await run((s) => s.prepare(edit))
  const change = { ...position, conversation: child.conversation }
  await run((s) => s.check(change))
  const newer = await append(input("new message"))
  await assert.rejects(run((s) => s.check(change)))
  const original = await run((s) => s.list(person))
  assert.equal(original.head, newer.id)
  assert.equal(original.messages[0]?.text, "new message")
  assert.deepEqual(
    original.branches.map((row) => row.conversation),
    [ROOT_MAIN, child.conversation]
  )
  assert.equal(
    (await run((s) => s.list(person), child.conversation)).head,
    marker.id
  )
  await run((s) => s.check({ ...change, head: newer.id }))
})

function reply(tool = false): EntryDraft {
  // The Durable fixture needs no provider, usage figures, or actual model call.
  return {
    kind: AssistantEntry.kind,
    model: [
      {
        role: "assistant",
        stopReason: "stop",
        content: [
          { type: "thinking", thinking: "private thoughts" },
          { type: "text", text: "Finished." },
          ...(tool
            ? [
                {
                  type: "toolCall",
                  name: "read",
                  arguments: { path: "/private/tool" },
                },
              ]
            : []),
        ],
      },
    ],
  } as unknown as EntryDraft
}

test("fork after an image preserves the exact committed attachment without exposing it, editing or sending", async (t) => {
  const { h, append, run, position } = await setup()
  t.after(() => h.close(ctx))
  const photo = await append({
    kind: input("photo").kind,
    data: {
      author,
      mentions: [{ blocks: 1, subject: { path: "/private/original.png" } }],
    },
    model: [
      {
        role: "user",
        timestamp: 5,
        content: [
          { type: "text", text: "hidden sender" },
          { type: "text", text: "@original.png" },
          { type: "image", mimeType: "image/png", data: "AA==" },
        ],
      },
    ],
  })
  const answer = await append(reply())
  const shown = await run((s) => s.list(person))
  assert.deepEqual(shown.messages.slice(0, 2), [
    { entry: answer.id, kind: "assistant", text: "Finished." },
    { entry: photo.id, kind: "user", text: "Message with 1 image" },
  ])
  assert.doesNotMatch(JSON.stringify(shown), /AA==|original.png|private|hidden/)
  const selected = { ...position, head: answer.id, entry: photo.id, person }
  await assert.rejects(run((s) => s.prepare(selected)))
  await assert.rejects(
    run((s) => s.prepare({ ...selected, after: true, person: other }))
  )
  const child = await run((s) => s.prepare({ ...selected, after: true }))
  assert.equal(child.text, "")
  const fork = await run((s) => s.list(person), child.conversation)
  assert.equal(fork.head, photo.id)
  assert.equal(fork.busy, false)
  const tail = await h.commit(
    (tx) =>
      tx.scanEntries({ conversationId: conversationId(child.conversation) }, 1),
    ctx
  )
  assert.deepEqual(tail.items[0], photo)
  assert.equal((await run((s) => s.list(person))).head, answer.id)
  await run(
    (s) =>
      s.check({
        main: child.conversation,
        head: photo.id,
        conversation: ROOT_MAIN,
      }),
    child.conversation
  )
})

test("completed assistant replies are fork-only; pending calls, hidden entries, stale and busy forks are refused", async (t) => {
  const { h, run, append, marker, edit } = await setup()
  t.after(() => h.close(ctx))
  const answer = await append(reply())
  const pending = await append(reply(true))
  const selection = { ...edit, head: pending.id, entry: answer.id, after: true }
  for (const bad of [
    { entry: marker.id },
    { entry: pending.id },
    { head: answer.id },
    { after: false },
  ])
    await assert.rejects(run((s) => s.prepare({ ...selection, ...bad })))
  await assert.rejects(run((s) => s.prepare(selection), ROOT_MAIN, true))
  const child = await run((s) => s.prepare(selection))
  const fork = await run((s) => s.list(person), child.conversation)
  assert.equal(fork.head, answer.id)
  assert.equal(fork.branches.length, 2)
  assert.equal(child.text, "")
  assert.match(fork.branches.at(-1)!.label, /after message/)
})

test("bounded previews let the owner reach older messages without skipping an entry or changing main", async (t) => {
  const { h, root, run, first } = await setup()
  t.after(() => h.close(ctx))
  await h.commit(async (tx) => {
    for (let i = 0; i < 105; i++)
      await tx.appendEntry(root.id, input(`message ${i}`))
  }, ctx)
  const recent = await run((s) => s.list(person))
  assert.equal(recent.messages.length, 100)
  assert.ok(recent.older)
  const earlier = await run((s) => s.list(person, recent.older))
  assert.equal(earlier.head, recent.head)
  assert.equal(earlier.messages.at(-1)?.entry, first.id)
  assert.equal(
    new Set([...recent.messages, ...earlier.messages].map((row) => row.entry))
      .size,
    107
  )
  assert.equal(earlier.older, undefined)
  assert.equal(earlier.branches.length, 1)
})
