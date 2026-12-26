// Attached pictures stand above the text as pictures, as in Smith, where Roam
// has a chip in the text for every file. The draft still holds their chips, at
// its start; the editor gets the draft without them. So an upload, a send that
// is refused and a stored draft go as Roam does them.
import {
  type MentionWhere,
  type MentionPart,
} from "@earendil-works/pi-roam/v1/mentions"
import type { SessionId, WorkspaceId } from "@earendil-works/pi-roam/v1"
import type { MachineId } from "@earendil-works/pi-roam/v1/environments"
import { plugin } from "@earendil-works/pi-roam/v1/web"
import { useSyncExternalStore } from "react"
import type { Message, MessageChip } from "./chips.tsx"
import type { DraftStore } from "./draft.ts"
import { isPicture, joined, split } from "./smith-picture-parts.ts"
import type { DraftUploads, UploadState } from "./uploads.ts"

type Subject = { readonly machine: MachineId; readonly path: string }
type Shown = {
  readonly workspace: WorkspaceId | SessionId
  readonly pictures: readonly {
    readonly id: string
    /** Stays the same when the upload is over. */
    readonly key: string
    readonly name: string
    /** What the person chose. None after a reload of the page. */
    readonly file?: File | undefined
    /** Where it is, once it is uploaded. */
    readonly subject?: Subject | undefined
    readonly state?: UploadState["kind"] | undefined
  }[]
  readonly remove: (id: string) => void
}
const Pictures = plugin("alivault.smith").component<Shown>("pictures")

// The files of this page by where they were put, so a picture doesn't have to
// come back from the machine to be shown.
const files = new Map<string, File>()
const keys = new WeakMap<File, string>()
const place = (subject: unknown) => {
  const { machine, path } = subject as Subject
  return `${machine}:${path}`
}
export function keepPicture(mention: MentionPart, file: File) {
  if (!isPicture({ ...mention, kind: "mention" })) return
  files.set(place(mention.subject), file)
  if (files.size > 50) files.delete(files.keys().next().value!)
}
function keyOf(file: File) {
  const key = keys.get(file) ?? crypto.randomUUID()
  keys.set(file, key)
  return key
}

const draftOf = (store: DraftStore) => store.read().value
/** The draft's text, for the editor: the same while only a picture changed. */
export const textOf = (value: Message) => split(value).text as Message
/** An edit of the text, with the draft's pictures. */
export const editText = (store: DraftStore) => (text: Message) => {
  const { pictures } = split(draftOf(store))
  store.edit(joined(pictures, text) as Message)
}
/** Adds the pictures among `chips` to the draft; answers the others. */
export function addPictures<T extends MessageChip>(
  store: DraftStore,
  chips: readonly T[]
) {
  const added = chips.filter(isPicture)
  if (added.length > 0) {
    const { pictures, text } = split(draftOf(store))
    store.edit(joined([...pictures, ...added], text) as Message)
  }
  return chips.filter((chip) => !isPicture(chip))
}
function removePicture(store: DraftStore, id: string) {
  const { pictures, text } = split(draftOf(store))
  store.edit(
    joined(
      pictures.filter((chip) => chip.id !== id),
      text
    ) as Message
  )
}
/** Backspace with nothing written takes the last one away. */
export function removeLastPicture(store: DraftStore) {
  const { pictures, text } = split(draftOf(store))
  const last = pictures.at(-1)
  if (!last || text.length > 0) return false
  removePicture(store, last.id)
  return true
}
/** What is sent: the text, then its pictures. */
export function withPictures(store: DraftStore, text: Message): Message {
  const { pictures } = split(draftOf(store))
  if (pictures.length === 0) return text
  const chips = pictures.flatMap((chip) => [" ", chip])
  return (text.length > 0 ? [...text, ...chips] : chips.slice(1)) as Message
}
export const useHasPictures = (store: DraftStore) =>
  useSyncExternalStore(
    store.subscribe,
    () => split(draftOf(store)).pictures.length > 0
  )

export function SmithPictures({
  store,
  uploads,
  where,
}: {
  readonly store: DraftStore
  readonly uploads: DraftUploads
  readonly where: MentionWhere
}) {
  const value = useSyncExternalStore(store.subscribe, () => draftOf(store))
  // One string, as a snapshot has to stay the same: each upload's state.
  useSyncExternalStore(uploads.subscribe, () =>
    split(value)
      .pictures.map(({ id }) => uploads.state(id)?.kind)
      .join()
  )
  const pictures = split(value).pictures as readonly MessageChip[]
  if (pictures.length === 0) return null
  return (
    <Pictures
      workspace={where.workspace}
      remove={(id) => removePicture(store, id)}
      pictures={pictures.map((chip) => {
        const subject =
          chip.kind === "mention" ? (chip.subject as Subject) : undefined
        const file = subject ? files.get(place(subject)) : uploads.file(chip.id)
        return {
          id: chip.id,
          key: file ? keyOf(file) : chip.id,
          name: chip.label,
          file,
          subject,
          state: uploads.state(chip.id)?.kind,
        }
      })}
    />
  )
}
