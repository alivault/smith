import assert from "node:assert/strict"
import { rmSync } from "node:fs"
import { join } from "node:path"
import { test } from "node:test"
import { pathToFileURL } from "node:url"

import { validateToolArguments } from "@earendil-works/pi-ai"
import type { ToolRegistration } from "@earendil-works/pi-durable"
import * as esbuild from "esbuild"
import Type, { type TSchema } from "typebox"

import { createSmithCodingTools } from "../src/core/coding-tools.ts"
import { StringEnum, withDescriptions } from "../src/core/schema.ts"
import { HostBridge } from "../src/extensions/host.ts"
import { createSmithExtensions } from "../src/extensions/index.ts"
import { createBrowserExtension } from "../src/plugins/builtin/browser.ts"
import type { SmithPluginServices } from "../src/plugins/contract.ts"
import { createScheduleExtension } from "../src/plugins/builtin/time/schedule.ts"
import { createWatchExtension } from "../src/plugins/builtin/time/watch.ts"
import { createTodoExtension } from "../src/plugins/builtin/todo.ts"
import { jobsForTest } from "./jobs-support.ts"
import { tempDir } from "./support.ts"

function validate(parameters: TSchema, args: unknown) {
  const tool = { name: "t", description: "", parameters }
  try {
    return {
      ok: true,
      value: validateToolArguments(tool, {
        type: "toolCall",
        id: "1",
        name: "t",
        arguments: args as never,
      }),
    }
  } catch (error) {
    return { ok: false, error: String(error) }
  }
}

function literalUnions(schema: unknown, path = ""): string[] {
  if (!schema || typeof schema !== "object") return []
  const found: string[] = []
  const record = schema as Record<string, unknown>
  const anyOf = record.anyOf
  if (
    Array.isArray(anyOf) &&
    anyOf.length > 0 &&
    anyOf.every(
      (item) => item && typeof item === "object" && "const" in (item as object)
    )
  )
    found.push(path || "/")
  for (const [key, value] of Object.entries(record))
    found.push(...literalUnions(value, `${path}/${key}`))
  return found
}

void test("StringEnum renders one enum and validates like a union of literals", () => {
  const values = ["create", "list", "cancel"] as const
  const compact = Type.Object({
    action: StringEnum(values, { description: "What to do" }),
    mode: Type.Optional(StringEnum(["a", "b"])),
  })
  const union = Type.Object({
    action: Type.Union(values.map((value) => Type.Literal(value))),
    mode: Type.Optional(Type.Union([Type.Literal("a"), Type.Literal("b")])),
  })
  assert.deepEqual(JSON.parse(JSON.stringify(compact.properties.action)), {
    description: "What to do",
    type: "string",
    enum: ["create", "list", "cancel"],
  })
  assert.ok(
    JSON.stringify(compact.properties.mode).length <
      JSON.stringify(union.properties.mode).length / 2
  )
  const cases: unknown[] = [
    { action: "create" },
    { action: "list", mode: "b" },
    { action: "remove" },
    { action: "list", mode: "c" },
    { action: 1 },
    {},
    { mode: "a" },
    { action: null },
  ]
  for (const args of cases) {
    const left = validate(compact, args)
    const right = validate(union, args)
    assert.equal(left.ok, right.ok, JSON.stringify(args))
    if (left.ok) assert.deepEqual(left.value, right.value)
  }
  assert.equal(validate(compact, { action: "create" }).ok, true)
  assert.equal(validate(compact, { action: "remove" }).ok, false)
})

void test("withDescriptions replaces descriptions by path, in a copy", () => {
  const schema = Type.Object({
    path: Type.String({ description: "long" }),
    edits: Type.Array(
      Type.Object({ oldText: Type.String({ description: "long" }) }),
      { description: "long" }
    ),
  })
  const short = withDescriptions(schema, {
    path: "p",
    edits: "e",
    "edits.oldText": "o",
  })
  const text = (value: unknown) =>
    (value as { description?: string }).description
  assert.equal(text(short.properties.path), "p")
  assert.equal(text(short.properties.edits), "e")
  assert.equal(text(short.properties.edits.items.properties.oldText), "o")
  assert.equal(text(schema.properties.path), "long")
  assert.throws(() => withDescriptions(schema, { nope: "x" }), /nope/)
  assert.equal(
    validate(short, { path: "a", edits: [{ oldText: "x" }] }).ok,
    true
  )
  assert.equal(validate(short, { path: "a" }).ok, false)
})

void test("Smith tools have no unions of string literals", async () => {
  const dataDir = await tempDir()
  const host = new HostBridge()
  const { extensions } = createSmithExtensions({ host, dataDir })
  const time = {
    notify: async () => undefined,
    cancelTask: async () => undefined,
    actionDenied: async () => undefined,
    commandRefusal: async () => undefined,
  }
  const tools: ToolRegistration[] = [
    ...(createSmithCodingTools({ host, shellPrefix: () => undefined }).tools ??
      []),
    ...extensions.flatMap((extension) => extension.tools ?? []),
    ...(createTodoExtension().tools ?? []),
    ...(createScheduleExtension(time).tools ?? []),
    ...(createWatchExtension(time).tools ?? []),
    ...(jobsForTest(host, dataDir).extension.tools ?? []),
    ...(createBrowserExtension({} as SmithPluginServices).tools ?? []),
  ]
  const names = tools.map((tool) => tool.name)
  for (const name of [
    "todo",
    "watch",
    "schedule",
    "ask_user",
    "browser",
    "agents",
    "terminal",
  ])
    assert.ok(names.includes(name), name)
  for (const tool of tools)
    assert.deepEqual(literalUnions(tool.parameters), [], tool.name)
  const edit = tools.find((tool) => tool.name === "edit")!
  assert.equal(
    validate(edit.parameters, {
      path: "a",
      edits: [{ oldText: "x", newText: "y" }],
    }).ok,
    true
  )
  assert.equal(validate(edit.parameters, { path: "a" }).ok, false)
  const todo = tools.find((tool) => tool.name === "todo")!
  assert.equal(validate(todo.parameters, { op: "set", items: [] }).ok, true)
  assert.equal(validate(todo.parameters, { op: "drop" }).ok, false)
})

void test("web_search lists its providers once, as one enum", async () => {
  const root = join(import.meta.dirname, "..")
  const outfile = join(root, "dist", `web-access-test-${process.pid}.mjs`)
  const pkg = (await import("../package.json", { with: { type: "json" } }))
    .default as { dependencies: Record<string, string> }
  const external = Object.keys(pkg.dependencies).filter(
    (name) => name !== "pi-web-access"
  )
  await esbuild.build({
    absWorkingDir: root,
    entryPoints: ["src/plugins/builtin/web-access/extension.ts"],
    outfile,
    bundle: true,
    platform: "node",
    format: "esm",
    target: "node26",
    logLevel: "error",
    external: [...external, ...external.map((name) => `${name}/*`)],
    banner: {
      js: 'import { createRequire as __r } from "node:module"; const require = __r(import.meta.url);',
    },
  })
  const loaded = import(pathToFileURL(outfile).href).finally(() =>
    rmSync(outfile, { force: true })
  )
  const module = (await loaded) as {
    createWebAccessExtension: () => { tools?: ToolRegistration[] }
    searchProviders: () => string[]
  }
  const tools = module.createWebAccessExtension().tools ?? []
  const search = tools.find((tool) => tool.name === "web_search")
  if (!search) return
  assert.deepEqual(literalUnions(search.parameters), [])

  for (const tool of tools)
    assert.ok(!JSON.stringify(tool.parameters).includes("~optional"))
  const provider = (
    search.parameters as unknown as {
      properties: Record<string, { type?: string; enum?: string[] }>
    }
  ).properties.provider!
  assert.equal(provider.type, "string")
  const providers = module.searchProviders()
  assert.deepEqual(provider.enum, ["auto", "all", ...providers])
  assert.ok(!providers.includes("kimi"))
  const text = JSON.stringify(search.parameters)
  for (const name of providers.slice(0, 5))
    assert.equal(text.split(`"${name}"`).length - 1, 1, name)
  assert.equal(validate(search.parameters, { query: "x" }).ok, true)
  assert.equal(
    validate(search.parameters, { query: "x", provider: providers[0] }).ok,
    true
  )
  assert.equal(
    validate(search.parameters, { query: "x", provider: "nope" }).ok,
    false
  )
  assert.equal(validate(search.parameters, { query: "x", foo: 1 }).ok, false)
})
