import { BACKGROUND_CONTEXT } from "@earendil-works/chord/context"
import type { JsonValue } from "@earendil-works/chord/json"
import {
  defineDoc,
  InboxDoc,
  type ConversationId,
  type Harness,
  type SubmissionId,
} from "@earendil-works/pi-durable"

import { agentMessageSender } from "../../../src/lib/smith/agent-notice.ts"
import { messageImages, messageText } from "./items.ts"

const ctx = BACKGROUND_CONTEXT

export type QueueOrigin = { from: string; at: number; reportId?: string }

export const QueueOriginsDoc = defineDoc<{
  items: Record<string, QueueOrigin>
}>({
  kind: "smith.queue-origins",
  checkpointWhen: () => false,
  version: 1,
  scope: "conversation",
  history: "latest",
  fork: "initial",
  initial: () => ({ items: {} }),
})

const MAX_ORIGINS = 200

export async function recordQueueOrigin(
  harness: Pick<Harness, "commit">,
  conversationId: ConversationId,
  submission: SubmissionId,
  origin: QueueOrigin
) {
  await harness.commit(async (tx) => {
    const draft = await tx.doc(QueueOriginsDoc, conversationId)
    draft.items[String(submission)] = { ...origin }
    const keys = Object.keys(draft.items)
    if (keys.length <= MAX_ORIGINS) return
    const oldest = keys
      .toSorted((a, b) => draft.items[a]!.at - draft.items[b]!.at)
      .slice(0, keys.length - MAX_ORIGINS)
    for (const key of oldest) delete draft.items[key]
  }, ctx)
}

export async function queueOrigins(
  harness: Pick<Harness, "snapshot">,
  conversationId: ConversationId
): Promise<Readonly<Record<string, QueueOrigin>>> {
  return (
    (await harness.snapshot(QueueOriginsDoc, conversationId, ctx))?.items ?? {}
  )
}

export function inferQueueOrigin(
  requestId: string | undefined,
  text: string
): string | undefined {
  const sender = agentMessageSender(text)
  if (sender) return sender
  const report = /^\[(?:Subagent|Agent) (\S+?): /.exec(text)
  if (report) return report[1]
  if (requestId?.startsWith("hub:")) return "external"
  return undefined
}

export type QueuedItem = {
  itemId: string
  mode: "steer" | "followUp"
  text: string
  images: number
  from?: string
  at?: number
  held: boolean
}

export type HeldQueueItem = {
  id: number
  mode: "steer" | "followUp"
  content: JsonValue
  requestId?: string
  from?: string
  at?: number
}

export async function withdrawInboxReports(
  harness: Harness,
  id: ConversationId,
  matches: (requestId: string) => boolean
) {
  const inbox = await harness.snapshot(InboxDoc, id, ctx)
  if (!inbox?.items.length) return
  const origins = await queueOrigins(harness, id)
  for (const item of inbox.items) {
    if (item.mode === "write") continue
    const request =
      origins[String(item.id)]?.reportId ??
      (await harness.commit((tx) => tx.submission(item.id), ctx))?.requestId
    if (request?.startsWith("report:") && matches(request))
      await harness.abortSubmission(item.id, ctx, id)
  }
}

function contentText(content: unknown) {
  return messageText({ content } as never)
}

function contentImages(content: unknown) {
  return messageImages({ content } as never).length
}

export async function queuedItems(
  harness: Pick<Harness, "snapshot" | "commit">,
  conversationId: ConversationId,
  held: readonly HeldQueueItem[]
): Promise<QueuedItem[]> {
  const inbox = await harness.snapshot(InboxDoc, conversationId, ctx)
  const origins = await queueOrigins(harness, conversationId)
  const items: QueuedItem[] = held.map((item) => {
    const text = contentText(item.content)
    const from = item.from ?? inferQueueOrigin(item.requestId, text)
    return {
      itemId: `held:${item.id}`,
      mode: item.mode,
      text,
      images: contentImages(item.content),
      ...(from ? { from } : {}),
      ...(item.at ? { at: item.at } : {}),
      held: true,
    }
  })
  for (const item of inbox?.items ?? []) {
    if (item.mode === "write") continue
    const text = contentText(item.content)
    const origin = origins[String(item.id)]
    let from: string | undefined = origin?.from
    if (!from) {
      const record = await harness.commit((tx) => tx.submission(item.id), ctx)
      from = inferQueueOrigin(record?.requestId, text)
    }
    items.push({
      itemId: `pending:${item.id}`,
      mode: item.mode,
      text,
      images: contentImages(item.content),
      ...(from ? { from } : {}),
      ...(origin?.at ? { at: origin.at } : {}),
      held: false,
    })
  }
  return items
}
