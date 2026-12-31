import { readFile, realpath, stat } from "node:fs/promises"
import { extname, join, sep } from "node:path"

import {
  badRequest,
  contentTypeOf,
  HANDLED,
  notFound,
  type Router,
} from "../../http.ts"
import { PLUGIN_BRIDGE } from "./bridge.ts"
import type { LivePlugins } from "./live.ts"

const MAX_PAGE_FILE_BYTES = 32 * 1024 * 1024
const MAX_ERROR_LENGTH = 2000

const PAGE_POLICY = [
  "sandbox allow-scripts allow-forms allow-modals allow-downloads allow-popups allow-popups-to-escape-sandbox",
  "default-src 'none'",
  "script-src 'self' 'unsafe-inline' 'unsafe-eval' blob:",
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: blob:",
  "media-src 'self' data: blob:",
  "font-src 'self' data:",
  "worker-src blob:",
  "connect-src 'none'",
  "form-action 'none'",
  "base-uri 'none'",
  "frame-ancestors 'self'",
].join("; ")

export function isPluginPagePath(url: string | undefined) {
  return /^(\/m\/[^/?]+)?\/api\/plugins\/[^/?]+\/page\//.test(url ?? "")
}

export function withBridge(html: string) {
  const script = `<script>${PLUGIN_BRIDGE}</script>`
  const start = /<head(\s[^>]*)?>|<html(\s[^>]*)?>|<!doctype[^>]*>/gi
  let end = 0
  for (const match of html.matchAll(start)) {
    end = match.index + match[0].length
    if (match[0].toLowerCase().startsWith("<head")) break
  }
  return html.slice(0, end) + script + html.slice(end)
}

export function addPluginPageRoutes(router: Router, plugins: LivePlugins) {
  router.get("/api/plugins/:id/page/(.+)", async (request, response) => {
    const id = request.params.id ?? ""
    const directory = plugins.pageDir(id)
    if (!directory) throw notFound(`The plugin ${id} has no page here`)
    const inside = decodeURIComponent(
      request.path.slice(request.path.indexOf("/page/") + "/page/".length)
    )
    const file = await pageFile(directory, inside)
    const isHtml = extname(file) === ".html"
    const content = await readFile(file)
    const body = isHtml ? withBridge(content.toString("utf8")) : content
    response.writeHead(200, {
      "content-type": contentTypeOf(file),
      "content-length": Buffer.byteLength(body),
      "cache-control": "no-store",
      "content-security-policy": PAGE_POLICY,
      "x-content-type-options": "nosniff",
      "referrer-policy": "no-referrer",
      "access-control-allow-origin": "null",
    })
    response.end(body)
    return HANDLED
  })

  router.post("/api/plugins/:id/page-run", async (request) => {
    const body = await request.body<{
      agentId?: unknown
      command?: unknown
      input?: unknown
    }>()
    const input = body.input ?? {}
    if (
      typeof body.command !== "string" ||
      typeof input !== "object" ||
      Array.isArray(input)
    )
      throw badRequest("smith.run needs a command name and an object")
    try {
      const result = await plugins.run(request.params.id ?? "", body.command, {
        agentId: typeof body.agentId === "string" ? body.agentId : "",
        body: input as Record<string, unknown>,
      })
      return { ok: true, result }
    } catch (error) {
      throw badRequest(error instanceof Error ? error.message : String(error))
    }
  })

  router.post("/api/plugins/:id/page-error", async (request) => {
    const body = await request.body<{ message?: unknown; revision?: unknown }>()
    if (typeof body.message !== "string" || typeof body.revision !== "number")
      throw badRequest("message and revision are required")
    plugins.addPageError(
      request.params.id ?? "",
      body.revision,
      body.message.slice(0, MAX_ERROR_LENGTH)
    )
    return { ok: true }
  })
}

async function pageFile(directory: string, inside: string) {
  const missing = notFound(`There is no page file ${inside}`)
  try {
    const root = await realpath(directory)
    const file = await realpath(join(root, inside))
    const info = await stat(file)
    if (!file.startsWith(root + sep) || !info.isFile()) throw missing
    if (info.size > MAX_PAGE_FILE_BYTES)
      throw badRequest(`${inside} is too large`)
    return file
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code) throw missing
    throw error
  }
}
