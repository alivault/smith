import {
  arr,
  bool,
  int,
  lit,
  obj,
  oneOf,
  opt,
  str,
  type Static,
  union,
} from "@earendil-works/pi-roam/v1"

export const inspectionKind = oneOf("prs", "actions")
export type InspectionKind = Static<typeof inspectionKind>
export const databaseId = int({ min: 1, max: Number.MAX_SAFE_INTEGER })
export const pageSize = 20
export const fileLimit = 3000 // GitHub's pull request files endpoint limit.
export const patchLimit = 12000
export const count = int({ min: 0, max: 2147483647 })
const oid = str({ min: 40, max: 40, pattern: "^[0-9a-f]{40}$" })
export const revision = obj({
  base: oid,
  head: oid,
  files: count,
  added: count,
  removed: count,
})
export type Revision = Static<typeof revision>
const path = str({ min: 1, max: 1024 })
export const changedFiles = arr(
  obj({
    path,
    previous: opt(path),
    status: str({ max: 32 }),
    added: count,
    removed: count,
    patch: str({ max: patchLimit }),
    truncated: bool(),
  }),
  { max: pageSize }
)
export type ChangedFiles = Static<typeof changedFiles>
const name = str({ max: 256 })
const status = str({ max: 64 })
const check = obj({ name, status })
const message = obj({
  author: name,
  at: status,
  body: str({ max: 2048 }),
  state: status,
})
const job = obj({
  id: databaseId,
  name,
  status,
  started: status,
  completed: status,
  steps: arr(check, { max: 30 }),
})
const common = {
  title: name,
  branch: name,
  status,
  updated: status,
  truncated: bool(),
}
export const inspection = union([
  obj({
    ...common,
    kind: lit("prs"),
    revision: opt(revision),
    author: name,
    description: str({ max: 16000 }),
    decision: status,
    merge: status,
    checks: arr(check, { max: 50 }),
    reviews: arr(message, { max: 20 }),
    comments: arr(message, { max: 20 }),
  }),
  obj({
    ...common,
    kind: lit("actions"),
    workflow: name,
    number: databaseId,
    event: status,
    commit: status,
    started: status,
    jobs: arr(job, { max: 50 }),
  }),
])
export type Inspection = Static<typeof inspection>

// Never use URLs supplied by a comment, workflow, check provider or gh.
export function detailLink(
  repo: string,
  kind: InspectionKind,
  id: number,
  job?: number
) {
  if (
    !/^[\w-]+\/(?!\.{1,2}$)[\w.-]+$/.test(repo) ||
    !Number.isSafeInteger(id) ||
    id < 1
  )
    return
  const root = `https://github.com/${repo}`
  if (kind === "prs")
    return job === undefined ? `${root}/pull/${id}` : undefined
  if (kind !== "actions") return
  const run = `${root}/actions/runs/${id}`
  if (job === undefined) return run
  return Number.isSafeInteger(job) && job > 0 ? `${run}/job/${job}` : undefined
}
