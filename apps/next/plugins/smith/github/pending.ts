import { useSyncExternalStore } from "react"

export type LineNote = {
  path: string
  line: number
  side: "LEFT" | "RIGHT"
  body: string
  /** The line as it was, to recognize it in the review. */
  text: string
}
// Kept while the page is open. GitHub gets them together, with the review.
const reviews = new Map<string, { oid: string; notes: LineNote[] }>()
const listeners = new Set<() => void>()
const none: LineNote[] = []

export const pullKey = (repo: string, number: number) => `${repo}#${number}`
const at = (note: LineNote) => `${note.path}\n${note.side}\n${note.line}`

/** Notes on the commit shown. Those on an older one no longer fit its lines. */
export const notesOf = (key: string, oid: string) => {
  const review = reviews.get(key)
  return review?.oid === oid ? review.notes : none
}
export function setNote(key: string, oid: string, note: LineNote) {
  const notes = notesOf(key, oid).filter((each) => at(each) !== at(note))
  if (note.body.trim()) notes.push(note)
  setNotes(key, oid, notes)
}
export function setNotes(key: string, oid: string, notes: LineNote[]) {
  if (notes.length) reviews.set(key, { oid, notes })
  else reviews.delete(key)
  for (const each of listeners) each()
}
if (typeof window !== "undefined")
  window.addEventListener("beforeunload", (event) => {
    if (reviews.size) event.preventDefault()
  })
export const useNotes = (key: string, oid: string) =>
  useSyncExternalStore(
    (listener) => {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
    () => notesOf(key, oid)
  )
