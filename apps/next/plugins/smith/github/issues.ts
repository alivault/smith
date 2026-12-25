import type { Change, Detail } from "./contract.ts"
import { bodyLimit, labelLimit, titleLimit } from "./contract.ts"

export type Capture = (argv: string[]) => Promise<string>
export const origin = ["git", "config", "--get", "remote.origin.url"]
// Only GitHub.com, and only the owner/repo pair. Never forward a remote URL
// (which may contain a token), arbitrary CLI output, or a diagnostic to the UI.
export function repository(remote: string) {
  const match =
    /^(?:git@github\.com:|(?:ssh:\/\/git@|https:\/\/)github\.com\/)([\w-]+\/(?!\.{1,2}(?:\.git)?\/?$)[\w.-]+?)(?:\.git)?\/?$/i.exec(
      remote.trim()
    )
  return match?.[1] ?? ""
}
const api = ["gh", "api", "--hostname", "github.com"]
export async function account(capture: Capture) {
  const login = (await capture([...api, "user", "--jq", ".login"])).trim()
  return /^[a-zA-Z0-9_-]{1,100}$/.test(login) ? login : ""
}
const text = (value: unknown) => (typeof value === "string" ? value : "")
const login = (user: unknown) =>
  user && typeof user === "object" && "login" in user ? text(user.login) : ""
const validNumber = (n: number) =>
  Number.isInteger(n) && n > 0 && n <= 2147483647
export async function view(
  capture: Capture,
  repo: string,
  number: number
): Promise<Detail | undefined> {
  if (
    !repo ||
    !validNumber(number) ||
    repository(await capture(origin)) !== repo
  )
    return
  const raw = JSON.parse(
    await capture([
      "gh",
      "issue",
      "view",
      String(number),
      "--repo",
      `github.com/${repo}`,
      "--json",
      "number,title,body,author,createdAt,state,stateReason,labels,assignees,comments",
    ])
  )
  if (
    raw.number !== number ||
    !["OPEN", "CLOSED"].includes(raw.state) ||
    typeof raw.title !== "string" ||
    !Array.isArray(raw.comments ?? [])
  )
    return
  return {
    title: raw.title,
    body: text(raw.body),
    author: login(raw.author),
    created: text(raw.createdAt),
    state: raw.state === "OPEN" ? "open" : "closed",
    reason: text(raw.stateReason),
    labels: Array.isArray(raw.labels)
      ? raw.labels.map((l: { name: unknown }) => text(l.name))
      : [],
    assignees: Array.isArray(raw.assignees)
      ? raw.assignees.map(login).filter(Boolean)
      : [],
    comments: (raw.comments ?? []).map((item: Record<string, unknown>) => ({
      body: text(item.body),
      author: login(item.author),
      created: text(item.createdAt),
    })),
  }
}

// ExecutionEnv.exec accepts argv, not stdin. --raw-field is literal (never
// --field, which interprets @file and placeholders). No shell, editor or
// implicit repository. Neither user text nor diagnostics are logged here.
function command(repo: string, change: Change) {
  const path = `repos/${repo}/issues`
  const fields = (...pairs: string[]) =>
    pairs.flatMap((pair) => ["--raw-field", pair])
  if (change.kind === "create") {
    const title = change.title.trim()
    const labels = change.labels
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean)
    if (
      !title ||
      change.title.length > titleLimit ||
      /[\r\n]/.test(title) ||
      change.labels.length > labelLimit ||
      labels.length > 20 ||
      labels.some((s) => s.length > 50) ||
      change.body.length > bodyLimit
    )
      return
    return [
      ...api,
      "--method",
      "POST",
      path,
      ...fields(
        `title=${title}`,
        `body=${change.body}`,
        ...labels.map((label) => `labels[]=${label}`)
      ),
    ]
  }
  if (!validNumber(change.number)) return
  const target = `${path}/${change.number}`
  if (change.kind === "comment") {
    if (!change.body.trim() || change.body.length > bodyLimit) return
    return [
      ...api,
      "--method",
      "POST",
      `${target}/comments`,
      ...fields(`body=${change.body}`),
    ]
  }
  if (!["close", "not_planned", "reopen"].includes(change.kind)) return
  const reopen = change.kind === "reopen"
  return [
    ...api,
    "--method",
    "PATCH",
    target,
    ...fields(
      `state=${reopen ? "open" : "closed"}`,
      `state_reason=${reopen ? "reopened" : change.kind === "not_planned" ? "not_planned" : "completed"}`
    ),
  ]
}

export async function apply(
  capture: Capture,
  repo: string,
  actor: string,
  change: Change,
  checkUse: () => Promise<void>
): Promise<{ outcome: "blocked" | "done" | "uncertain"; number?: number }> {
  const blocked = { outcome: "blocked" } as const
  const uncertain = { outcome: "uncertain" } as const
  const argv = command(repo, change)
  if (
    !argv ||
    argv.some((s) => s.includes("\0")) ||
    !actor ||
    !repo ||
    repository(await capture(origin)) !== repo
  )
    return blocked
  if ((await account(capture)) !== actor) return blocked
  const root = `repos/${repo}`
  const info = JSON.parse(
    await capture([...api, root, "--jq", "{full_name,has_issues,archived}"])
  )
  if (
    info.full_name?.toLowerCase() !== repo.toLowerCase() ||
    info.archived !== false ||
    info.has_issues !== true
  )
    return blocked
  if (change.kind !== "create") {
    // The REST issues endpoint can also mutate a PR. Reject PRs, moves,
    // and stale state transitions before dispatching the single mutation.
    const issue = JSON.parse(
      await capture([
        ...api,
        `${root}/issues/${change.number}`,
        "--jq",
        "{number,state,repository_url,pull_request}",
      ])
    )
    if (
      issue.number !== change.number ||
      issue.pull_request ||
      issue.repository_url?.toLowerCase() !==
        `https://api.github.com/${root}`.toLowerCase() ||
      !["open", "closed"].includes(issue.state) ||
      (change.kind !== "comment" &&
        issue.state !== (change.kind === "reopen" ? "closed" : "open"))
    )
      return blocked
  }
  if (repository(await capture(origin)) !== repo) return blocked
  await checkUse()
  // Once dispatched, even an error or missing response may mean success.
  // Never resubmit. Only the user can decide after checking GitHub.
  try {
    const result = JSON.parse(await capture(argv))
    if (change.kind === "comment")
      return Number.isSafeInteger(result.id) && result.id > 0
        ? { outcome: "done", number: change.number }
        : uncertain
    if (!validNumber(result.number) || result.pull_request) return uncertain
    if (
      change.kind !== "create" &&
      (result.number !== change.number ||
        result.state !== (change.kind === "reopen" ? "open" : "closed"))
    )
      return uncertain
    return { outcome: "done", number: result.number }
  } catch {
    return uncertain
  }
}
