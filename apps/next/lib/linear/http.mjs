import { createServer } from "node:http"
import { spawn } from "node:child_process"
import { randomBytes, createHash } from "node:crypto"
import { secret } from "./store.mjs"

const host = "127.0.0.1"
export function reply(res, status, text = "", headers = {}) {
  res.writeHead(status, {
    "Cache-Control": "no-store",
    "Content-Type": "text/plain; charset=utf-8",
    "Referrer-Policy": "no-referrer",
    "Content-Security-Policy": "default-src 'none'; frame-ancestors 'none'",
    Connection: "close",
    ...headers,
  })
  res.end(text)
}
export async function loopback(port, handle, makeServer = createServer) {
  const server = makeServer(
    { requestTimeout: 10000, headersTimeout: 5000, maxHeaderSize: 16384 },
    handle
  )
  server.maxConnections = 16
  server.setTimeout(10000, (socket) => socket.destroy())
  await new Promise((resolve, reject) => {
    server.once("error", () =>
      reject(new Error("Cannot start Linear loopback listener."))
    )
    server.listen(port, host, resolve)
  })
  return {
    port: server.address().port,
    close() {
      return new Promise((resolve) => {
        server.close(resolve)
        server.closeAllConnections()
      })
    },
  }
}
function openBrowser(local) {
  const [cmd, ...args] =
    process.platform === "darwin"
      ? ["open", local]
      : process.platform === "win32"
        ? ["rundll32.exe", "url.dll,FileProtocolHandler", local]
        : ["xdg-open", local]
  return new Promise((resolve, reject) => {
    const child = spawn(cmd, args, { stdio: "ignore", shell: false })
    child.once("error", reject)
    child.once("spawn", () => {
      child.unref()
      resolve()
    })
  })
}
// The launcher sees only a local start address. Client secrets and tokens
// never enter a URL; the OAuth code/state are neither printed nor persisted.
export async function authorize(
  { clientId, callbackPort },
  { open = openBrowser, makeServer, timeout = 120000 } = {}
) {
  const state = randomBytes(32).toString("base64url")
  const verifier = randomBytes(32).toString("base64url")
  const result = Promise.withResolvers()
  let started = false,
    done = false
  const server = await loopback(
    callbackPort,
    (req, res) => {
      if (
        done ||
        req.method !== "GET" ||
        req.headers.host !== address ||
        req.headers.origin ||
        (req.headers["sec-fetch-site"] === "cross-site" &&
          req.url === "/linear/start")
      )
        return reply(res, 404)
      if (req.url === "/linear/start" && !started) {
        started = true
        const query = new URLSearchParams({
          client_id: clientId,
          redirect_uri: redirect,
          response_type: "code",
          actor: "app",
          scope: "read,write,app:assignable,app:mentionable",
          state,
          code_challenge_method: "S256",
          code_challenge: createHash("sha256")
            .update(verifier)
            .digest("base64url"),
        })
        return reply(res, 302, "", {
          Location: `https://linear.app/oauth/authorize?${query}`,
        })
      }
      if (!started || !req.url?.startsWith("/linear/callback?"))
        return reply(res, 404)
      const params = new URLSearchParams(
        req.url.slice(req.url.indexOf("?") + 1)
      )
      if (params.getAll("state").length !== 1 || params.get("state") !== state)
        return reply(res, 400, "Invalid login state.")
      done = true
      const code = params.get("code")
      const accepted =
        !params.has("error") &&
        params.getAll("code").length === 1 &&
        secret(code)
      res.once("finish", () =>
        accepted
          ? result.resolve({ code, redirect, verifier })
          : result.reject(new Error("Linear login declined."))
      )
      reply(
        res,
        accepted ? 200 : 400,
        "Return to the terminal to check Linear login. You can close this tab."
      )
    },
    makeServer
  )
  const address = `${host}:${server.port}`,
    redirect = `http://${address}/linear/callback`
  const timer = setTimeout(
    () => result.reject(new Error("Linear login timed out.")),
    Math.min(timeout, 120000)
  )
  try {
    Promise.resolve()
      .then(() => open(`http://${address}/linear/start`))
      .catch(() =>
        result.reject(new Error("Could not launch a browser for Linear login."))
      )
    return await result.promise
  } finally {
    done = true
    clearTimeout(timer)
    await server.close()
  }
}
