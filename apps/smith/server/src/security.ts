import type { IncomingMessage } from "node:http"

import { ApiError } from "./http.ts"

export function isLoopback(host: string) {
  return ["127.0.0.1", "::1", "localhost"].includes(host)
}

/** Tailscale Serve keeps the MagicDNS host when it proxies to loopback. */
function isTailscaleHost(host: string) {
  return host.toLowerCase().endsWith(".ts.net")
}

/** Network access is controlled by Tailscale/firewall rules, not an app token. */
export class Security {
  readonly host: string

  constructor(host: string) {
    this.host = host
  }

  /** Apply the same browser request checks to HTTP, SSE, and terminal sockets. */
  check(request: IncomingMessage) {
    const authority = this.#checkHost(request)
    const origin = request.headers.origin
    if (origin && new URL(origin).host !== authority)
      throw new ApiError(403, "Cross-origin requests are not allowed")
  }

  /**
   * The Smith Chrome extension's socket: its origin is
   * `chrome-extension://<id>`, so the same-origin rule does not apply. The
   * socket then needs the token of a paired extension
   * (`services/browser-extension.ts`); a web page cannot use it.
   */
  checkExtension(request: IncomingMessage) {
    this.#checkHost(request)
    const origin = request.headers.origin
    if (origin && !/^chrome-extension:\/\/[a-p]{32}$/.test(origin))
      throw new ApiError(403, "Only the Smith extension may connect here")
  }

  #checkHost(request: IncomingMessage) {
    const authority = request.headers.host
    if (!authority) throw new ApiError(400, "Host is required")
    const url = new URL(`http://${authority}`)
    const hostname = url.hostname.replace(/^\[|\]$/g, "")
    if (
      isLoopback(this.host) &&
      !isLoopback(hostname) &&
      !isTailscaleHost(hostname)
    ) {
      throw new ApiError(403, "Host is not allowed")
    }
    return authority
  }
}
