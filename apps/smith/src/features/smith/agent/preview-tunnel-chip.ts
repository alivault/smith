/**
 * The chip by the Preview's address field when the frame shows its page
 * through a tunnel: a forward of the hub to localhost on this computer
 * (`preview-client.ts`), or `smith forward` (`forward-helper.ts`). No chip
 * when the page comes from this device or from the hub's listener.
 */

export type PreviewTunnelKind = "client" | "helper"

export type PreviewTunnelChip = {
  kind: PreviewTunnelKind
  /** The text of the chip. */
  label: string
  /** The path of the bytes, for the tooltip. */
  title: string
  /** The port on this computer. */
  localPort: number
}

/** The last folder of a path, as the project name. */
export function projectName(cwd: string) {
  return (
    cwd
      .replace(/[\\/]+$/, "")
      .split(/[\\/]/)
      .pop() ?? ""
  )
}

/** The port of a URL, with the default port of its scheme. */
function urlPort(src: string) {
  try {
    const url = new URL(src)
    return Number(url.port || (url.protocol === "https:" ? 443 : 80))
  } catch {
    return undefined
  }
}

/**
 * The chip for the frame, or undefined when the frame does not use a
 * tunnel.
 */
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
  /** The label of this computer as a machine of the hub. */
  clientLabel?: string
  /** The label of the dev server's machine. */
  targetLabel: string
  /** The project folder of the Preview. */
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
  return { kind, label: "localhost", title, localPort }
}
