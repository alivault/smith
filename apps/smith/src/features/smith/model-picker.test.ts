import { expect, test } from "vite-plus/test"
import { isMachineScopedStorageKey } from "@/lib/smith/machine"
import { modelCatalog, providerLabel, recentModels } from "./model-picker"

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
