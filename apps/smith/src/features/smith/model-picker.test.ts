import { expect, test } from "vite-plus/test"
import { isMachineScopedStorageKey } from "@/lib/smith/machine"
import {
  firstModels,
  modelCatalog,
  providerLabel,
  recentModels,
  savedModels,
  splitModelKey,
  stepLevel,
} from "./model-picker"

const provider = "anthropic"

test("model labels keep the family, sort versions numerically and qualify only collisions", () => {
  const rows = modelCatalog([
    { provider, name: "Claude Opus 4.5", id: "claude-opus-4-5-20251101" },
    { provider, name: "Claude Opus 4.5 (latest)", id: "claude-opus-4-5" },
    { provider, name: "Claude Fable 5.2", id: "fable-5-2" },
    { provider, name: "Claude Fable 5.10 (latest)", id: "fable-5-10" },
  ])
  expect(rows.map((row) => row.label)).toEqual([
    "Fable 5.10",
    "Fable 5.2",
    "Opus 4.5 · Latest",
    "Opus 4.5 · 2025-11-01",
  ])
  expect(rows.at(-1)?.search).toContain("anthropic/claude-opus-4-5-20251101")
  expect(providerLabel("openai-codex")).toBe("OpenAI Codex")
})

test("recents start with the current choice and skip unavailable models and repeats", () => {
  const rows = modelCatalog(
    Array.from({ length: 6 }, (_, i) => ({
      provider,
      id: String(i),
      name: `Opus ${i}`,
    }))
  )
  const saved = JSON.stringify([
    "gone",
    "anthropic/2",
    "anthropic/2",
    ...rows.map((row) => row.key),
  ])
  expect(
    recentModels(rows, "anthropic/1", saved).map((row) => row.label)
  ).toEqual(["Opus 1", "Opus 2", "Opus 5", "Opus 4", "Opus 3"])
  expect(recentModels(rows, "", "bad data")).toEqual([])
  expect(isMachineScopedStorageKey("smith-recent-models")).toBe(true)
})

const catalog = (length: number) =>
  modelCatalog(
    Array.from({ length }, (_, i) => ({
      provider,
      id: String(i),
      name: `Opus ${i}`,
    }))
  )
const keys = (rows: Array<{ key: string }>) => rows.map((row) => row.key)

test("a choice in the open picker does not move the recent models", () => {
  const rows = catalog(20)
  const opened = {
    current: "anthropic/1",
    saved: JSON.stringify(["anthropic/1", "anthropic/2", "anthropic/3"]),
  }
  const shown = ["anthropic/1", "anthropic/2", "anthropic/3"]
  expect(keys(firstModels(rows, "anthropic/1", opened).rows)).toEqual(shown)
  expect(keys(firstModels(rows, "anthropic/3", opened).rows)).toEqual(shown)
  // Chosen in the list of a provider: it comes on top, so the choice is on the screen.
  expect(keys(firstModels(rows, "anthropic/9", opened).rows)).toEqual([
    "anthropic/9",
    ...shown,
  ])
  expect(savedModels(rows, "anthropic/3", opened.saved)).toBe(
    JSON.stringify(["anthropic/3", "anthropic/1", "anthropic/2"])
  )
})

test("a short catalog shows all its models at once", () => {
  const opened = { current: "anthropic/1", saved: null }
  expect(firstModels(catalog(7), "anthropic/1", opened)).toMatchObject({
    hasMore: false,
    rows: { length: 7 },
  })
  expect(firstModels(catalog(8), "anthropic/1", opened)).toMatchObject({
    hasMore: true,
    rows: { length: 1 },
  })
})

test("a model ID can have slashes", () => {
  expect(splitModelKey("openrouter/anthropic/claude-opus")).toEqual({
    provider: "openrouter",
    modelId: "anthropic/claude-opus",
  })
  expect(splitModelKey("openrouter")).toBeNull()
  expect(splitModelKey("openrouter/")).toBeNull()
})

test("the effort stops at the ends of its scale", () => {
  const levels = ["low", "medium", "high"]
  expect(stepLevel(levels, "low", 1)).toBe("medium")
  expect(stepLevel(levels, "low", -1)).toBeNull()
  expect(stepLevel(levels, "high", 1)).toBeNull()
})
