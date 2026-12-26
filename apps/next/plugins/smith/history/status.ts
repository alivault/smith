// Reads what Git says about a working copy, and what it says when it refuses.

export type FileState = {
  path: string
  /** Where a renamed file was. */
  from?: string
  kind: "new" | "changed" | "deleted" | "renamed" | "conflict"
  staged: boolean
}
export type Status = {
  /** Empty while no branch is checked out. */
  branch: string
  upstream: string
  ahead: number
  behind: number
  files: FileState[]
  /** More files changed than are listed. */
  more: boolean
}
const most = 1000

/** `git status --porcelain=v2 --branch -z` */
export function parseStatus(text: string): Status {
  const status: Status = {
    branch: "",
    upstream: "",
    ahead: 0,
    behind: 0,
    files: [],
    more: false,
  }
  const rows = text.split("\0")
  for (let i = 0; i < rows.length; i++) {
    const row = rows[i]!
    if (row.startsWith("# branch.head ")) {
      const name = row.slice(14)
      status.branch = name === "(detached)" ? "" : name
    } else if (row.startsWith("# branch.upstream ")) {
      status.upstream = row.slice(18)
    } else if (row.startsWith("# branch.ab ")) {
      const match = /^\+(\d+) -(\d+)$/.exec(row.slice(12))
      status.ahead = Number(match?.[1] ?? 0)
      status.behind = Number(match?.[2] ?? 0)
    } else {
      const file = fileOf(row, rows[i + 1])
      if (!file) continue
      if (row[0] === "2") i++
      if (status.files.length >= most) status.more = true
      else status.files.push(file)
    }
  }
  return status
}
function fileOf(row: string, next: string | undefined): FileState | undefined {
  if (row.startsWith("? "))
    return { path: row.slice(2), kind: "new", staged: false }
  const type = row[0]
  if (type !== "1" && type !== "2" && type !== "u") return
  // The path is last and may hold spaces, after a fixed number of fields.
  const fields = type === "1" ? 8 : type === "2" ? 9 : 10
  const parts = row.split(" ")
  if (parts.length <= fields) return
  const path = parts.slice(fields).join(" ")
  const [index, tree] = parts[1]!
  if (type === "u") return { path, kind: "conflict", staged: false }
  const staged = index !== "."
  if (type === "2") return { path, from: next ?? "", kind: "renamed", staged }
  const letters = `${index}${tree}`
  return {
    path,
    kind: letters.includes("D") ? "deleted" : index === "A" ? "new" : "changed",
    staged,
  }
}

const said: [RegExp, string][] = [
  [
    /non-fast-forward|fetch first|tip of your current branch is behind/i,
    "The remote has commits that are not here yet. Pull first.",
  ],
  [
    /stale info/i,
    "The remote changed since the last fetch, so nothing was overwritten. Fetch and look again.",
  ],
  [
    /not possible to fast-forward|divergent branches|diverging/i,
    "Both sides have new commits. Rebase or merge them in a terminal, or ask the agent to.",
  ],
  [
    /would be overwritten by (merge|checkout|revert)/i,
    "Changes here would be overwritten. Commit or discard them first.",
  ],
  [
    /could not read (username|password)|authentication failed|permission denied \(publickey|terminal prompts disabled/i,
    "Git could not sign in to the remote. Check that git push works in a terminal on this machine.",
  ],
  [
    /could not resolve host|unable to access|connection (refused|timed out)/i,
    "Git could not reach the remote.",
  ],
  [
    /please tell me who you are|unable to auto-detect email/i,
    "Git does not know your name yet. Set user.name and user.email in a terminal on this machine.",
  ],
  [
    /nothing to commit|no changes added to commit/i,
    "There is nothing to commit in these files.",
  ],
  [
    /already (checked out|used by worktree)/i,
    "That branch is checked out in another worktree.",
  ],
  [/a branch named .* already exists/i, "A branch with that name exists."],
  [/index\.lock/i, "Another Git command is running here. Try again shortly."],
]

/** Why Git refused, in words. Its own last lines where these don't know it. */
export function explain(output: string) {
  for (const [pattern, words] of said) if (pattern.test(output)) return words
  const lines = output
    // A remote's address can hold a sign-in.
    .replace(/\/\/[^/\s@]+@/g, "//")
    .replace(/\u001b\[[0-9;]*[A-Za-z]/g, "")
    .split(/[\r\n]+/)
    .map((line) => line.replace(/[\x00-\x1f\x7f]/g, " ").trim())
    .filter((line) => line && !/^(hint|remote):?/i.test(line))
  const last = lines.slice(-3).join(" ").slice(-400)
  return last ? `Git: ${last}` : "Git could not do that."
}

/** Whether Git takes it as a branch name, before asking Git. */
export const branchName = (name: string) =>
  name.length <= 200 &&
  /^[^\s~^:?*[\\\x00-\x20\x7f-]([^\s~^:?*[\\\x00-\x20\x7f]*)$/.test(name) &&
  !/\.\.|@\{|\/\/|\/$|\.lock$|\.$/.test(name)
