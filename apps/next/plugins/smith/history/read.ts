import {
  type Context,
  type Reference,
  type SessionId,
  withAbortSignal,
} from "@earendil-works/pi-roam/v1"
import type {
  ConversationKey,
  Location,
} from "@earendil-works/pi-roam/v1/harness"
import { useAction, useHeld } from "@earendil-works/pi-roam/v1/web"
import { useConversationLocation } from "@earendil-works/pi-roam/v1/web/sessions"
import { useEffect, useEffectEvent, useState } from "react"
import { History } from "./contract.ts"

export type Repository = {
  api: Pick<Reference<typeof History>, "recent" | "show" | "patch">
  at: Location
}

// Every caller is keyed by what it reads. Closing one while git still reads aborts
// the call.
export function useRead<T>(load: (ctx: Context) => Promise<T>) {
  const action = useAction()
  const [generation, setGeneration] = useState(0)
  const [answer, setAnswer] = useState<{ data?: T; error?: string }>({})
  const ask = useEffectEvent((signal: AbortSignal) =>
    action.overlap((ctx) => load(withAbortSignal(signal, ctx)))
  )
  useEffect(() => {
    const request = new AbortController()
    void ask(request.signal).then((result) => {
      if (request.signal.aborted) return
      setAnswer(
        result.kind === "done"
          ? { data: result.value }
          : {
              error:
                result.kind === "failed" ? result.error : "Request cancelled.",
            }
      )
    })
    return () => request.abort()
  }, [generation])
  return {
    ...answer,
    refresh: () => {
      setGeneration((n) => n + 1)
    },
  }
}

/** Where a conversation works, and what reads its commits; or why not. */
export function useRepository(
  session: SessionId,
  conversation: ConversationKey
): (Repository & { key: string }) | { note: string } {
  const where = useConversationLocation(session, conversation)
  const hold = useHeld(History, { session }, [])
  if (hold.kind === "failed") return { note: hold.error }
  if (where.kind === "failed") return { note: where.error }
  if (hold.kind === "loading" || where.kind === "loading")
    return { note: "Loading…" }
  if (hold.kind !== "ready" || where.kind !== "ready")
    return { note: "Git history is unavailable." }
  const at = where.chosen
  if (!at) return { note: "No directory selected." }
  return {
    api: hold.held.plain,
    at,
    key: JSON.stringify([session, where.key, at.machine, at.folder]),
  }
}
