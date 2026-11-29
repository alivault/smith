/**
 * Syntax colors for code blocks. The server highlights with Shiki
 * (`POST /api/highlight`) and colors each token with a `--sh-token-*`
 * variable; the app maps them to the Xcode default theme colors.
 */
import { useEffect, useState } from "react"
import { DynamicColorIOS, type ColorValue } from "react-native"

import { apiPost } from "./api"

export type Token = { text: string; color?: ColorValue }

const xcode = (light: string, dark: string) => DynamicColorIOS({ light, dark })

const TOKEN_COLORS: Record<string, ColorValue> = {
  keyword: xcode("#9B2393", "#FF7AB2"),
  string: xcode("#C41A16", "#FF8170"),
  "string-expression": xcode("#C41A16", "#FF8170"),
  comment: xcode("#5D6C79", "#7F8C98"),
  constant: xcode("#1C00CF", "#D9C97C"),
  function: xcode("#326D74", "#67B7A4"),
  parameter: xcode("#0F68A0", "#4EB0CC"),
  link: xcode("#0E0EFF", "#6699FF"),
  inserted: xcode("#1F7A1F", "#7BD88F"),
  deleted: xcode("#C41A16", "#FF8170"),
  changed: xcode("#9C6500", "#E5C07B"),
}

const cache = new Map<string, Token[] | null>()

const NAMED: Record<string, string> = {
  lt: "<",
  gt: ">",
  quot: '"',
  apos: "'",
  amp: "&",
  nbsp: "\u00a0",
}

/** The text of HTML: named and numeric (`&#60;`, `&#x3C;`) entities. */
export function decode(text: string) {
  return text.replace(
    /&(#x[0-9a-f]+|#\d+|[a-z]+);/gi,
    (entity, name: string) => {
      if (name[0] === "#") {
        const code =
          name[1] === "x" || name[1] === "X"
            ? parseInt(name.slice(2), 16)
            : parseInt(name.slice(1), 10)
        return Number.isFinite(code) ? String.fromCodePoint(code) : entity
      }
      return NAMED[name.toLowerCase()] ?? entity
    }
  )
}

/** The tokens of Shiki HTML: one span per token, one `.line` span per line. */
export function tokensFromHtml(html: string): Token[] {
  const tokens: Token[] = []
  const lines = html.split(/<span class="line">/).slice(1)
  lines.forEach((line, index) => {
    if (index > 0) tokens.push({ text: "\n" })
    const pattern =
      /<span style="color:var\(--sh-token-([a-z-]+)\)">([^<]*)<\/span>|<span[^>]*>([^<]*)<\/span>/g
    let match: RegExpExecArray | null
    while ((match = pattern.exec(line))) {
      const text = decode(match[2] ?? match[3] ?? "")
      if (!text) continue
      const color = match[1] ? TOKEN_COLORS[match[1]] : undefined
      tokens.push(color ? { text, color } : { text })
    }
  })
  return tokens
}

export function useHighlight(
  server: string,
  code: string,
  language: string | undefined,
  enabled = true
) {
  const key = `${language ?? ""}\0${code}`
  const [tokens, setTokens] = useState<Token[] | null | undefined>(() =>
    cache.get(key)
  )
  useEffect(() => {
    if (!enabled || !language || !server) return
    const cached = cache.get(key)
    if (cached !== undefined) {
      setTokens(cached)
      return
    }
    let cancelled = false
    apiPost<{ html?: string }>(server, "/api/highlight", { code, language })
      .then((result) => {
        const next = result.html ? tokensFromHtml(result.html) : null
        cache.set(key, next)
        if (cache.size > 300) cache.delete(cache.keys().next().value!)
        if (!cancelled) setTokens(next)
      })
      .catch(() => undefined)
    return () => {
      cancelled = true
    }
  }, [server, key, code, language, enabled])
  return tokens
}
