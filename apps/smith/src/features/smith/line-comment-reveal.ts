/**
 * A comment on a diff that its tab must show: a click on its row in the
 * composer asks for it. The diff opens the file of the comment, and the
 * comment scrolls itself into view when it is on the page.
 */
import * as React from "react"

import type { ComposerDiffLineComment } from "@/features/smith/app-shell-composer-state"

const REQUEST_MS = 8000

let asked: ComposerDiffLineComment | null = null
const listeners = new Set<() => void>()

function ask(comment: ComposerDiffLineComment | null) {
  asked = comment
  for (const listener of listeners) listener()
}

export function requestDiffCommentReveal(comment: ComposerDiffLineComment) {
  // A copy, so a second click on the same row asks again.
  const request = { ...comment }
  ask(request)
  // The file can be without changes now: do not scroll to it much later.
  window.setTimeout(() => {
    if (asked === request) ask(null)
  }, REQUEST_MS)
}

function subscribe(listener: () => void) {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

/** The comment that a diff must show, if any. */
export function useDiffCommentReveal() {
  return React.useSyncExternalStore(
    subscribe,
    () => asked,
    () => null
  )
}

/** Put the ref on the comment: it scrolls into view when it is asked for. */
export function useShownWhenAsked(id: string) {
  const ref = React.useRef<HTMLDivElement>(null)
  const reveal = useDiffCommentReveal()
  React.useEffect(() => {
    if (reveal?.id !== id) return
    let canceled = false
    // The next frame: the diff around the comment has its height then. A
    // file that opens is still short, so its animation must end first.
    const frame = window.requestAnimationFrame(() => {
      const file = ref.current?.closest("[data-slot=accordion-content]")
      const opening = file?.getAnimations().map(({ finished }) => finished)
      void Promise.allSettled(opening ?? []).then(() => {
        if (canceled) return
        ref.current?.scrollIntoView({ block: "center" })
        if (asked === reveal) ask(null)
      })
    })
    return () => {
      canceled = true
      window.cancelAnimationFrame(frame)
    }
  }, [id, reveal])
  return ref
}
