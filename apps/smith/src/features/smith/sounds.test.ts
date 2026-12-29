import { afterEach, beforeEach, expect, test, vi } from "vite-plus/test"

import type { SmithSound } from "./sounds"

let played: Array<string>
let missing: Set<string>

beforeEach(() => {
  vi.resetModules()
  vi.useFakeTimers()
  played = []
  missing = new Set()
  const node = () => ({
    connect() {},
    gain: { value: 1, setValueAtTime() {}, exponentialRampToValueAtTime() {} },
  })
  class FakeAudioContext {
    state = "running"
    currentTime = 0
    destination = {}
    decodeAudioData = async (data: unknown) => data
    createGain = node
    createBufferSource = () => {
      const source = {
        ...node(),
        buffer: "",
        start: () => played.push(source.buffer),
      }
      return source
    }
    createOscillator = () => ({
      ...node(),
      frequency: { setValueAtTime() {}, linearRampToValueAtTime() {} },
      start: () => played.push("generated"),
      stop() {},
    })
  }
  vi.stubGlobal("window", globalThis)
  vi.stubGlobal("navigator", {
    userAgent: "Chrome/140",
    userActivation: { hasBeenActive: true, isActive: false },
  })
  vi.stubGlobal("AudioContext", FakeAudioContext)
  vi.stubGlobal("fetch", async (url: string) => ({
    ok: !missing.has(url),
    arrayBuffer: async () => url,
  }))
})

afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

async function play(...sounds: Array<SmithSound>) {
  const { playSound } = await import("./sounds")
  const results = sounds.map(playSound)
  await vi.advanceTimersByTimeAsync(200)
  return Promise.all(results)
}

test("each sound plays its own file", async () => {
  await play("done")
  await play("subagent-done")
  await play("needs-input")
  await play("error")
  expect(played).toEqual([
    "/sounds/done.mp3",
    "/sounds/subagent-done.mp3",
    "/sounds/needs-input.mp3",
    "/sounds/error.mp3",
  ])
})

test("of sounds at the same time, the most important one plays", async () => {
  expect(await play("done", "needs-input", "done")).toEqual([true, true, true])
  await play("needs-input", "error")
  expect(played).toEqual(["/sounds/needs-input.mp3", "/sounds/error.mp3"])
})

test("a sound that does not load gives a generated one, and loads later", async () => {
  missing.add("/sounds/done.mp3")
  await play("done")
  missing.clear()
  await play("done")
  expect(played).toEqual(["generated", "/sounds/done.mp3"])
})
