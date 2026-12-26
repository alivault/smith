import { createHash } from "node:crypto"
import type { Counts, Prompt } from "./contract.ts"

const address = "https://api.anthropic.com/v1/messages/count_tokens"
const messages = [{ role: "user", content: "x" }]
/** What having any tool costs is then not in the count of each tool. */
const anchor = {
  name: "anchor",
  description: "Anchor.",
  input_schema: { type: "object", properties: {}, required: [] },
}
type Body = { system?: unknown[]; tools?: unknown[] }

/**
 * Anthropic counts tokens for free, but only of whole requests: each part goes
 * alone, less an empty request. An answer is kept by the hash of its request,
 * so the same part isn't sent again.
 */
export class Counter {
  readonly #kept = new Map<string, Promise<number>>()
  #waitUntil = 0
  readonly #request: typeof fetch
  constructor(request: typeof fetch = fetch) {
    this.#request = request
  }
  async count(
    prompt: Prompt,
    key: string,
    oauth: boolean,
    signal: AbortSignal
  ): Promise<Counts | undefined> {
    const model = prompt.model?.model
    if (!model) return
    const waiting: (() => void)[] = []
    let running = 0
    const one = async (body: Body) => {
      const text = JSON.stringify({ model, messages, ...body })
      const id = createHash("sha256").update(text).digest("hex")
      const kept = this.#kept.get(id)
      if (kept) return kept
      const answer = (async () => {
        if (running >= 4) await new Promise<void>((go) => waiting.push(go))
        else running++
        try {
          return await this.#ask(text, key, oauth, signal)
        } finally {
          const next = waiting.shift()
          if (next) next()
          else running--
        }
      })()
      if (this.#kept.size >= 5000) this.#kept.clear()
      this.#kept.set(id, answer)
      answer.catch(() => this.#kept.delete(id))
      return answer
    }
    const system = (texts: readonly string[]) => ({
      system: texts.map((text) => ({ type: "text", text })),
    })
    const texts = prompt.parts.map((part) => part.text)
    const tools = prompt.tools.map((tool) => ({
      name: tool.name,
      description: tool.description,
      input_schema: JSON.parse(tool.input) as unknown,
    }))
    const nothing = await one({})
    const [whole, all, base, parts, each] = await Promise.all([
      texts.length ? one(system(texts)) : nothing,
      tools.length ? one({ tools }) : nothing,
      tools.length ? one({ tools: [anchor] }) : nothing,
      Promise.all(texts.map((text) => one(system([text])))),
      Promise.all(tools.map((tool) => one({ tools: [anchor, tool] }))),
    ])
    const less = (value: number, from: number) => Math.max(0, value - from)
    return {
      parts: parts.map((value) => less(value, nothing)),
      prompt: less(whole, nothing),
      tools: each.map((value) => less(value, base)),
      allTools: less(all, nothing),
    }
  }
  async #ask(body: string, key: string, oauth: boolean, signal: AbortSignal) {
    if (Date.now() < this.#waitUntil) throw new Error("asked to wait")
    const response = await this.#request(address, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "anthropic-version": "2023-06-01",
        ...(oauth
          ? {
              authorization: `Bearer ${key}`,
              "anthropic-beta": "claude-code-20250219,oauth-2025-04-20",
            }
          : { "x-api-key": key }),
      },
      body,
      // The sign-in goes to this address and nowhere else.
      redirect: "error",
      signal,
    })
    if (!response.ok) {
      await response.body?.cancel()
      this.#waitUntil = Date.now() + 60_000
      throw new Error(`HTTP ${response.status}`)
    }
    const { input_tokens: tokens } = (await response.json()) as {
      input_tokens?: unknown
    }
    if (typeof tokens !== "number") throw new Error("no count in the answer")
    return tokens
  }
}
