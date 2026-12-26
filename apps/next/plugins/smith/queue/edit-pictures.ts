import type { SessionId } from "@earendil-works/pi-roam/v1"
import type { MachineId } from "@earendil-works/pi-roam/v1/environments"
import { Files } from "@earendil-works/pi-roam/v1/files"
import type { ConversationKey } from "@earendil-works/pi-roam/v1/harness"
import { useAction, useHeld } from "@earendil-works/pi-roam/v1/web"
import { useConversationLocation } from "@earendil-works/pi-roam/v1/web/sessions"
import { useReducer, useRef, useState } from "react"
import { keepBytes, type Picture } from "../composer/pictures.tsx"

type Subject = { readonly machine: MachineId; readonly path: string }
/** A picture of a message that is edited. */
export type Shot = Omit<Picture, "id"> & {
  /** Its place among the mentions, for one that was there before. */
  readonly index?: number
  readonly subject?: Subject | undefined
}

// As the message box: the names of what a browser draws and a model reads, and
// the largest file.
const drawn = /\.(png|jpe?g|gif|webp)$/i
const LARGEST = 25 * 1024 * 1024
export const isImage = (file: File) => drawn.test(file.name)

// By message, as the row leaves the page and comes back in a scroll.
const kept = new Map<string, readonly Shot[]>()

/** The pictures of an edit, how to change them, and how to forget them. */
export function useShots(
  key: string,
  sent: readonly { label: string; index: number; subject: unknown }[]
) {
  const [, draw] = useReducer((n: number) => n + 1, 0)
  const over = useRef(false)
  const [start] = useState(() =>
    sent.map(({ label, index, subject }): Shot => ({
      key: `sent:${index}`,
      name: label,
      index,
      subject: subject as Subject,
    }))
  )
  const now = () => kept.get(key) ?? start
  const change = (next: (shots: readonly Shot[]) => readonly Shot[]) => {
    // An upload can end after the edit did.
    if (over.current) return
    kept.set(key, next(now()))
    draw()
  }
  function forget() {
    over.current = true
    kept.delete(key)
  }
  return [now(), change, forget] as const
}

/** Puts images where those of the message box go, and adds them to the edit. */
export function useUpload(
  session: SessionId,
  conversation: ConversationKey,
  change: (next: (shots: readonly Shot[]) => readonly Shot[]) => void,
  failed: (error: string) => void
) {
  const where = useConversationLocation(session, conversation)
  const machine = where.kind === "ready" ? where.chosen?.machine : undefined
  const hold = useHeld(
    Files,
    machine ? { workspace: session, machine } : undefined,
    []
  )
  const held = hold.kind === "ready" ? hold.held : undefined
  const { overlap } = useAction(held)
  async function put(key: string, file: File) {
    const set = (with_: Partial<Shot>) =>
      change((shots) =>
        shots.map((shot) => (shot.key === key ? { ...shot, ...with_ } : shot))
      )
    const fail = (why: string) => {
      set({ state: "failed" })
      failed(why)
    }
    if (!held || !machine)
      return fail("Images can't be added right now. Try again in a moment.")
    if (file.size > LARGEST) return fail(`${file.name} is larger than 25 MB.`)
    const result = await overlap((ctx) =>
      held.plain.attach({ name: file.name }, ctx)
    )
    if (result.kind === "failed") return fail(result.error)
    if (result.kind !== "done") return fail(`${file.name} was not uploaded.`)
    const { url, path } = result.value
    const answer = await fetch(url, { method: "PUT", body: file }).catch(
      () => undefined
    )
    if (!answer?.ok) return fail(`${file.name} was not uploaded.`)
    keepBytes({ machine, path }, file)
    set({ subject: { machine, path }, state: "landed" })
  }
  return (files: readonly File[]) => {
    const added = files.map((file) => ({ key: crypto.randomUUID(), file }))
    change((shots) => [
      ...shots,
      ...added.map(({ key, file }) => ({
        key,
        file,
        name: file.name,
        state: "uploading" as const,
      })),
    ])
    for (const { key, file } of added) void put(key, file)
  }
}
