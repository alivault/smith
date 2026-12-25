import type { JsonValue } from "@earendil-works/pi-roam/v1"
import {
  type ConversationId,
  defineDoc,
  type EntryId,
  type EntryRecord,
  type Tx,
} from "@earendil-works/pi-roam/v1/worker"
import { smith } from "../plugin.ts"

/** An entry as it goes from one agent to another: without who and where. */
export type Copied = Pick<
  EntryRecord,
  "id" | "kind" | "model" | "data" | "head" | "edits"
>
const pageBytes = 2_000_000

/** Entries after `after`, oldest first, as many as one message may hold. */
export async function exportEntries(tx: Tx, id: ConversationId, after: number) {
  const { items } = await tx.scanEntries(
    {
      conversationId: id,
      minEntryId: (after + 1) as EntryId,
      order: "ascending",
    },
    64
  )
  const entries: Copied[] = []
  let size = 0
  for (const { id, kind, model, data, head, edits } of items) {
    const copy: Copied = {
      id,
      kind,
      ...(model === undefined ? {} : { model }),
      ...(data === undefined ? {} : { data }),
      ...(head === undefined ? {} : { head }),
      ...(edits === undefined ? {} : { edits }),
    }
    size += JSON.stringify(copy).length
    // At least one, however large.
    if (entries.length && size > pageBytes) break
    entries.push(copy)
  }
  return { entries, done: entries.length === items.length && items.length < 64 }
}

// Where each copied entry went, until the copy is whole.
const Copy = defineDoc<{ ids: Record<string, number>; done: boolean }>({
  kind: smith.id("copy"),
  version: 1,
  scope: "session",
  initial: () => ({ ids: {}, done: false }),
  checkpointWhen: () => true,
})

/**
 * Appends them to a new agent. What an entry says about others (where the
 * context starts, what was left out) is said about their copies.
 */
export async function importEntries(
  tx: Tx,
  id: ConversationId,
  entries: readonly Copied[],
  last: boolean
) {
  const doc = await tx.doc(Copy)
  const empty = Object.keys(doc.ids).length === 0
  if (doc.done || (empty && (await tx.latestEntryId(id)) !== undefined))
    throw new Error("Only a new agent takes a copy")
  const to = (entry: number) => doc.ids[String(entry)] as EntryId | undefined
  for (const entry of entries) {
    const head =
      entry.head === undefined
        ? undefined
        : entry.head === entry.id
          ? ("self" as const)
          : to(entry.head)
    if (entry.head !== undefined && head === undefined)
      throw new Error("The copy misses an earlier entry")
    const edits = entry.edits?.flatMap((edit) => {
      const target = to(edit.target)
      return target === undefined ? [] : [{ ...edit, target }]
    })
    const made = await tx.appendEntry(id, {
      kind: entry.kind,
      ...(entry.model === undefined ? {} : { model: entry.model }),
      ...(entry.data === undefined ? {} : { data: entry.data as JsonValue }),
      ...(head === undefined ? {} : { head }),
      ...(edits?.length ? { edits } : {}),
    })
    doc.ids[String(entry.id)] = made.id
  }
  if (last) {
    doc.done = true
    doc.ids = {}
  }
}
