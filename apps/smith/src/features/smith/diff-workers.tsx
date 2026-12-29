/**
 * Diffs in here get their syntax colors from background workers: the text
 * shows at once, and the page does not stop while a long file gets its
 * colors (up to some seconds in Safari).
 */
import * as React from "react"
import { WorkerPoolContext } from "@pierre/diffs/react"
import {
  getOrCreateWorkerPoolSingleton,
  type WorkerPoolManager,
} from "@pierre/diffs/worker"
// One file without imports, so it needs no build of its own.
import workerUrl from "@pierre/diffs/worker/worker-portable.js?url"

import { SMITH_DIFF_THEME_PAIR } from "@/features/smith/smith-diff-theme"

// Each worker keeps its own grammars in memory.
const WORKERS = 2

/** `null` while the workers start; `pool` is undefined when they cannot. */
type DiffWorkersState = { pool: WorkerPoolManager | undefined } | null

let state: DiffWorkersState = null
let starting = false
const listeners = new Set<() => void>()

/**
 * The library shows nothing at all when a worker cannot load its file, for
 * example in a page that is older than the web build of the server. So the
 * file loads here first; without it, the page colors the diffs itself.
 */
async function createPool() {
  const response = await fetch(workerUrl)
  const type = response.headers.get("content-type") ?? ""
  if (!response.ok || !type.includes("javascript"))
    throw new Error(`No diff worker (${response.status})`)
  const url = URL.createObjectURL(
    new Blob([await response.text()], { type: "text/javascript" })
  )
  const create = () => new Worker(url, { type: "module" })
  // The first one shows that the browser can start them.
  const first = [create()]
  return getOrCreateWorkerPoolSingleton({
    poolOptions: {
      poolSize: WORKERS,
      workerFactory: () => first.pop() ?? create(),
    },
    highlighterOptions: { theme: SMITH_DIFF_THEME_PAIR },
  })
}

async function start() {
  starting = true
  const pool = await createPool().catch((error: unknown) => {
    console.warn("Diffs get their colors in the page:", error)
    return undefined
  })
  state = { pool }
  for (const listener of listeners) listener()
}

function subscribe(listener: () => void) {
  if (!starting) void start()
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

/** The workers start with the first diff that asks for them. */
function useDiffWorkers(): DiffWorkersState {
  return React.useSyncExternalStore(
    subscribe,
    () => state,
    () => null
  )
}

export function DiffWorkers({ children }: { children: React.ReactNode }) {
  const workers = useDiffWorkers()
  if (!workers) return null
  return <WorkerPoolContext value={workers.pool}>{children}</WorkerPoolContext>
}
