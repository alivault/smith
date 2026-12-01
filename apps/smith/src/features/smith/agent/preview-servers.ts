/**
 * The dev servers of a project that the Preview knows, and the rule for its
 * address when a new dev server comes. Plain functions, so that unit tests
 * can use them; `browser-preview.tsx` stores and shows them.
 */

export type PreviewAddress = { port: number; path: string }

/** A dev server that a job printed, an agent's browser opened, or the user opened. */
export type PreviewServer = PreviewAddress & {
  /** The name of the job that printed it, or "Agent browser". */
  label?: string
  /** When Smith last heard of it. */
  seenAt: number
  /** Since when its port does not listen; undefined while it listens. */
  downSince?: number
}

/** The label of a dev server that the agent's browser opened. */
export const AGENT_BROWSER_LABEL = "Agent browser"

/** How long the list keeps a dev server that does not listen. */
export const PREVIEW_SERVER_DROP_MS = 5 * 60 * 1000
/** The most dev servers that the list keeps. */
const MAX_PREVIEW_SERVERS = 12

/**
 * Whether a new dev server becomes the project's preview address. A
 * request to show it (`open`) always switches. An automatic one switches
 * only when the project has no address, or its port does not listen. An
 * address that the user typed or picked stays until the user changes it.
 * When the check fails, the address stays.
 */
export async function shouldSwitchPreview({
  stored,
  incoming,
  open,
  storedByUser,
  isListening,
}: {
  stored: PreviewAddress | undefined
  incoming: PreviewAddress
  open?: boolean
  storedByUser?: boolean
  isListening: (port: number) => Promise<boolean>
}) {
  if (open) return true
  if (!stored) return true
  if (storedByUser) return false
  if (stored.port === incoming.port) return false
  try {
    return !(await isListening(stored.port))
  } catch {
    return false
  }
}

/**
 * The list with a dev server added: one entry for each port, in port
 * order. A new announcement of a port takes its path. A job's name is the
 * better label: it stays when the new one is none or the agent's browser.
 */
export function addPreviewServer(
  list: readonly PreviewServer[],
  server: PreviewAddress & { label?: string },
  now: number
): PreviewServer[] {
  const old = list.find((entry) => entry.port === server.port)
  const label =
    !server.label || (server.label === AGENT_BROWSER_LABEL && old?.label)
      ? old?.label
      : server.label
  const entry: PreviewServer = {
    port: server.port,
    path: server.path || "/",
    seenAt: now,
    ...(label ? { label } : {}),
  }
  return [...list.filter((item) => item.port !== server.port), entry]
    .sort((a, b) => b.seenAt - a.seenAt)
    .slice(0, MAX_PREVIEW_SERVERS)
    .sort((a, b) => a.port - b.port)
}

/**
 * The list after a check of its ports. A port that does not listen shows
 * dimmed, and drops off after `PREVIEW_SERVER_DROP_MS`, unless Smith heard
 * of it again in that time.
 */
export function updatePreviewServers(
  list: readonly PreviewServer[],
  listening: readonly number[],
  now: number
): PreviewServer[] {
  const live = new Set(listening)
  const next: PreviewServer[] = []
  for (const entry of list) {
    if (live.has(entry.port)) {
      const { downSince: _, ...rest } = entry
      next.push(rest)
      continue
    }
    const downSince = entry.downSince ?? now
    if (now - Math.max(downSince, entry.seenAt) >= PREVIEW_SERVER_DROP_MS)
      continue
    next.push({ ...entry, downSince })
  }
  return next
}

/** The stored list, or an empty list for bad data. */
export function parsePreviewServers(text: string): PreviewServer[] {
  if (!text) return []
  let value: unknown
  try {
    value = JSON.parse(text)
  } catch {
    return []
  }
  if (!Array.isArray(value)) return []
  let list: PreviewServer[] = []
  for (const item of value) {
    if (typeof item !== "object" || item === null) continue
    const { port, path, label, seenAt, downSince } = item as Record<
      string,
      unknown
    >
    if (
      typeof port !== "number" ||
      !Number.isInteger(port) ||
      port <= 0 ||
      port >= 65536
    )
      continue
    const entry = addPreviewServer(
      list,
      {
        port,
        path: typeof path === "string" && path.startsWith("/") ? path : "/",
        ...(typeof label === "string" && label ? { label } : {}),
      },
      typeof seenAt === "number" ? seenAt : 0
    )
    list =
      typeof downSince === "number"
        ? entry.map((server) =>
            server.port === port ? { ...server, downSince } : server
          )
        : entry
  }
  return list
}
