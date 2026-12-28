/**
 * The state of the repositories of many folders, for the Projects page
 * (`GET /api/git-overview`): the branch, the number of changed files, the
 * commits ahead and behind, and the last commit.
 *
 * It must be cheap and one slow repository must not hold the others: two git
 * commands for each folder, some folders at the same time, each with a
 * timeout, and one answer for all clients for some seconds. A request does
 * not wait for a slow folder: the answer says that it is `pending`, and the
 * client asks again. The commands take no optional locks, so they never
 * stop a git command of the user or of an agent.
 */
import { setTimeout as delay } from "node:timers/promises"

import { git, gitAllowFailure, insideWorkTree } from "../../toolkit.ts"

export type GitOverview = {
  /** Absent on a detached HEAD. */
  branch?: string
  /** The short hash of HEAD. Absent in a repository without commits. */
  revision?: string
  /** Changed and untracked files, as `git status` lists them. */
  changedFiles: number
  /** Absent for a branch without an upstream. */
  upstream?: { name: string; ahead: number; behind: number }
  lastCommit?: { subject: string; time: string }
}

export type GitOverviewAnswer =
  | { state: "repository"; repository: GitOverview }
  | { state: "none" }
  | { state: "failed"; message: string }
  | { state: "pending" }

type Settled = Exclude<GitOverviewAnswer, { state: "pending" }>

type Options = {
  /** How many folders run git at the same time. */
  concurrency?: number
  /** The most time for one git command. */
  timeoutMs?: number
  /** How long a request waits before it leaves out the slow folders. */
  waitMs?: number
  /** How old an answer can be. */
  maxAgeMs?: number
  now?: () => number
}

/** After a git event: only the other clients of the same moment share. */
export const FRESH_MAX_AGE_MS = 750
/** A folder that fails or hangs is not tried again on each request. */
const FAILED_MAX_AGE_MS = 60_000
/** The error of `git` in `services/git.ts` after its timeout. */
const TIMED_OUT = "git command timed out"
/** The most folders that keep an answer. */
const MAX_CACHED = 500

/**
 * The end of `work`, or an error after the time. A git command that is
 * killed can leave a child that keeps its output open, so its own timeout is
 * not enough to free the place of the folder.
 */
async function within<T>(work: Promise<T>, timeoutMs: number): Promise<T> {
  const timeout = new AbortController()
  try {
    return await Promise.race([
      work,
      delay(timeoutMs, undefined, { signal: timeout.signal }).then(() => {
        throw new Error(TIMED_OUT)
      }),
    ])
  } finally {
    timeout.abort()
    work.catch(() => undefined)
  }
}

/** The state from `git status --porcelain=v2 --branch`. */
export function parseStatus(text: string) {
  const head: Record<string, string> = {}
  let changedFiles = 0
  for (const line of text.split("\n")) {
    if (!line) continue
    const header = line.match(/^# (branch\.\w+) (.*)$/)
    if (header) head[header[1]!] = header[2]!
    else if (!line.startsWith("#")) changedFiles += 1
  }
  const branch = head["branch.head"]
  const oid = head["branch.oid"]
  const counts = head["branch.ab"]?.match(/^\+(\d+) -(\d+)$/)
  const upstream = head["branch.upstream"]
  return {
    ...(branch && branch !== "(detached)" ? { branch } : {}),
    ...(oid && oid !== "(initial)" ? { revision: oid.slice(0, 7) } : {}),
    changedFiles,
    // Without the counts, the upstream is gone (its branch was deleted).
    ...(upstream && counts
      ? {
          upstream: {
            name: upstream,
            ahead: Number(counts[1]),
            behind: Number(counts[2]),
          },
        }
      : {}),
  }
}

async function readFolder(cwd: string, timeoutMs: number): Promise<Settled> {
  const run = (command: typeof git, args: string[]) =>
    within(
      command(cwd, ["--no-optional-locks", ...args], timeoutMs),
      timeoutMs + 500
    )
  try {
    const { stdout } = await run(git, [
      "status",
      "--porcelain=v2",
      "--branch",
      "-unormal",
    ])
    const status = parseStatus(stdout)
    if (!status.revision) return { state: "repository", repository: status }
    const log = await run(gitAllowFailure, [
      "log",
      "-1",
      "--no-show-signature",
      "--format=%cI%x1f%s",
    ])
    const [time, subject] = log.stdout.trimEnd().split("\u001f")
    return {
      state: "repository",
      repository: {
        ...status,
        ...(time && subject !== undefined
          ? { lastCommit: { time, subject } }
          : {}),
      },
    }
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error)
    // Without a work tree (also a bare repository, or no folder) there is
    // nothing to show.
    if (message !== TIMED_OUT) {
      const inside = await within(insideWorkTree(cwd), timeoutMs).catch(
        () => true
      )
      if (!inside) return { state: "none" }
    }
    return { state: "failed", message: message.split("\n")[0]!.slice(0, 200) }
  }
}

type Entry = {
  /** When the reading of `answer` started. */
  startedAt: number
  answer?: Settled
  reading?: Promise<Settled>
}

/** The shared answers of the folders. */
export class GitOverviews {
  readonly #entries = new Map<string, Entry>()
  readonly #waiting: Array<() => void> = []
  readonly #options: Required<Options>
  #active = 0

  constructor(options: Options = {}) {
    this.#options = {
      concurrency: 4,
      timeoutMs: 10_000,
      waitMs: 800,
      maxAgeMs: 10_000,
      now: Date.now,
      ...options,
    }
  }

  /** The answers for the folders, after at most `waitMs`. */
  async read(
    folders: readonly string[],
    maxAgeMs = this.#options.maxAgeMs
  ): Promise<Record<string, GitOverviewAnswer>> {
    const answers: Record<string, GitOverviewAnswer> = {}
    const timeout = new AbortController()
    const late = delay(this.#options.waitMs, undefined, {
      signal: timeout.signal,
    }).catch(() => undefined)
    await Promise.all(
      [...new Set(folders)].map(async (folder) => {
        answers[folder] = (await Promise.race([
          this.#folder(folder, maxAgeMs),
          late,
        ])) ?? { state: "pending" }
      })
    )
    timeout.abort()
    return answers
  }

  #folder(folder: string, maxAgeMs: number): Promise<Settled> {
    const now = this.#options.now()
    const known = this.#entries.get(folder)
    if (known?.reading) return known.reading
    if (known?.answer) {
      const age = now - known.startedAt
      const max = known.answer.state === "failed" ? FAILED_MAX_AGE_MS : maxAgeMs
      if (age < max) return Promise.resolve(known.answer)
    }
    const entry: Entry = { startedAt: now }
    entry.reading = this.#withPlace(() => {
      entry.startedAt = this.#options.now()
      return readFolder(folder, this.#options.timeoutMs)
    }).then((answer) => {
      entry.answer = answer
      entry.reading = undefined
      return answer
    })
    // The newest at the end, so the oldest leave first.
    this.#entries.delete(folder)
    this.#entries.set(folder, entry)
    for (const [key, { reading }] of this.#entries) {
      if (this.#entries.size <= MAX_CACHED) break
      if (!reading) this.#entries.delete(key)
    }
    return entry.reading
  }

  async #withPlace<T>(run: () => Promise<T>): Promise<T> {
    if (this.#active >= this.#options.concurrency)
      await new Promise<void>((resolve) => this.#waiting.push(resolve))
    else this.#active += 1
    try {
      return await run()
    } finally {
      // The place goes to the next one, or it is free.
      const next = this.#waiting.shift()
      if (next) next()
      else this.#active -= 1
    }
  }
}
