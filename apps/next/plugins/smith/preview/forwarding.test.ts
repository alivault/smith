import assert from "node:assert/strict"
import test from "node:test"
import { defaultSource, forwardUrl, planPreview } from "./forwarding.ts"

const smith = "https://smith.example"
const existing = {
  port: 5173,
  url: "https://private.example",
  public: true,
  publicUrl: "https://public.example",
}

test("local stays local; a remote or unrecognized machine never falls back to browser localhost", () => {
  assert.equal(defaultSource("device", "device"), "browser")
  assert.equal(defaultSource(undefined, "device"), "browser")
  assert.equal(defaultSource("remote", "device"), "machine")
  assert.equal(defaultSource("remote", undefined), "machine")
  assert.deepEqual(
    planPreview("5173", smith, "browser", [existing], "Offline"),
    { kind: "visit", url: "http://localhost:5173/" }
  )
  assert.deepEqual(
    planPreview("5173", smith, "machine", [existing], "Offline"),
    { kind: "error", reason: "Offline" }
  )
  assert.deepEqual(
    planPreview("https://example.org", smith, "machine", [], "Offline"),
    { kind: "visit", url: "https://example.org/" }
  )
})

test("a new port is only offered for confirmation, never opened directly", () => {
  for (const input of [
    "3000",
    "127.0.0.1:3000/path",
    ":3000?a=b",
    "http://localhost:3000/#foo",
  ]) {
    const plan = planPreview(input, smith, "machine", [existing])
    assert.equal(plan.kind, "confirm")
    assert.equal(plan.port, 3000)
  }
  for (const bad of [
    "0",
    "65536",
    "22",
    "localhost:443",
    "https://smith.example",
    "http://remote.example:1234",
    "javascript:foo",
  ]) {
    assert.equal(planPreview(bad, smith, "machine", []).kind, "error", bad)
  }
})

test("an existing public forward is reused via its private origin, preserving path, query and fragment", () => {
  for (const path of [
    "/",
    "/app?q=a%20b#top",
    "//elsewhere.example/path",
    "/%2f%2fevil.example",
  ]) {
    assert.deepEqual(planPreview(`5173${path}`, smith, "machine", [existing]), {
      kind: "visit",
      url: existing.url + path,
    })
  }
})

test("missing and unsafe carrier URLs never trigger a second open or a public fallback", () => {
  for (const url of [
    null,
    "",
    smith,
    "private.example",
    "https://user:pass@example.org",
    "https://host/path",
    "https://host/?token=x",
    "http://localhost:3000",
    "javascript:foo",
  ]) {
    const row = { ...existing, url }
    assert.equal(forwardUrl(row, smith), undefined)
    assert.equal(planPreview("5173", smith, "machine", [row]).kind, "error")
  }
})

test("SSH forwards are only usable beside Smith and never on its cookie host", () => {
  const row = { port: 5173, forward: "ssh" + "a".repeat(20), url: null }
  assert.equal(forwardUrl(row, smith), undefined)
  assert.equal(forwardUrl(row, "http://localhost:5173"), undefined)
  assert.equal(
    forwardUrl(
      row,
      "http://localhost:3143",
      new URL("http://localhost:5173//example.org/test?x#y")
    ),
    "http://127.0.0.1:5173//example.org/test?x#y"
  )
  assert.equal(
    forwardUrl(row, "http://127.0.0.1:3143"),
    "http://localhost:5173/"
  )
})
