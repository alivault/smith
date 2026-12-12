import assert from "node:assert/strict"
import { spawn } from "node:child_process"
import { readFile } from "node:fs/promises"
import {
  createServer as createNetServer,
  type AddressInfo,
  type Socket,
} from "node:net"
import { join } from "node:path"
import { test } from "node:test"

import { WebSocket } from "ws"

import { tempDir } from "./support.ts"

async function startedPort(data: string) {
  for (let i = 0; i < 200; i++) {
    try {
      const state = JSON.parse(
        await readFile(join(data, "server.json"), "utf8")
      ) as { port: number }
      const health = await fetch(
        `http://127.0.0.1:${state.port}/api/system/health`
      )
      if (health.ok) return state.port
    } catch {
      /* Wait for startup. */
    }
    await new Promise((done) => setTimeout(done, 100))
  }
  throw new Error("The server did not start")
}

/** A TCP server that sends back what it gets, on a port that is not Smith's. */
async function echoServer() {
  const sockets = new Set<Socket>()
  const server = createNetServer((socket) => {
    sockets.add(socket)
    socket.on("error", () => {})
    socket.on("close", () => sockets.delete(socket))
    socket.on("data", (data) => socket.write(data))
  })
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve))
  return {
    port: (server.address() as AddressInfo).port,
    close: () => {
      for (const socket of sockets) socket.destroy()
      return new Promise<void>((resolve) => server.close(() => resolve()))
    },
  }
}

type Forwards = {
  ok: boolean
  reverse: unknown[]
  helper: Array<{ port: number; machineId: string; open: number }>
}

void test("GET and DELETE /api/preview/forwards, and the preview_forwards event", async () => {
  const data = await tempDir("smith-forwards-test-")
  const child = spawn(
    process.execPath,
    [
      "dist/smith-server.mjs",
      "serve",
      "--port",
      "0",
      "--data-dir",
      data,
      "--web-dir",
      "none",
    ],
    {
      env: {
        ...process.env,
        HOME: data,
        PI_CODING_AGENT_DIR: join(data, "agent"),
      },
      stdio: "ignore",
    }
  )
  const exited = new Promise<void>((done) => child.once("exit", () => done()))
  const echo = await echoServer()
  const abort = new AbortController()
  try {
    const url = `http://127.0.0.1:${await startedPort(data)}`
    const empty = (await (
      await fetch(`${url}/api/preview/forwards`)
    ).json()) as Forwards
    assert.deepEqual(empty, { ok: true, reverse: [], helper: [] })

    const stop = (body: unknown) =>
      fetch(`${url}/api/preview/forwards`, {
        method: "DELETE",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(body),
      })
    assert.equal((await stop({ clientId: "local", port: 0 })).status, 400)
    assert.equal((await stop({ port: 40000 })).status, 400)
    const missing = await stop({ clientId: "local", port: 40000 })
    assert.equal(missing.status, 404)
    assert.match(
      ((await missing.json()) as { error: string }).error,
      /not forwarded/
    )

    // The hub-level stream tells of a change.
    const events = await fetch(`${url}/api/machines/events`, {
      signal: abort.signal,
    })
    const reader = events.body!.getReader()
    const decoder = new TextDecoder()
    let text = ""
    const sawEvent = (async () => {
      while (!text.includes('"preview_forwards"')) {
        const { done, value } = await reader.read()
        if (done) throw new Error("The stream closed")
        text += decoder.decode(value, { stream: true })
      }
    })()
    // A tunnel of `smith forward` to a port that the user listed.
    const websocket = new WebSocket(
      `${url.replace("http", "ws")}/api/preview/tunnel?machine=local&port=${echo.port}&explicit=1`
    )
    websocket.on("error", () => {})
    await new Promise<void>((resolve, reject) => {
      websocket.once("open", () => resolve())
      websocket.once("error", reject)
    })
    await sawEvent
    const list = (await (
      await fetch(`${url}/api/preview/forwards`)
    ).json()) as Forwards
    assert.equal(list.helper.length, 1)
    assert.equal(list.helper[0]?.port, echo.port)
    assert.equal(list.helper[0]?.machineId, "local")
    assert.equal(list.helper[0]?.open, 1)
    websocket.close()
  } finally {
    abort.abort()
    await echo.close()
    child.kill("SIGTERM")
    await exited
  }
})
