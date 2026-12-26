import {
  arr,
  bool,
  EpochMs,
  int,
  method,
  obj,
  lit,
  oneOf,
  opt,
  Server,
  SessionId,
  type Static,
  str,
  union,
} from "@earendil-works/pi-roam/v1"
import { Location } from "@earendil-works/pi-roam/v1/harness"
import { smith } from "../plugin.ts"

export const messages = smith.messages(
  {
    en: {
      title: "History",
      commit: "Commit",
      open: "Open Git history",
      denied:
        "Git history requires a Smith owner with session access and Use permission on this machine.",
      unavailable:
        "Cannot read Git history. Check that this folder is in a Git repository with commits.",
      refused: (why: string) => why,
      failed: "Cannot read this commit. Refresh the history and try again.",
    },
  },
  "history"
)

export const limit = 100
// Only full SHA-1 and SHA-256 object IDs. No flags, paths or revision expressions.
export const objectId = str({ pattern: "^[a-f0-9]{40}([a-f0-9]{24})?$" })
const commit = obj({ id: objectId, author: str(), at: EpochMs, subject: str() })
export type Commit = Static<typeof commit>
const path = str({ min: 1, max: 4096 })
const file = obj({
  path,
  from: opt(str()),
  kind: oneOf("added", "changed", "deleted", "renamed"),
  added: int(),
  removed: int(),
  binary: bool(),
})
export type CommitFile = Static<typeof file>
const detail = obj({
  subject: str(),
  body: str(),
  author: str(),
  at: EpochMs,
  parents: arr(objectId),
  files: arr(file),
  /** Not all files are here. */
  cut: bool(),
})
export type Detail = Static<typeof detail>

const working = obj({
  root: str(),
  branch: str(),
  upstream: str(),
  ahead: int(),
  behind: int(),
  remote: str(),
  /** Differs once the changed lines differ. */
  mark: str(),
  branches: arr(str()),
  files: arr(
    obj({
      path: str(),
      from: opt(str()),
      kind: oneOf("new", "changed", "deleted", "renamed", "conflict"),
      staged: bool(),
    })
  ),
  more: bool(),
})
export type Working = Static<typeof working>
const branch = str({ min: 1, max: 200 })
const act = union([
  obj({ kind: lit("fetch") }),
  obj({ kind: lit("pull") }),
  obj({ kind: lit("push"), force: opt(bool()) }),
  obj({
    kind: lit("commit"),
    message: str({ min: 1, max: 20000 }),
    paths: arr(path, { max: 1000 }),
    push: opt(bool()),
  }),
  obj({ kind: lit("switch"), branch }),
  obj({ kind: lit("create"), branch }),
  obj({ kind: lit("discard"), path, confirmed: lit(true) }),
])
export type Act = Static<typeof act>

export const History = smith.remote("history", {
  version: 4,
  params: { session: SessionId },
  hostAddress: () => Server(),
  admission: obj({}),
  state: {},
  methods: {
    status: method(obj({ at: Location }), working),
    act: method(obj({ at: Location, act }), str()),
    recent: method(obj({ at: Location }), arr(commit)),
    show: method(obj({ at: Location, id: objectId }), detail),
    patch: method(
      obj({ at: Location, id: objectId, path, from: opt(path) }),
      obj({ text: str(), cut: bool() })
    ),
  },
})
