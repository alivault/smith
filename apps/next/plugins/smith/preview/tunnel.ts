import type { ChildProcessByStdio } from "node:child_process"
import { createServer } from "node:net"
import type { Readable, Writable } from "node:stream"

export type Tunnel = {
  signal: AbortSignal
  dial: (port: number) => ChildProcessByStdio<Writable, Readable, null>
}
const reserved = new Set([
  3141, 3142, 3143, 3144, 3149, 3150, 3151, 8799, 9222, 2375, 2376, 5432, 6379,
  27017,
])
export function devPort(port: number) {
  return (
    Number.isInteger(port) &&
    port >= 1024 &&
    port <= 65535 &&
    !reserved.has(port)
  )
}

// No HTTP rewriting: HMR, WebSockets and binary responses use the same pipe.
// The listener and every live pipe die with the trusted machine connection.
export async function listen(port: number, tunnel: Tunnel, ended: () => void) {
  if (!devPort(port)) throw new Error("Not a development port")
  tunnel.signal.throwIfAborted()
  const pipes = new Set<() => void>()
  let closed = false
  const server = createServer((socket) => {
    socket.on("error", () => socket.destroy())
    if (closed || pipes.size >= 32) return socket.destroy()
    let child: ReturnType<Tunnel["dial"]>
    try {
      child = tunnel.dial(port)
    } catch {
      return socket.destroy()
    }
    function stop() {
      if (!pipes.delete(stop)) return
      socket.destroy()
      child.kill()
    }
    pipes.add(stop)
    socket.once("close", stop)
    child.once("error", stop)
    child.once("close", () => socket.end())
    child.stdin.on("error", stop)
    child.stdout.on("error", stop)
    socket.pipe(child.stdin)
    child.stdout.pipe(socket)
  })
  function close() {
    if (closed) return
    closed = true
    tunnel.signal.removeEventListener("abort", close)
    server.close()
    for (const stop of pipes) stop()
    ended()
  }
  await new Promise<void>((resolve, reject) => {
    server.once("error", reject)
    server.listen({ host: "127.0.0.1", port, exclusive: true }, () => {
      server.off("error", reject)
      server.on("error", close)
      resolve()
    })
  })
  if (tunnel.signal.aborted) {
    close()
    tunnel.signal.throwIfAborted()
  }
  tunnel.signal.addEventListener("abort", close, { once: true })
  return close
}
