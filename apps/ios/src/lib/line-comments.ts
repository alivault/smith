/**
 * Comments on lines of a file or a diff, for the agent's next message, like
 * the web's line comments (`features/smith/composer-utils.ts`). Touch and
 * hold a line in the file viewer or a diff to add one. The composer shows
 * them and sends them under the message text, in the web's format, so the
 * agent gets the same prompt from both apps.
 *
 * They stay in memory for each agent until the message goes out.
 */
import { useSyncExternalStore } from "react"

export type FileLineComment = {
  kind: "file"
  id: string
  path: string
  startLine: number
  endLine: number
  /** The commented lines, so the agent sees what the user saw. */
  snippet: string
  text: string
}

export type DiffLineComment = {
  kind: "diff"
  id: string
  path: string
  lineNumber: number
  side: "additions" | "deletions"
  /** "working tree changes", or the short hash of a commit. */
  source: string
  text: string
}

export type LineComment = FileLineComment | DiffLineComment

type NewComment = Omit<FileLineComment, "id"> | Omit<DiffLineComment, "id">

const EMPTY: LineComment[] = []
const comments = new Map<string, LineComment[]>()
const listeners = new Set<() => void>()

function set(agentPath: string, next: LineComment[]) {
  if (next.length === 0) comments.delete(agentPath)
  else comments.set(agentPath, next)
  for (const listener of listeners) listener()
}

function subscribe(listener: () => void) {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

export function addLineComment(agentPath: string, comment: NewComment) {
  const id = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`
  set(agentPath, [
    ...(comments.get(agentPath) ?? []),
    { ...comment, id } as LineComment,
  ])
}

export function removeLineComment(agentPath: string, id: string) {
  set(
    agentPath,
    (comments.get(agentPath) ?? []).filter((comment) => comment.id !== id)
  )
}

export function clearLineComments(agentPath: string) {
  set(agentPath, [])
}

export function useLineComments(agentPath: string) {
  return useSyncExternalStore(subscribe, () => comments.get(agentPath) ?? EMPTY)
}

export function lineCommentReference(comment: LineComment) {
  if (comment.kind === "diff")
    return `${comment.path}:L${comment.lineNumber} (${
      comment.side === "deletions" ? "old" : "new"
    })`
  return comment.endLine > comment.startLine
    ? `${comment.path}:L${comment.startLine}-L${comment.endLine}`
    : `${comment.path}:L${comment.startLine}`
}

/** The most lines and characters of code that a file comment sends. */
const SNIPPET_MAX_LINES = 20
const SNIPPET_MAX_CHARS = 2000

/** The code of a file comment: the lines, shortened to the limits. */
export function lineCommentSnippet(lines: string[]) {
  const kept: string[] = []
  let chars = 0
  for (const line of lines) {
    if (
      kept.length >= SNIPPET_MAX_LINES ||
      chars + line.length > SNIPPET_MAX_CHARS
    )
      break
    kept.push(line)
    chars += line.length + 1
  }
  const omitted = lines.length - kept.length
  if (omitted > 0)
    kept.push(`… (${omitted} more line${omitted === 1 ? "" : "s"})`)
  return kept.join("\n")
}

function codeFence(code: string) {
  const longest = Math.max(
    2,
    ...Array.from(code.matchAll(/`+/g), (match) => match[0].length)
  )
  return "`".repeat(longest + 1)
}

function fileComment(comment: FileLineComment) {
  const line = `- ${lineCommentReference(comment)}: ${comment.text}`
  if (!comment.snippet) return line
  const fence = codeFence(comment.snippet)
  const extension = comment.path.match(/\.([A-Za-z0-9]+)$/)?.[1] ?? ""
  const code = [
    `${fence}${extension.toLowerCase()}`,
    ...comment.snippet.split("\n"),
    fence,
  ]
    .map((codeLine) => (codeLine ? `  ${codeLine}` : codeLine))
    .join("\n")
  return `${line}\n${code}`
}

/** The message with its comments, as the web's `buildComposerPromptMessage`. */
export function messageWithComments(text: string, list: LineComment[]) {
  const used = list.filter((comment) => comment.text.trim())
  const diff = used.filter(
    (comment): comment is DiffLineComment => comment.kind === "diff"
  )
  const file = used.filter(
    (comment): comment is FileLineComment => comment.kind === "file"
  )
  return [
    text.trim(),
    diff.length
      ? `Diff comments:\n${diff
          .map(
            (comment) =>
              `- ${lineCommentReference(comment)} in ${comment.source}: ${comment.text}`
          )
          .join("\n")}`
      : "",
    file.length ? `File comments:\n${file.map(fileComment).join("\n")}` : "",
  ]
    .filter(Boolean)
    .join("\n\n")
}
