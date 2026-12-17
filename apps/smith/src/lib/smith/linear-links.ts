/**
 * Linear issue references in Markdown: `ABC-123` (for the team keys of the
 * connected workspace only) and Linear issue URLs. A remark plugin makes the
 * identifiers links; the anchor of the Markdown renderer shows a hover card
 * for each Linear issue link.
 */

const ISSUE_URL_PATTERN =
  /^https:\/\/linear\.app\/([^/]+)\/issue\/([A-Za-z][A-Za-z0-9_]*-\d+)(?:[/?#]|$)/

/** The identifier of a Linear issue URL, such as `ABC-123`, or undefined. */
export function linearIssueFromHref(href: string | undefined) {
  if (!href) return undefined
  const match = ISSUE_URL_PATTERN.exec(href)
  return match ? match[2]!.toUpperCase() : undefined
}

export function linearIssueUrl(urlKey: string, identifier: string) {
  return `https://linear.app/${urlKey}/issue/${identifier}`
}

function escapeRegExp(text: string) {
  return text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")
}

/** The pattern of issue identifiers for these team keys; null without keys. */
export function issueRefPattern(keys: ReadonlyArray<string>) {
  const clean = keys.filter((key) => /^[A-Za-z][A-Za-z0-9_]*$/.test(key))
  if (clean.length === 0) return null
  return new RegExp(
    `(?<![\\w/#-])(${clean.map(escapeRegExp).join("|")})-(\\d+)(?![\\w-])`,
    "g"
  )
}

export type TextPart = { text: string } | { identifier: string; text: string }

/** Split text into plain parts and issue identifiers. */
export function splitIssueRefs(text: string, pattern: RegExp | null) {
  if (!pattern) return [{ text }]
  const parts: Array<TextPart> = []
  let last = 0
  pattern.lastIndex = 0
  for (const match of text.matchAll(pattern)) {
    const start = match.index
    if (start > last) parts.push({ text: text.slice(last, start) })
    parts.push({
      identifier: `${match[1]}-${match[2]}`,
      text: match[0],
    })
    last = start + match[0].length
  }
  if (last < text.length) parts.push({ text: text.slice(last) })
  return parts.length > 0 ? parts : [{ text }]
}

type MdNode = {
  type: string
  value?: string
  url?: string
  children?: Array<MdNode>
}

/** Node types whose text must stay as it is. */
const SKIP = new Set(["link", "linkReference", "inlineCode", "code", "html"])

/**
 * A remark plugin: issue identifiers of these team keys become links to
 * Linear. Text inside links and code stays as it is.
 */
export function remarkLinearIssues(options: {
  keys: ReadonlyArray<string>
  urlKey: string
}) {
  const pattern = issueRefPattern(options.keys)
  return (tree: MdNode) => {
    if (!pattern || !options.urlKey) return
    const visit = (node: MdNode) => {
      if (!node.children || SKIP.has(node.type)) return
      const next: Array<MdNode> = []
      for (const child of node.children) {
        if (child.type !== "text" || !child.value) {
          visit(child)
          next.push(child)
          continue
        }
        for (const part of splitIssueRefs(child.value, pattern)) {
          next.push(
            "identifier" in part
              ? {
                  type: "link",
                  url: linearIssueUrl(options.urlKey, part.identifier),
                  children: [{ type: "text", value: part.text }],
                }
              : { type: "text", value: part.text }
          )
        }
      }
      node.children = next
    }
    visit(tree)
  }
}
