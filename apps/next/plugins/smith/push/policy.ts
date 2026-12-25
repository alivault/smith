import { ECDH } from "node:crypto"

// Match the whole literal URL. No URL normalisation, credentials, arbitrary
// paths, ports, fragments or query strings reach web-push's legacy URL parser.
const provider =
  /^https:\/\/(?:fcm\.googleapis\.com\/fcm\/send|updates\.push\.services\.mozilla\.com\/wpush\/v[12]|web\.push\.apple\.com)\/[a-zA-Z0-9_:-]+$/
export function allowed(endpoint: unknown): endpoint is string {
  return (
    typeof endpoint === "string" &&
    endpoint.length <= 2048 &&
    provider.test(endpoint)
  )
}

export type Target = { endpoint: string; auth: string; p256dh: string }
export type Binding = Target & { person: string; signIn: string }

function key(value: unknown, size: number) {
  if (typeof value !== "string" || value.length > 90) return
  const bytes = Buffer.from(value, "base64url")
  if (bytes.length === size && bytes.toString("base64url") === value)
    return bytes
}
export function valid(target: Target) {
  if (!allowed(target.endpoint) || !key(target.auth, 16)) return false
  const point = key(target.p256dh, 65)
  if (point?.[0] !== 4) return false
  try {
    ECDH.convertKey(point, "prime256v1")
    return true
  } catch {
    return false
  }
}

// One browser sign-in per endpoint, one endpoint per sign-in. Only an
// explicit enable may replace a binding; looking up status never transfers it.
export function bind(rows: Binding[], next: Binding) {
  const rest = rows.filter(
    (row) =>
      row.endpoint !== next.endpoint &&
      (row.person !== next.person || row.signIn !== next.signIn)
  )
  if (rest.length >= 32) throw new Error("Too many push subscriptions")
  return [...rest, next]
}
export function current(
  rows: Binding[],
  owner: string,
  live: ReadonlySet<string>
) {
  return rows.filter((row) => row.person === owner && live.has(row.signIn))
}
export function payload(body: string) {
  if (
    body === "An agent finished a turn." ||
    body === "An agent needs your input."
  )
    return JSON.stringify({ title: "Smith", body })
}
