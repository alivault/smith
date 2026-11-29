/**
 * Prompts that wait for their machine, like the web's offline prompt queue
 * (`features/smith/offline-prompt-queue.ts`). When a send fails because
 * the phone or the machine is offline, the composer keeps the prompt here.
 * The queue goes out in order when the machine list shows the machine
 * online again, and when the app comes back to the front.
 *
 * The queue is a JSON file in the document folder: prompts can have
 * images, which are too large for the keychain.
 */
import { File, Paths } from "expo-file-system"
import { useEffect, useRef, useSyncExternalStore } from "react"
import { AppState } from "react-native"

import { ApiError, apiPost } from "./api"
import { useMachines } from "./machines"
import { agentContext, machineBase, useServer } from "./server"
import type { PromptImage } from "./types"

export type OfflinePrompt = {
  id: string
  /** The hub URL: a queue is for the machines of one hub. */
  hub: string
  machineId: string
  agentPath: string
  message: string
  images: Array<Pick<PromptImage, "mimeType" | "data">>
  clientRequestId: string
  createdAt: number
}

const file = new File(Paths.document, "offline-prompts.json")

let items: OfflinePrompt[] = load()
const listeners = new Set<() => void>()

function load(): OfflinePrompt[] {
  try {
    if (!file.exists) return []
    const parsed = JSON.parse(file.textSync()) as unknown
    return Array.isArray(parsed) ? (parsed as OfflinePrompt[]) : []
  } catch {
    return []
  }
}

function save(next: OfflinePrompt[]) {
  items = next
  try {
    if (next.length === 0) {
      if (file.exists) file.delete()
    } else {
      file.write(JSON.stringify(next))
    }
  } catch {
    // The queue stays in memory for this run.
  }
  for (const listener of listeners) listener()
}

function subscribe(listener: () => void) {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

/**
 * True when a send failed because the phone or the machine is offline, not
 * because the server refused the prompt. 0 is a network error; the hub
 * answers 503 for a machine that is not online.
 */
export function isOfflineError(error: unknown) {
  return (
    error instanceof ApiError && (error.status === 0 || error.status === 503)
  )
}

export function queueOfflinePrompt(
  prompt: Omit<OfflinePrompt, "id" | "createdAt">
) {
  save([
    ...items,
    {
      ...prompt,
      id: `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`,
      createdAt: Date.now(),
    },
  ])
}

export function removeOfflinePrompt(id: string) {
  save(items.filter((item) => item.id !== id))
}

/** The waiting prompts of an agent, oldest first. */
export function useOfflinePrompts(
  hub: string,
  machineId: string,
  agentPath: string
) {
  const all = useSyncExternalStore(subscribe, () => items)
  return all.filter(
    (item) =>
      item.hub === hub &&
      item.machineId === machineId &&
      item.agentPath === agentPath
  )
}

let flushing = false

/**
 * Send the waiting prompts of the machines in `online`, oldest first. A
 * machine stops at its first failure: the order of its prompts stays. A
 * prompt that the server refuses (not an offline error) is dropped, and
 * `onRefused` tells the user.
 */
async function flush(
  hub: string,
  installId: string,
  online: Set<string>,
  onRefused: (item: OfflinePrompt, error: unknown) => void
) {
  if (flushing) return
  flushing = true
  try {
    const stopped = new Set<string>()
    for (const item of items) {
      if (item.hub !== hub || !online.has(item.machineId)) continue
      if (stopped.has(item.machineId)) continue
      try {
        await apiPost(
          machineBase(hub, item.machineId),
          "/api/prompt",
          {
            message: item.message,
            images: item.images,
            clientRequestId: item.clientRequestId,
            streamingBehavior: "followUp",
          },
          {
            context: agentContext(installId, item.agentPath),
            agent: item.agentPath,
          }
        )
        removeOfflinePrompt(item.id)
      } catch (error) {
        if (isOfflineError(error)) {
          stopped.add(item.machineId)
        } else {
          removeOfflinePrompt(item.id)
          onRefused(item, error)
        }
      }
    }
  } finally {
    flushing = false
  }
}

/**
 * Sends the queue when its machines are online. Render it one time, in
 * the providers of the root layout.
 */
export function OfflinePromptSender({
  onRefused,
}: {
  onRefused: (item: OfflinePrompt, error: unknown) => void
}) {
  const { hub, installId } = useServer()
  const { machines, loaded } = useMachines()
  const queued = useSyncExternalStore(subscribe, () => items)
  const refusedRef = useRef(onRefused)
  refusedRef.current = onRefused

  const online = new Set(
    machines
      .filter((machine) => machine.state === "online")
      .map((machine) => machine.id)
  )
  const onlineKey = [...online].sort().join(",")
  const waiting = queued.some(
    (item) => item.hub === hub && online.has(item.machineId)
  )

  useEffect(() => {
    if (!hub || !installId || !loaded || !waiting) return
    const run = () =>
      void flush(hub, installId, new Set(onlineKey.split(",")), (item, error) =>
        refusedRef.current(item, error)
      )
    run()
    // A machine that stays online, but the phone was offline: try again
    // when the app comes back, and every 15 s while prompts wait.
    const timer = setInterval(run, 15_000)
    const subscription = AppState.addEventListener("change", (state) => {
      if (state === "active") run()
    })
    return () => {
      clearInterval(timer)
      subscription.remove()
    }
  }, [hub, installId, loaded, waiting, onlineKey])

  return null
}
