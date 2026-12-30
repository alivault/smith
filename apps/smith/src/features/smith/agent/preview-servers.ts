export type PreviewAddress = { port: number; path: string }

export type PreviewServer = PreviewAddress & {
  label?: string
  seenAt: number
  downSince?: number
}

export const AGENT_BROWSER_LABEL = "Agent browser"

export const PREVIEW_SERVER_DROP_MS = 5 * 60 * 1000
const MAX_PREVIEW_SERVERS = 12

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
