import { useSyncExternalStore } from "react"

export type Draft = {
  text: string
  /** What the file holds as far as this page knows, and its version. */
  saved: string
  version: string
  /** Someone else wrote the file while this draft had changes. */
  behind: boolean
}

// Kept while the page is open, so a draft outlives its tab.
const drafts = new Map<string, Draft>()
const listeners = new Set<() => void>()
const tell = () => {
  for (const each of listeners) each()
}
export const draftKey = (machine: string, path: string) => `${machine}\n${path}`
export const dirty = (draft: Draft | undefined) =>
  !!draft && draft.text !== draft.saved

if (typeof window !== "undefined")
  window.addEventListener("beforeunload", (event) => {
    if ([...drafts.values()].some(dirty)) event.preventDefault()
  })

export const draftOf = (key: string) => drafts.get(key)
export function setDraft(key: string, next: Partial<Draft> | undefined) {
  const before = drafts.get(key)
  if (!next) drafts.delete(key)
  else
    drafts.set(key, {
      text: "",
      saved: "",
      version: "",
      behind: false,
      ...before,
      ...next,
    })
  tell()
}
/** What the file holds now. A draft without changes follows it. */
export function follow(key: string, file: { text: string; version: string }) {
  const draft = drafts.get(key)
  if (!draft || draft.version === file.version) return
  if (dirty(draft) && draft.text !== file.text) setDraft(key, { behind: true })
  else
    setDraft(key, {
      text: file.text,
      saved: file.text,
      version: file.version,
      behind: false,
    })
}
export const useDraft = (key: string) =>
  useSyncExternalStore(
    (listener) => {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
    () => drafts.get(key)
  )
