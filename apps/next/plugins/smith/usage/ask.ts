import {
  anthropicWindows,
  codexAccount,
  codexWindows,
  type Window,
} from "./windows.ts"

const most = 256 * 1024
/**
 * Asks a provider how much of the subscription is used. The sign-in goes to
 * that provider's own fixed address and nowhere else: a redirect is an error.
 */
export async function askUsage(
  provider: string,
  token: string,
  signal: AbortSignal,
  request: typeof fetch = fetch,
  /** Told why there is no answer, in words that hold nothing of the request. */
  refused: (why: string) => void = () => {}
): Promise<Window[] | undefined> {
  const account = codexAccount(token)
  const ask =
    provider === "anthropic"
      ? {
          url: "https://api.anthropic.com/api/oauth/usage",
          headers: { "anthropic-beta": "oauth-2025-04-20" },
          read: anthropicWindows,
        }
      : provider === "openai-codex"
        ? {
            url: "https://chatgpt.com/backend-api/wham/usage",
            headers: account ? { "ChatGPT-Account-Id": account } : {},
            read: codexWindows,
          }
        : undefined
  if (!ask) return []
  const response = await request(ask.url, {
    headers: {
      ...(ask.headers as Record<string, string>),
      Authorization: `Bearer ${token}`,
      Accept: "application/json",
      "User-Agent": "smith",
    },
    redirect: "error",
    signal: AbortSignal.any([signal, AbortSignal.timeout(5000)]),
  })
  if (!response.ok || !response.body) {
    await response.body?.cancel()
    refused(`HTTP ${response.status}`)
    return
  }
  const chunks: Uint8Array[] = []
  let size = 0
  for await (const chunk of response.body as unknown as AsyncIterable<Uint8Array>) {
    size += chunk.byteLength
    if (size > most) return
    chunks.push(chunk)
  }
  return ask.read(JSON.parse(Buffer.concat(chunks).toString("utf8")))
}

/** Which built-in providers have such limits, by a subscription sign-in. */
export const metered = (provider: string, method: string) =>
  method === "oauth" &&
  (provider === "anthropic" || provider === "openai-codex")

/**
 * "Sign in with ChatGPT" shares a subscription with other apps, but its token
 * only runs models. OpenAI shows the limits on a page of its own.
 */
export const usagePage = (provider: string, method: string) =>
  method === "oauth" && provider === "openai"
    ? "https://chatgpt.com/settings/usage"
    : undefined

/**
 * One question a minute for each account, whoever asks. These addresses refuse
 * frequent requests. A failure keeps the last good answer for a while.
 */
export class UsageCache {
  readonly #kept = new Map<
    string,
    { asked: number; good: number; windows: Window[]; busy?: Promise<void> }
  >()
  async read(
    key: string,
    ask: () => Promise<Window[] | undefined>,
    failed: () => void = () => {},
    now = Date.now
  ): Promise<Window[]> {
    let row = this.#kept.get(key)
    if (!row) {
      if (this.#kept.size >= 64) this.#kept.clear()
      this.#kept.set(key, (row = { asked: -Infinity, good: 0, windows: [] }))
    }
    const kept = row
    if (!kept.busy && now() - kept.asked >= 60_000) {
      kept.asked = now()
      kept.busy = ask()
        .then((windows) => {
          if (!windows) return
          kept.windows = windows
          kept.good = now()
        })
        // Never the reason: it could name the request.
        .catch(() => {
          // It may never have reached the provider, so try again soon.
          kept.asked = now() - 50_000
          failed()
        })
        .finally(() => delete kept.busy)
    }
    await kept.busy
    return now() - kept.good < 15 * 60_000 ? kept.windows : []
  }
}
