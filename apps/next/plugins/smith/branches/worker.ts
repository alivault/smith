import {
  allow,
  AssistantEntry,
  constant,
  type Context,
  deny,
  type FacetHost,
  invalid,
  type PersonId,
  type PiRoamPrincipal,
  until,
} from "@earendil-works/pi-roam/v1"
import {
  type ConversationKey,
  conversationId,
  conversationKey,
  INPUT_ENTRY,
  inputAuthor,
  inputChat,
  inputMentions,
} from "@earendil-works/pi-roam/v1/harness"
import { ROOT_MAIN, SAID_MAX } from "@earendil-works/pi-roam/v1/sessions"
import {
  AgentDoc,
  type ConversationId,
  defineDoc,
  type EntryId,
  type EntryRecord,
  InboxDoc,
  LiveDoc,
  type Tx,
  WorkerRuntime,
} from "@earendil-works/pi-roam/v1/worker"
import {
  SessionHarness,
  SessionSettings,
} from "@earendil-works/pi-roam/v1/worker/harness"
import { smith } from "../plugin.ts"
import { BranchWorker, type BranchView } from "./contract.ts"
import { type Copied, exportEntries, importEntries } from "./copy.ts"
import { matches } from "./guards.ts"

// One index for the whole session, not a rewindable conversation document.
// Never infer a valid restore target from a client-supplied conversation id.
const BranchIndex = defineDoc<{
  rows: { id: number; source: number; entry: number; after?: boolean }[]
}>({
  kind: smith.id("branches"),
  version: 1,
  scope: "session",
  initial: () => ({ rows: [] }),
  checkpointWhen: (_, __, info) => info.deltasSinceBase >= 32,
})
const refuse = () =>
  invalid(
    "args",
    "branches: unsupported message, busy session or stale selection; refresh and try again"
  )

/** Roam's inputDraft stores a sender block followed by what the person said.
 * Never flatten a mention, digest or image into a different prompt. */
export function editable(entry: EntryRecord, person: PersonId) {
  if (entry.kind !== INPUT_ENTRY || !entry.data || entry.model?.length !== 1)
    return
  const author = inputAuthor(entry)
  if (
    author?.kind !== "person" ||
    author.person !== person ||
    inputChat(entry) !== undefined ||
    inputMentions(entry).length !== 0
  )
    return
  const message = entry.model[0]
  if (
    message?.role !== "user" ||
    typeof message.content === "string" ||
    message.content.length !== 2
  )
    return
  const [sender, said] = message.content
  if (
    sender?.type !== "text" ||
    said?.type !== "text" ||
    !said.text.trim() ||
    said.text.length > SAID_MAX
  )
    return
  return said.text
}

async function busy(tx: Tx, id: ConversationId) {
  const live = await tx.doc(LiveDoc, id)
  if (
    live.run ||
    live.generation ||
    live.tools?.length ||
    live.nestedTools?.length ||
    live.compactions?.length ||
    (await tx.doc(InboxDoc, id)).items.length
  )
    return true
  // Also reject delayed/background work and live subagents in this session.
  for (const status of [
    "running",
    "pending",
    "waiting",
    "sleeping",
    "completing",
  ] as const) {
    if ((await tx.scanTasks({ status }, 1)).items.length) return true
  }
  return false
}

// A plain fork inherits the committed entry, not a reconstruction of its
// contents. Never open attachment paths, export bytes or expose mention
// subjects, chat digests, reasoning, hidden tools, or provider metadata.
function preview(
  entry: EntryRecord,
  person: PersonId
): BranchView["messages"][number] | undefined {
  const message = entry.model?.[0]
  if (!message || entry.model?.length !== 1) return
  const id = entry.id
  if (AssistantEntry.is(entry) && message.role === "assistant") {
    // Don't strand an unfinished tool call without its result on a branch.
    if (
      message.stopReason !== "stop" ||
      message.content.some((part) => part.type === "toolCall")
    )
      return
    let text = ""
    for (const part of message.content) {
      if (part.type === "text" && !("redacted" in part && part.redacted))
        text += part.text.slice(0, 1000 - text.length)
      if (text.length >= 1000) break
    }
    if (!text.trim()) return
    return { entry: id, kind: "assistant", text }
  }
  if (
    entry.kind !== INPUT_ENTRY ||
    !entry.data ||
    message.role !== "user" ||
    typeof message.content === "string"
  )
    return
  const author = inputAuthor(entry)
  if (author?.kind !== "person" || author.person !== person) return
  const text = editable(entry, person)
  if (text !== undefined)
    return { entry: id, kind: "editable", text: text.slice(0, 1000) }
  const images = message.content.filter((part) => part.type === "image").length
  if (images)
    return {
      entry: id,
      kind: "user",
      text: `Message with ${images} image${images === 1 ? "" : "s"}`,
    }
  if (inputMentions(entry).length || inputChat(entry))
    return {
      entry: id,
      kind: "user",
      text: "Message with mentions or chat context",
    }
}

async function messages(
  tx: Tx,
  id: ConversationId,
  person: PersonId,
  maxEntry?: number
) {
  const messages: BranchView["messages"] = []
  let size = 0
  // Limit both the amount read and the preview sent to the pane. Numeric
  // entry bounds follow Durable's inclusive fork-aware history, including gaps.
  let before = maxEntry as EntryId | undefined
  for (let page = 0; page < 16; page++) {
    const { items, next } = await tx.scanEntries(
      { conversationId: id, ...(before ? { maxEntryId: before } : {}) },
      32
    )
    for (const [i, entry] of items.entries()) {
      const row = preview(entry, person)
      if (row) {
        messages.push(row)
        size += row.text.length
        if (messages.length >= 100 || size >= 64000)
          return {
            messages,
            ...(entry.id > 1 && (i + 1 < items.length || next !== undefined)
              ? { older: entry.id - 1 }
              : {}),
          }
      }
    }
    const last = items.at(-1)
    if (!last || last.id <= 1 || next === undefined) return { messages }
    before = (last.id - 1) as EntryId
  }
  return { messages, older: before }
}

type Position = { main: ConversationKey; head: number }
export async function branchState(
  tx: Tx,
  main: ConversationKey,
  active: () => boolean
) {
  const id = conversationId(main)
  const record = await tx.conversation(id)
  if (!record || record.owner !== undefined) throw refuse()
  const index = await tx.doc(BranchIndex)
  const known = (key: ConversationKey) =>
    key === ROOT_MAIN || index.rows.some((row) => String(row.id) === key)
  if (!known(main)) throw refuse()
  const head = (await tx.latestEntryId(id)) ?? 0
  const blocked = await busy(tx, id)
  const ready = (expected: Position) => {
    if (!matches(main, head, expected) || blocked || active()) throw refuse()
  }
  return {
    async list(person: PersonId, maxEntry?: number): Promise<BranchView> {
      const branches = [
        { conversation: ROOT_MAIN, label: "Original" },
        ...index.rows.map((row) => ({
          conversation: conversationKey(row.id as ConversationId),
          label: `Branch ${row.id} · from ${row.source}, ${row.after ? "after" : "before"} message ${row.entry}`,
        })),
      ]
      return {
        main,
        head,
        busy: blocked || active(),
        branches,
        ...(await messages(tx, id, person, maxEntry)),
      }
    },
    async prepare(
      args: Position & { entry: number; person: PersonId; after?: boolean }
    ) {
      ready(args)
      // Inclusive ancestry, including raw entries not shown by the transcript.
      const [input, previous] = (
        await tx.scanEntries(
          {
            conversationId: id,
            maxEntryId: args.entry as EntryId,
            order: "descending",
          },
          2
        )
      ).items
      if (!input || input.id !== args.entry) throw refuse()
      if (args.after && !preview(input, args.person)) throw refuse()
      const text = args.after ? "" : editable(input, args.person)
      if (text === undefined) throw refuse()
      const ownership = { ownership: { kind: "ownerless" } } as const
      const agent = await tx.doc(AgentDoc, id)
      ready(args)
      const through = args.after ? input : previous
      const child = through
        ? await tx.forkConversation(id, through.id, ownership)
        : await tx.createConversation(ownership)
      // Keep current model, thinking, tool restrictions and compaction policy,
      // even for the first message (an empty ownerless conversation).
      const childAgent = await tx.doc(AgentDoc, child.id)
      for (const key of Object.keys(childAgent))
        Reflect.deleteProperty(childAgent, key)
      Object.assign(childAgent, JSON.parse(JSON.stringify(agent)))
      index.rows.push({
        id: child.id,
        source: id,
        entry: input.id,
        ...(args.after ? { after: true } : {}),
      })
      ready(args)
      return { conversation: conversationKey(child.id), text }
    },
    copy(args: Position & { after: number }) {
      ready(args)
      return exportEntries(tx, id, args.after)
    },
    paste(entries: readonly Copied[], done: boolean) {
      if (main !== ROOT_MAIN || blocked || active()) throw refuse()
      return importEntries(tx, id, entries, done)
    },
    async check(args: Position & { conversation: ConversationKey }) {
      ready(args)
      if (args.conversation === main || !known(args.conversation))
        throw refuse()
      const target = conversationId(args.conversation)
      const found = await tx.conversation(target)
      if (!found || found.owner !== undefined || (await busy(tx, target)))
        throw refuse()
      ready(args)
      return null
    },
  }
}

export function serveBranchWorker(host: FacetHost<PiRoamPrincipal>) {
  host.serve(
    BranchWorker,
    ({ session }, _principal, _admission, self) => {
      const harness = self.registry(SessionHarness)
      const settings = self.registry(SessionSettings)
      const runtime = self.registry(WorkerRuntime)
      type State = Awaited<ReturnType<typeof branchState>>
      async function run<T>(ctx: Context, work: (state: State) => Promise<T>) {
        const open = await until(harness, (v) => v !== undefined, ctx)
        const known = await until(settings, (v) => v !== undefined, ctx)
        if (
          !open ||
          open.closing ||
          !known?.known ||
          known.ended ||
          runtime.value.session !== session
        )
          throw refuse()
        const active = () =>
          open.closing ||
          open.active.value ||
          settings.value !== known ||
          harness.value !== open
        return open.durable.commit(
          async (tx) => work(await branchState(tx, known.main, active)),
          ctx
        )
      }
      return {
        list: ({ person, maxEntry }, ctx) =>
          run(ctx, (state) => state.list(person, maxEntry)),
        prepare: (args, ctx) => run(ctx, (state) => state.prepare(args)),
        check: (args, ctx) => run(ctx, (state) => state.check(args)),
        copy: (args, ctx) =>
          run(ctx, async (state) => {
            const { entries, done } = await state.copy(args)
            return {
              entries: JSON.stringify(entries),
              last: entries.at(-1)?.id ?? args.after,
              done,
            }
          }),
        paste: ({ entries, done }, ctx) =>
          run(ctx, async (state) => {
            await state.paste(JSON.parse(entries) as Copied[], done)
            return null
          }),
      }
    },
    {
      admit: (_args, principal) =>
        constant(
          principal.kind === "server"
            ? allow({})
            : deny("branches: only the server may reach the worker")
        ),
    }
  )
}
