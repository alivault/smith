import { readFile } from "node:fs/promises"
import { watch } from "node:fs"
import { createServer } from "node:http"
import { extname, join } from "node:path"

const PORT = Number(process.env.PORT ?? 4173)
const TYPES = {
  ".css": "text/css",
  ".html": "text/html",
  ".js": "text/javascript",
  ".svg": "image/svg+xml",
}
const RELOAD = `<script>new EventSource("/reload").onmessage = () => location.reload()</script>`

const pages = new Set()
let timer
watch(import.meta.dirname, { recursive: true }, (_, name) => {
  if (!/^(src|index|styles)/.test(name ?? "")) return
  clearTimeout(timer)
  timer = setTimeout(() => {
    for (const page of pages) page.write("data: changed\n\n")
  }, 120)
})

createServer(async (request, response) => {
  const { pathname } = new URL(request.url, "http://localhost")
  if (pathname === "/reload") {
    response.writeHead(200, { "content-type": "text/event-stream" })
    pages.add(response)
    request.on("close", () => pages.delete(response))
    return
  }
  const file = pathname === "/" ? "/index.html" : pathname
  try {
    const body = await readFile(join(import.meta.dirname, file))
    response.writeHead(200, {
      "content-type": TYPES[extname(file)] ?? "text/plain",
      "cache-control": "no-store",
    })
    response.end(file === "/index.html" ? body + RELOAD : body)
  } catch {
    response.writeHead(404).end("Not found")
  }
}).listen(PORT, "127.0.0.1", () => {
  console.log(`\n  skylight is ready\n\n  Local: http://localhost:${PORT}/\n`)
})
