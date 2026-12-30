export type PreviewTunnelKind = "client" | "helper"

export type PreviewTunnelChip = {
  kind: PreviewTunnelKind
  title: string
  localPort: number
}

export function projectName(cwd: string) {
  return (
    cwd
      .replace(/[\\/]+$/, "")
      .split(/[\\/]/)
      .pop() ?? ""
  )
}

function urlPort(src: string) {
  try {
    const url = new URL(src)
    return Number(url.port || (url.protocol === "https:" ? 443 : 80))
  } catch {
    return undefined
  }
}

export function previewTunnelChip(options: {
  opened:
    | {
        src: string
        port: number
        client?: boolean
        forward?: boolean
      }
    | null
    | undefined
  clientLabel?: string
  targetLabel: string
  cwd?: string
}): PreviewTunnelChip | undefined {
  const { opened } = options
  if (!opened || (!opened.client && !opened.forward)) return undefined
  const kind: PreviewTunnelKind = opened.client ? "client" : "helper"
  const localPort = urlPort(opened.src) ?? opened.port
  const project = options.cwd ? projectName(options.cwd) : ""
  const target = `${options.targetLabel}:${opened.port}${project ? ` (${project})` : ""}`
  const title =
    kind === "client"
      ? `localhost:${localPort} on ${options.clientLabel ?? "this computer"} → ${target}`
      : `localhost:${localPort} on this computer → ${target} via smith forward`
  return { kind, title, localPort }
}
