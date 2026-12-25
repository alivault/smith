import {
  arr,
  bool,
  int,
  lit,
  union,
  method,
  obj,
  oneOf,
  opt,
  Server,
  SessionId,
  type Static,
  str,
} from "@earendil-works/pi-roam/v1"
import { Location } from "@earendil-works/pi-roam/v1/harness"
import {
  changedFiles,
  databaseId,
  inspection,
  inspectionKind,
  revision,
  pageSize,
  fileLimit,
} from "./inspection.ts"
import { smith } from "../plugin.ts"

export const messages = smith.messages(
  {
    en: {
      title: "GitHub",
      open: "Open GitHub pane",
      denied:
        "Only a Smith owner with access to this session and Use permission on its machine can use GitHub.",
      unavailable: "This machine is unavailable.",
      refused: (why: string) => why,
    },
  },
  "github"
)

export const segmentSchema = oneOf("issues", "prs", "actions")
const query = obj({
  at: Location,
  segment: segmentSchema,
  state: oneOf(
    "open",
    "closed",
    "merged",
    "all",
    "success",
    "failure",
    "in_progress",
    "queued",
    "cancelled"
  ),
})
export type Query = Static<typeof query>

const result = obj({
  repo: str(),
  account: opt(str()),
  notice: opt(str()),
  rows: arr(
    obj({
      id: int(),
      number: int(),
      title: str(),
      status: str(),
      updated: str(),
      author: str(),
      branch: str(),
      body: str(),
      labels: arr(str()),
    })
  ),
})
export type Result = Static<typeof result>

const issueNumber = int({ min: 1, max: 2147483647 })
const target = { at: Location, repo: str({ min: 3, max: 160 }) }
export const titleLimit = 256
export const bodyLimit = 8192
export const labelLimit = 512
const change = union([
  obj({
    kind: lit("create"),
    title: str({ min: 1, max: titleLimit }),
    body: str({ max: bodyLimit }),
    labels: str({ max: labelLimit }),
  }),
  obj({
    kind: lit("comment"),
    number: issueNumber,
    body: str({ min: 1, max: bodyLimit }),
  }),
  obj({ kind: oneOf("close", "not_planned", "reopen"), number: issueNumber }),
])
export type Change = Static<typeof change>
const detail = obj({
  title: str(),
  body: str(),
  author: str(),
  created: str(),
  state: oneOf("open", "closed"),
  reason: str(),
  assignees: arr(str()),
  labels: arr(str()),
  comments: arr(obj({ author: str(), body: str(), created: str() })),
})
export type Detail = Static<typeof detail>
const oid = str({ pattern: "^[0-9a-f]{40}$" })
const node = str({ min: 1, max: 200, pattern: "^[A-Za-z0-9_=+/-]+$" })
const method_ = oneOf("squash", "merge", "rebase")
export type MergeMethod = Static<typeof method_>
/** GitHub takes 65,536 characters. */
export const pullBodyLimit = 60000
const pull = obj({
  account: str(),
  id: str(),
  state: oneOf("open", "closed", "merged"),
  draft: bool(),
  mine: bool(),
  canUpdate: bool(),
  canWrite: bool(),
  /** May merge without what the repository requires. */
  canForce: bool(),
  canLabel: bool(),
  reviewers: arr(str()),
  labels: arr(str()),
  suggested: arr(str()),
  available: arr(str()),
  auto: opt(method_),
  canEnable: bool(),
  canDisable: bool(),
  repositoryId: str(),
  removable: bool(),
  title: str(),
  body: str(),
  head: str(),
  oid: str(),
  base: str(),
  fork: bool(),
  local: oneOf("same", "fork"),
  conflicts: bool(),
  merge: str(),
  methods: arr(method_),
  method: method_,
  squash: obj({ title: str(), body: str() }),
  failedRuns: arr(int()),
  threads: arr(
    obj({
      id: str(),
      resolved: bool(),
      outdated: bool(),
      path: str(),
      line: int(),
      hunk: str(),
      comments: arr(obj({ author: str(), at: str(), body: str() })),
    })
  ),
})
export type Pull = Static<typeof pull>
const pullDraft = obj({
  repo: str(),
  account: str(),
  branch: str(),
  base: str(),
  bases: arr(str()),
  push: oneOf("none", "push", "publish"),
  open: opt(obj({ number: int(), title: str(), draft: bool() })),
  /** Why there can't be one now, empty if there can. */
  reason: str(),
})
export type PullDraft = Static<typeof pullDraft>
const ref = str({ min: 1, max: 250 })
const line = int({ min: 1, max: 10000000 })
const words = str({ min: 1, max: pullBodyLimit })
const pullAct = union([
  obj({
    kind: lit("edit"),
    number: issueNumber,
    field: oneOf("reviewer", "label"),
    remove: bool(),
    value: str({ min: 1, max: 100 }),
  }),
  obj({
    kind: lit("auto"),
    number: issueNumber,
    oid,
    method: method_,
    enable: bool(),
  }),
  obj({ kind: lit("deleteBranch"), number: issueNumber, oid, head: ref }),
  obj({
    kind: lit("create"),
    branch: ref,
    base: ref,
    title: str({ min: 1, max: titleLimit }),
    body: str({ max: pullBodyLimit }),
    draft: bool(),
  }),
  obj({ kind: lit("comment"), number: issueNumber, body: words }),
  obj({
    kind: lit("review"),
    number: issueNumber,
    id: node,
    oid,
    event: oneOf("COMMENT", "APPROVE", "REQUEST_CHANGES"),
    body: str({ max: pullBodyLimit }),
    comments: arr(
      obj({
        path: str({ min: 1, max: 1024 }),
        line,
        from: opt(line),
        side: oneOf("LEFT", "RIGHT"),
        body: str({ min: 1, max: 4000 }),
      }),
      { max: 50 }
    ),
  }),
  obj({ kind: lit("reply"), thread: node, body: words }),
  obj({ kind: lit("resolve"), thread: node, resolved: bool() }),
  obj({
    kind: lit("merge"),
    number: issueNumber,
    oid,
    method: method_,
    title: str({ max: 500 }),
    body: str({ max: 20000 }),
    force: bool(),
    /** Deletes the branch on GitHub once it is merged. */
    remove: bool(),
  }),
  obj({ kind: lit("draft"), id: node, draft: bool() }),
  obj({ kind: lit("state"), number: issueNumber, open: bool() }),
  obj({ kind: lit("update"), number: issueNumber, oid }),
  obj({
    kind: lit("rerun"),
    runs: arr(databaseId, { min: 1, max: 20 }),
    all: bool(),
  }),
  obj({ kind: lit("cancel"), run: databaseId }),
  obj({ kind: lit("checkout"), number: issueNumber }),
])
export type PullAct = Static<typeof pullAct>

export const GitHub = smith.remote("github", {
  version: 6,
  params: { session: SessionId },
  hostAddress: () => Server(),
  admission: obj({}),
  state: {},
  methods: {
    pull: method(obj({ ...target, number: issueNumber }), pull),
    draft: method(obj({ at: Location }), pullDraft),
    act: method(
      obj({ ...target, account: str({ min: 1, max: 100 }), act: pullAct }),
      obj({ text: str(), number: opt(int()) })
    ),
    /** The end of what a job printed: its failed steps, or all of it. */
    log: method(
      obj({ ...target, job: databaseId, failed: bool() }),
      obj({ text: str(), cut: bool() })
    ),
    list: method(query, result),
    inspect: method(
      obj({ ...target, kind: inspectionKind, id: databaseId }),
      obj({ detail: opt(inspection) })
    ),
    files: method(
      obj({
        ...target,
        number: issueNumber,
        revision,
        page: int({ min: 1, max: fileLimit / pageSize }),
      }),
      obj({ files: opt(changedFiles) })
    ),
    issue: method(
      obj({ ...target, number: issueNumber }),
      obj({ detail: opt(detail) })
    ),
    applyIssue: method(
      obj({
        ...target,
        account: str({ min: 1, max: 100 }),
        change,
        confirmed: lit(true),
      }),
      obj({
        outcome: oneOf("done", "blocked", "uncertain"),
        number: opt(issueNumber),
      })
    ),
  },
})
