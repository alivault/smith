// Network research is explicit and separate from the offline shell. No
// ambient agent, proxy, redirect, credentials or second name resolution.
import { lookup } from "node:dns/promises"
import { get } from "node:https"
import { isIPv4 } from "node:net"
import { lstatSync, readFileSync } from "node:fs"
import { join } from "node:path"
export const docsPrefix = "docs:"
const denied = () =>
  new Error(
    "Research requires an approved public HTTPS documentation host and a bounded text response."
  )
const max = 512 * 1024
export function approvedHosts(text: string) {
  let data: unknown
  try {
    data = JSON.parse(text)
  } catch {
    throw denied()
  }
  if (
    !Array.isArray(data) ||
    data.length < 1 ||
    data.length > 64 ||
    data.some(
      (value) =>
        typeof value !== "string" ||
        value.length > 253 ||
        !/^([a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/.test(value) ||
        /\.(?:local|localhost|home|internal|onion|lan)$/.test(value)
    )
  )
    throw denied()
  return new Set<string>(data)
}
export function hosts(dir: string) {
  const path = join(dir, "smith-research.json"),
    info = lstatSync(path, { throwIfNoEntry: false })
  if (
    !info?.isFile() ||
    info.nlink !== 1 ||
    info.size > 16384 ||
    info.uid !== process.getuid?.() ||
    info.mode & 0o077
  )
    throw denied()
  return approvedHosts(readFileSync(path, "utf8"))
}
export function target(input: string, allowed: Set<string>) {
  let url: URL
  try {
    url = new URL(input)
  } catch {
    throw denied()
  }
  if (
    url.protocol !== "https:" ||
    url.port ||
    url.username ||
    url.password ||
    url.hash ||
    url.search ||
    !allowed.has(url.hostname) ||
    input !== url.href ||
    input.length > 2048
  )
    throw denied()
  return url
}
export function publicAddress(address: string) {
  if (!isIPv4(address)) return false
  const [a, b, c] = address.split(".").map(Number)
  return !(
    a === 0 ||
    a === 10 ||
    a === 127 ||
    a >= 224 ||
    (a === 100 && b >= 64 && b <= 127) ||
    (a === 169 && b === 254) ||
    (a === 172 && b >= 16 && b <= 31) ||
    (a === 192 && (b === 168 || b === 0 || (b === 88 && c === 99))) ||
    (a === 198 && (b === 18 || b === 19 || (b === 51 && c === 100))) ||
    (a === 203 && b === 0 && c === 113)
  )
}
export async function bodyText(
  response: AsyncIterable<Uint8Array> & {
    statusCode?: number
    headers: Record<string, unknown>
  },
  check: () => void
) {
  const type = String(response.headers["content-type"] ?? "")
    .split(";")[0]
    .trim()
    .toLowerCase()
  if (
    response.statusCode !== 200 ||
    !["text/markdown", "text/plain", "application/json", "text/html"].includes(
      type
    ) ||
    Number(response.headers["content-length"]) > max ||
    response.headers["content-encoding"]
  )
    throw denied()
  const parts = []
  let size = 0
  for await (const part of response) {
    check()
    size += part.length
    if (size > max) throw denied()
    parts.push(part)
  }
  check()
  let text = Buffer.concat(parts).toString("utf8")
  // Presentation only, never an HTML renderer or sanitizer.
  if (type === "text/html") {
    const tokens = text.split(/(<[^<>]{1,2048}>)/g)
    let skip = ""
    text = tokens
      .map((part) => {
        if (!part.startsWith("<")) return skip ? "" : part
        if (skip) {
          if (part.toLowerCase() === `</${skip}>`) skip = ""
          return ""
        }
        skip = /^<(script|style|svg)\b/i.exec(part)?.[1]?.toLowerCase() ?? ""
        return " "
      })
      .join("")
      .replace(/\s+/g, " ")
  }
  return text.trim().slice(0, 16000)
}
export async function fetchDocumentation(
  input: string,
  verified: () => Set<string>,
  abort?: AbortSignal
) {
  const signal = AbortSignal.any([
    AbortSignal.timeout(12000),
    ...(abort ? [abort] : []),
  ])
  const check = () => {
    signal.throwIfAborted()
    return target(input, verified())
  }
  try {
    const url = check()
    const addresses = await lookup(url.hostname, { family: 4, all: true })
    check()
    if (!addresses.length || !addresses.every((a) => publicAddress(a.address)))
      throw denied()
    return await new Promise<string>((resolve, reject) => {
      const request = get(
        {
          hostname: addresses[0].address,
          servername: url.hostname,
          port: 443,
          path: url.pathname,
          agent: false,
          rejectUnauthorized: true,
          headers: {
            Host: url.hostname,
            Accept: "text/plain, text/markdown, text/html, application/json",
            "Accept-Encoding": "identity",
          },
          signal,
          maxHeaderSize: 16384,
        },
        (response) => {
          void bodyText(response, check)
            .then(resolve, reject)
            .finally(() => response.destroy())
        }
      )
      request.once("error", reject)
    })
  } catch {
    throw denied()
  }
}
