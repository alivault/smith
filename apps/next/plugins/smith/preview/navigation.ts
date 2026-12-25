/** Ports address the viewer's localhost. Remote servers use their explicit Roam forward URL. */
export function previewUrl(
  input: string,
  smithOrigin: string
): string | undefined {
  const value = input.trim()
  if (!value || /[\r\n\\]/.test(value)) return
  let address = value
  if (/^:?\d+(?:[/?#]|$)/.test(value)) {
    address = `http://localhost:${value.replace(/^:/, "")}`
  } else if (!/^https?:\/\//i.test(value)) {
    if (/^(?:localhost|127\.0\.0\.1)(?::|[/?#]|$)/i.test(value)) {
      address = `http://${value}`
    } else if (/^[\w-]+(?:\.[\w-]+)+(?::\d+)?(?:[/?#]|$)/.test(value)) {
      address = `https://${value}`
    } else return
  }
  try {
    const url = new URL(address)
    if (
      url.protocol === "http:" &&
      !["127.0.0.1", "localhost"].includes(url.hostname)
    )
      return
    if (
      url.username ||
      url.password ||
      url.port === "0" ||
      url.origin === smithOrigin
    )
      return
    return url.href
  } catch {
    return
  }
}

// Cross-origin frames don't expose internal link clicks. Track explicit visits independently
// rather than navigating the parent window's (and therefore the session's) history.
export type Visits = { urls: readonly string[]; index: number }
export const empty: Visits = { urls: [], index: -1 }

export function visit(history: Visits, url: string): Visits {
  if (history.urls[history.index] === url) return history
  const urls = [...history.urls.slice(0, history.index + 1), url].slice(-50)
  return { urls, index: urls.length - 1 }
}
