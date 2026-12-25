import { checkValue } from "@earendil-works/pi-roam/v1"
import { origin, repository, type Capture } from "./issues.ts"
import {
  detailLink,
  revision,
  type Revision,
  pageSize,
  fileLimit,
  patchLimit,
  type ChangedFiles,
  count,
  type Inspection,
  type InspectionKind,
} from "./inspection.ts"

const fields = {
  prs: "number,title,body,author,state,isDraft,headRefName,baseRefName,updatedAt,reviewDecision,mergeStateStatus,baseRefOid,headRefOid,changedFiles,additions,deletions,comments,reviews,statusCheckRollup",
  actions:
    "databaseId,number,displayTitle,workflowName,headBranch,headSha,event,status,conclusion,startedAt,updatedAt,jobs",
}
function record(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value))
    throw new Error("Invalid GitHub response")
  return value as Record<string, unknown>
}
function positive(value: unknown) {
  if (typeof value !== "number" || !Number.isSafeInteger(value) || value <= 0)
    throw new Error("Invalid GitHub ID")
  return value
}

// The runner caps the complete response and drops stderr. Bound the projected
// text and item counts separately to keep a busy run or PR cheap to display.
export async function inspect(
  capture: Capture,
  repo: string,
  kind: InspectionKind,
  id: number
): Promise<Inspection | undefined> {
  if (
    !detailLink(repo, kind, id) ||
    (kind === "prs" && id > 2147483647) ||
    repository(await capture(origin)) !== repo
  )
    return
  const output = await capture([
    "gh",
    kind === "prs" ? "pr" : "run",
    "view",
    String(id),
    "--repo",
    `github.com/${repo}`,
    "--json",
    fields[kind],
  ])
  if (
    !output ||
    output.length > 4_000_000 ||
    repository(await capture(origin)) !== repo
  )
    return
  const raw = record(JSON.parse(output))
  if ((kind === "prs" ? raw.number : raw.databaseId) !== id) return
  let truncated = false
  function text(value: unknown, max = 256) {
    if (typeof value !== "string") return ""
    const clean = value.replace(/[\p{Cc}\p{Cf}]/gu, (c) =>
      c === "\n" || c === "\t" ? c : ""
    )
    if (clean.length <= max) return clean
    truncated = true
    return clean.slice(0, max - 1) + "…"
  }
  function rows(value: unknown, limit: number, recent = false) {
    if (value == null) return []
    if (!Array.isArray(value)) throw new Error("Invalid GitHub list")
    if (value.length > limit) truncated = true
    return (recent ? value.slice(-limit) : value.slice(0, limit)).map(record)
  }
  function author(user: unknown) {
    return user == null ? "" : text(record(user).login)
  }
  function message(item: Record<string, unknown>) {
    return {
      author: author(item.author),
      at: text(item.submittedAt ?? item.createdAt, 64),
      body: text(item.body, 2048),
      state: text(item.state, 64),
    }
  }
  function status(item: Record<string, unknown>) {
    return text(item.conclusion || item.state || item.status, 64)
  }
  function check(item: Record<string, unknown>) {
    return { name: text(item.name || item.context), status: status(item) }
  }
  const updated = text(raw.updatedAt, 64)
  if (kind === "prs") {
    const snapshot = {
      base: raw.baseRefOid,
      head: raw.headRefOid,
      files: raw.changedFiles,
      added: raw.additions,
      removed: raw.deletions,
    }
    return {
      kind,
      ...(checkValue(revision, snapshot) === undefined
        ? { revision: snapshot as Revision }
        : {}),
      updated,
      title: text(raw.title),
      author: author(raw.author),
      status:
        raw.isDraft === true && raw.state === "OPEN" ? "DRAFT" : status(raw),
      branch: text(`${text(raw.headRefName)} → ${text(raw.baseRefName)}`),
      description: text(raw.body, 16000),
      decision: text(raw.reviewDecision, 64),
      merge: text(raw.mergeStateStatus, 64),
      checks: rows(raw.statusCheckRollup, 50).map(check),
      reviews: rows(raw.reviews, 20, true).map(message),
      comments: rows(raw.comments, 20, true).map(message),
      truncated,
    }
  }
  let remaining = 200
  const jobs = rows(raw.jobs, 50).map((job) => {
    const steps = rows(job.steps, Math.min(30, remaining)).map(check)
    remaining -= steps.length
    return {
      id: positive(job.databaseId),
      ...check(job),
      started: text(job.startedAt, 64),
      completed: text(job.completedAt, 64),
      steps,
    }
  })
  return {
    kind,
    updated,
    title: text(raw.displayTitle),
    workflow: text(raw.workflowName),
    number: positive(raw.number),
    status: status(raw),
    branch: text(raw.headBranch),
    event: text(raw.event, 64),
    commit:
      typeof raw.headSha === "string" && /^[a-f0-9]{7,64}$/i.test(raw.headSha)
        ? raw.headSha.slice(0, 8)
        : "",
    started: text(raw.startedAt, 64),
    jobs,
    truncated,
  }
}

// Paths and patches are display data only. In particular a path is never
// resolved against the checkout, used as a key, or sent back to gh.
function fileName(value: unknown) {
  if (typeof value !== "string" || !value) throw new Error("Missing filename")
  const clean = value.replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/gu, "�")
  return clean.length > 1024
    ? clean.slice(0, 511) + "…" + clean.slice(-512)
    : clean
}
function lines(value: unknown) {
  if (typeof value !== "number" || checkValue(count, value) !== undefined)
    throw new Error("Invalid line count")
  return value
}
function preview(item: Record<string, unknown>): ChangedFiles[number] {
  const source = typeof item.patch === "string" ? item.patch : ""
  const bounded = source
    .slice(0, patchLimit)
    .replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/gu, (c) =>
      c === "\n" || c === "\t" ? c : "�"
    )
  const patch = bounded.split("\n", 240).join("\n")
  const status =
    typeof item.status === "string" &&
    /^(added|removed|modified|renamed|copied|changed|unchanged)$/.test(
      item.status
    )
      ? item.status
      : "unknown"
  const added = lines(item.additions),
    removed = lines(item.deletions)
  return {
    path: fileName(item.filename),
    ...(item.previous_filename
      ? { previous: fileName(item.previous_filename) }
      : {}),
    status,
    added,
    removed,
    patch,
    truncated:
      patch.length < source.length ||
      (!!patch &&
        (patch.split("\n").filter((line) => line.startsWith("+")).length <
          added ||
          patch.split("\n").filter((line) => line.startsWith("-")).length <
            removed)),
  }
}

// GitHub's files endpoint takes a PR number rather than an immutable commit.
// Bracket it with reads of both refs, and verify the base repository as well
// (e.g. a renamed repository can otherwise redirect the REST requests).
export async function files(
  capture: Capture,
  repo: string,
  id: number,
  snapshot: Revision,
  page: number
): Promise<ChangedFiles | undefined> {
  if (
    !detailLink(repo, "prs", id) ||
    id > 2147483647 ||
    checkValue(revision, snapshot) !== undefined ||
    !Number.isInteger(page) ||
    page < 1 ||
    page > Math.ceil(Math.min(snapshot.files, fileLimit) / pageSize)
  )
    return
  const endpoint = `repos/${repo}/pulls/${id}`
  async function get(path: string) {
    const raw = await capture([
      "gh",
      "api",
      "--hostname",
      "github.com",
      "--method",
      "GET",
      path,
    ])
    if (!raw || raw.length > 4_000_000)
      throw new Error("Unavailable GitHub response")
    return JSON.parse(raw) as unknown
  }
  async function matches() {
    const pr = record(await get(endpoint))
    const base = record(pr.base)
    const name = record(base.repo).full_name
    return (
      pr.number === id &&
      typeof name === "string" &&
      name.toLowerCase() === repo.toLowerCase() &&
      base.sha === snapshot.base &&
      record(pr.head).sha === snapshot.head &&
      pr.changed_files === snapshot.files &&
      pr.additions === snapshot.added &&
      pr.deletions === snapshot.removed
    )
  }
  if (repository(await capture(origin)) !== repo || !(await matches())) return
  const data = await get(`${endpoint}/files?per_page=${pageSize}&page=${page}`)
  if (
    !Array.isArray(data) ||
    data.length !==
      Math.min(pageSize, snapshot.files - (page - 1) * pageSize) ||
    !(await matches()) ||
    repository(await capture(origin)) !== repo
  )
    return
  return data.map((item) => preview(record(item)))
}
