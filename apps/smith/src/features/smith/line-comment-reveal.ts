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
  const request = { ...comment }
  ask(request)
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

export function useDiffCommentReveal() {
  return React.useSyncExternalStore(
    subscribe,
    () => asked,
    () => null
  )
}

export function useShownWhenAsked(id: string) {
  const ref = React.useRef<HTMLDivElement>(null)
  const reveal = useDiffCommentReveal()
  React.useEffect(() => {
    if (reveal?.id !== id) return
    let canceled = false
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
