import { previewUrl } from "./navigation.ts"

// The browser and This device can be different computers. Never guess that an
// unrecognised conversation machine is localhost.
export type Source = "browser" | "machine"
export function defaultSource(
  machine: string | undefined,
  device: string | undefined
): Source {
  return !machine || machine === device ? "browser" : "machine"
}

type Link = { port: number; url: string | null }

// Only consume the carrier's owner URL. It is an origin, not a user-supplied
// base for relative URL resolution (a path beginning with // can change hosts).
export function forwardUrl(
  forward: Link,
  smithOrigin: string,
  destination?: URL
) {
  if (!forward.url || !/^https:\/\//i.test(forward.url)) return
  const safe = previewUrl(forward.url, smithOrigin)
  if (!safe) return
  const url = new URL(safe)
  if (
    url.protocol !== "https:" ||
    url.pathname !== "/" ||
    url.search ||
    url.hash
  )
    return
  if (destination) {
    url.pathname = destination.pathname
    url.search = destination.search
    url.hash = destination.hash
  }
  return url.href
}

export type Plan =
  | { kind: "visit"; url: string }
  | { kind: "confirm"; port: number; destination: URL }
  | { kind: "error"; reason: string }

export function planPreview(
  input: string,
  smithOrigin: string,
  source: Source,
  rows: readonly Link[],
  unavailable?: string
): Plan {
  const href = previewUrl(input, smithOrigin)
  if (!href)
    return {
      kind: "error",
      reason: "Enter a port, localhost URL or HTTPS address outside Smith.",
    }
  const url = new URL(href)
  const loopback =
    ["localhost", "localhost.", "[::1]"].includes(url.hostname) ||
    /^127(?:\.\d+){3}$/.test(url.hostname)
  if (source === "browser" || !loopback) return { kind: "visit", url: href }
  if (unavailable) return { kind: "error", reason: unavailable }
  const port = Number(url.port || (url.protocol === "https:" ? 443 : 80))
  const row = rows.find((item) => item.port === port)
  if (row) {
    const address = forwardUrl(row, smithOrigin, url)
    return address
      ? { kind: "visit", url: address }
      : {
          kind: "error",
          reason:
            "The forward exists but its private address is not ready. Try again shortly.",
        }
  }
  if (port < 1024)
    return {
      kind: "error",
      reason:
        "To create a forward here, choose a development port of 1024 or higher.",
    }
  return { kind: "confirm", port, destination: url }
}
