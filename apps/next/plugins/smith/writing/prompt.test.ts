import assert from "node:assert/strict"
import test from "node:test"
import {
  commitPrompt,
  files,
  parsePullText,
  parseSubject,
  secret,
  share,
} from "./prompt.ts"

test("secrets are named, never read", async () => {
  for (const path of [".env", "a/.env.local", "id_rsa", "x/key.pem", ".npmrc"])
    assert.ok(secret(path), path)
  for (const path of [".env.example", "environment.ts", "keys.ts", "a.md"])
    assert.ok(!secret(path), path)
  const patch =
    "diff --git a/.env b/.env\n+TOKEN=hidden\ndiff --git a/a.ts b/a.ts\n+shown\n"
  const read: string[] = []
  const prompt = await commitPrompt(
    async (argv) => ({
      ok: true,
      said: "",
      out: argv.includes("ls-files")
        ? ".env\0a.ts\0"
        : argv.includes("diff")
          ? patch
          : "Earlier subject",
    }),
    [".env", "a.ts", ".env.local", "b.ts"],
    async (path) => {
      read.push(path)
      return `text of ${path}`
    }
  )
  assert.deepEqual(read, ["b.ts"])
  assert.ok(!prompt!.includes("hidden"))
  for (const each of [
    "+shown",
    "text of b.ts",
    ".env.local",
    "Earlier subject",
  ])
    assert.ok(prompt!.includes(each), each)
})
test("a long file leaves room for the others", () => {
  const text = share(["a".repeat(90_000), "short", "b".repeat(90_000)], 1000)
  assert.ok(text.length <= 1010)
  assert.ok(text.includes("\nshort\n"))
  assert.ok(text.includes("bbb"))
  assert.equal(files("").length, 0)
})
test("answers without the wrapping models add", () => {
  assert.equal(parseSubject('```\n"Fix the grid"\n```'), "Fix the grid")
  assert.equal(parseSubject("\nSubject: Fix it\nmore"), "Fix it")
  assert.deepEqual(
    parsePullText("# Title: Fix the grid\n\nIt was `wide`.\n\n- One"),
    { title: "Fix the grid", body: "It was `wide`.\n\n- One" }
  )
  assert.deepEqual(parsePullText("```markdown\nOne\n\n```ts\nx\n```\n```"), {
    title: "One",
    body: "```ts\nx\n```",
  })
})
