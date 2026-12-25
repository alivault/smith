import assert from "node:assert/strict"
import { spawn } from "node:child_process"
import { once } from "node:events"
import { connect, createServer } from "node:net"
import test from "node:test"
import { listen, devPort, type Tunnel } from "./tunnel.ts"

test("SSH forwarding rejects service ports, conflicts and closed hosts", async () => {
  for (const port of [-1, 22, 443, 3141, 3143, 3144, 5432, 9222, 5173.5, 65536])
    assert.equal(devPort(port), false)
  const host = new AbortController()
  const tunnel: Tunnel = {
    signal: host.signal,
    dial: () => {
      throw new Error("unexpected")
    },
  }
  const other = createServer().listen(0, "127.0.0.1")
  await once(other, "listening")
  try {
    const addr = other.address()
    assert.ok(addr && typeof addr !== "string")
    await assert.rejects(
      listen(addr.port, tunnel, () => {}),
      { code: "EADDRINUSE" }
    )
  } finally {
    other.close()
  }
  host.abort()
  await assert.rejects(
    listen(5173, tunnel, () => {}),
    { name: "AbortError" }
  )
})

test("dropping the machine kills active pipes and releases the localhost port", async (t) => {
  const temp = createServer().listen(0, "127.0.0.1")
  await once(temp, "listening")
  const address = temp.address()
  assert.ok(address && typeof address !== "string")
  const { port } = address
  await new Promise<void>((resolve) => temp.close(() => resolve()))
  const host = new AbortController()
  let ended = 0
  const close = await listen(
    port,
    {
      signal: host.signal,
      dial: (n) => {
        assert.equal(n, port)
        return spawn(
          process.execPath,
          ["-e", "process.stdin.pipe(process.stdout)"],
          { stdio: ["pipe", "pipe", "ignore"] }
        )
      },
    },
    () => ended++
  )
  t.after(close)
  const socket = connect(port, "127.0.0.1")
  const bytes = Buffer.from([0, 255, 1, 2])
  socket.write(bytes)
  assert.deepEqual((await once(socket, "data"))[0], bytes)
  const closed = once(socket, "close")
  host.abort()
  await closed
  close()
  assert.equal(ended, 1)
  await assert.rejects(once(connect(port, "127.0.0.1"), "connect"), {
    code: "ECONNREFUSED",
  })
})
