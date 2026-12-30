import * as React from "react"
import { WorkerPoolContext } from "@pierre/diffs/react"
import {
  getOrCreateWorkerPoolSingleton,
  type WorkerPoolManager,
} from "@pierre/diffs/worker"
import workerUrl from "@pierre/diffs/worker/worker-portable.js?url"

import { SMITH_DIFF_THEME_PAIR } from "@/features/smith/smith-diff-theme"

const WORKERS = 2

type DiffWorkersState = { pool: WorkerPoolManager | undefined } | null

let state: DiffWorkersState = null
let starting = false
const listeners = new Set<() => void>()

async function createPool() {
  const response = await fetch(workerUrl)
  const type = response.headers.get("content-type") ?? ""
  if (!response.ok || !type.includes("javascript"))
    throw new Error(`No diff worker (${response.status})`)
  const url = URL.createObjectURL(
    new Blob([await response.text()], { type: "text/javascript" })
  )
  const create = () => new Worker(url, { type: "module" })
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
