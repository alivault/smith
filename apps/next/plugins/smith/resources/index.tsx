import { useAction, useHeld } from "@earendil-works/pi-roam/v1/web"
import { useEffect, useState } from "react"
import { RowHeading, RowList, RowNote, ValueRow } from "../ui/rows.tsx"
import { Resources } from "./contract.ts"
import { formatBytes, type Memory } from "./memory.ts"

const names = {
  server: ["Smith", "The server itself."],
  agents: ["Agents", "One process for each agent that is awake."],
  jobs: ["Terminals and jobs", "And everything they started."],
  browsers: ["Agent browsers", "Browsers that agents opened."],
} as const

/** Memory on the device Smith runs on, for its owner. */
export function MemoryRows() {
  const hold = useHeld(Resources, {}, [])
  const api = hold.kind === "ready" ? hold.held : undefined
  const { overlap } = useAction(api)
  const [memory, setMemory] = useState<Memory>()
  useEffect(() => {
    if (!api) return
    let live = true
    const ask = async () => {
      if (document.hidden) return
      const result = await overlap((ctx) => api.plain.memory({}, ctx))
      if (live && result.kind === "done") setMemory(result.value)
    }
    void ask()
    const timer = setInterval(() => void ask(), 5000)
    return () => {
      live = false
      clearInterval(timer)
    }
  }, [api, overlap])
  if (!memory) return null
  const { total, available, parts } = memory
  const used = Math.max(0, Math.min(100, 100 - (available / total) * 100))
  const own = parts.reduce((sum, part) => sum + part.bytes, 0)
  return (
    <section data-smith-memory="">
      <RowHeading>Memory on this device</RowHeading>
      <RowList>
        <ValueRow
          label="Available"
          description={
            <span
              className="mt-1.5 block h-1 w-40 max-w-full overflow-hidden rounded-full bg-foreground/15"
              aria-hidden="true"
            >
              <span
                className={`block h-full ${used > 90 ? "bg-warning" : "bg-primary"}`}
                style={{ width: `${used}%` }}
              />
            </span>
          }
          value={`${formatBytes(available)} of ${formatBytes(total)}`}
        />
        {parts.map(({ kind, bytes, processes }) => (
          <ValueRow
            key={kind}
            label={names[kind][0]}
            description={
              kind === "server" || processes === 1
                ? names[kind][1]
                : `${names[kind][1]} ${processes} processes.`
            }
            value={formatBytes(bytes)}
            data={{ "data-smith-memory-part": kind }}
          />
        ))}
      </RowList>
      <RowNote>
        Smith and what it started use about {formatBytes(own)}. Memory that
        processes share is counted for each of them.
      </RowNote>
    </section>
  )
}
