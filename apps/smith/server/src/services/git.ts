/**
 * The git that Smith needs also without the Git plugin, through the `git`
 * command: the status of a folder (the branch in the header), its branches,
 * and the switch to another branch (a new agent). The diffs, the history and
 * the other changes are in the plugin (`plugins/builtin/git`), which uses the
 * helpers of this file. Watched repositories are polled each second and
 * report `git_changed` events when HEAD or the work tree changes.
 */
import { execFile } from "node:child_process"
import { isAbsolute } from "node:path"

import type { EventHub } from "../events.ts"
import { badRequest } from "../http.ts"

const OUTPUT_LIMIT = 16 * 1024 * 1024
const CACHE_TTL_MS = 750

export type GitOutput = { stdout: string; stderr: string }

const cache = new Map<string, { expiresAt: number; value: unknown }>()

/** The next reads run git again: Smith or somebody else changed a repository. */
export function clearGitCache() {
  cache.clear()
}

/** One answer for the requests of a moment, by key. */
export async function cachedGit<T>(
  key: string,
  load: () => Promise<T | undefined>
): Promise<T | undefined> {
  const hit = cache.get(key)
  if (hit && hit.expiresAt > Date.now()) return hit.value as T
  const value = await load()
  if (value !== undefined)
    cache.set(key, { expiresAt: Date.now() + CACHE_TTL_MS, value })
  return value
}

function run(
  cwd: string,
  args: string[],
  timeoutMs: number,
  allowFailure: boolean
): Promise<GitOutput> {
  return new Promise((resolve, reject) => {
    execFile(
      "git",
      ["-C", cwd, ...args],
      {
        timeout: timeoutMs,
        maxBuffer: OUTPUT_LIMIT,
        encoding: "utf8",
        env: { ...process.env, GIT_TERMINAL_PROMPT: "0" },
      },
      (error, stdout, stderr) => {
        const output = {
          stdout: String(stdout ?? ""),
          stderr: String(stderr ?? ""),
        }
        if (error && !allowFailure) {
          const timedOut = (error as { killed?: boolean }).killed
          reject(
            badRequest(
              timedOut
                ? "git command timed out"
                : output.stderr.trim() || error.message || "git command failed"
            )
          )
          return
        }
        if (error && (error as { code?: unknown }).code === "ENOENT") {
          reject(badRequest("git is not installed"))
          return
        }
        resolve(output)
      }
    )
  })
}

export const git = (cwd: string, args: string[], timeoutMs = 10_000) =>
  run(cwd, args, timeoutMs, false)
export const gitAllowFailure = (
  cwd: string,
  args: string[],
  timeoutMs = 10_000
) => run(cwd, args, timeoutMs, true)

export function validateRelative(path: string) {
  const normalized = path.trim().replace(/\\/g, "/")
  if (
    !normalized ||
    isAbsolute(normalized) ||
    normalized.split("/").some((part) => part === "..")
  ) {
    throw badRequest("git path must stay inside the repository")
  }
  return normalized
}

export function validateRevision(revision: string) {
  if (
    !revision.trim() ||
    revision.startsWith("-") ||
    ["\0", "\n", "\r"].some((character) => revision.includes(character))
  ) {
    throw badRequest("invalid git revision")
  }
}

export function validateRefName(reference: string) {
  validateRevision(reference)
  if (
    /[ ~^:?*[\\]/.test(reference) ||
    reference.includes("..") ||
    reference.endsWith(".")
  ) {
    throw badRequest("invalid git ref name")
  }
}

export async function insideWorkTree(cwd: string) {
  const output = await gitAllowFailure(
    cwd,
    ["rev-parse", "--is-inside-work-tree"],
    5000
  )
  return output.stdout.trim() === "true"
}

export async function status(cwd: string) {
  return (
    (await cachedGit(`status:${cwd}`, async () => {
      if (!(await insideWorkTree(cwd))) return undefined
      const porcelain = await git(cwd, ["status", "--porcelain=v1"])
      const changed = porcelain.stdout.split("\n").filter(Boolean).length
      const branch = (
        await gitAllowFailure(
          cwd,
          ["symbolic-ref", "--short", "-q", "HEAD"],
          5000
        )
      ).stdout.trim()
      const revision = (
        await gitAllowFailure(cwd, ["rev-parse", "--short", "HEAD"], 5000)
      ).stdout.trim()
      const detached = !branch
      const label = detached ? revision : branch
      const counts = (
        await gitAllowFailure(
          cwd,
          ["rev-list", "--left-right", "--count", "@{upstream}...HEAD"],
          5000
        )
      ).stdout
        .split(/\s+/)
        .map((value) => Number.parseInt(value, 10))
        .filter((value) => Number.isFinite(value))
      const behind = counts[0] ?? 0
      const ahead = counts[1] ?? 0
      const inline = [label]
      if (changed > 0)
        inline.push(`${changed} ${changed === 1 ? "change" : "changes"}`)
      if (ahead > 0) inline.push(`↑${ahead}`)
      if (behind > 0) inline.push(`↓${behind}`)
      const title = [label]
      if (changed > 0)
        title.push(`${changed} changed ${changed === 1 ? "file" : "files"}`)
      if (ahead > 0)
        title.push(`${ahead} ${ahead === 1 ? "commit" : "commits"} ahead`)
      if (behind > 0)
        title.push(`${behind} ${behind === 1 ? "commit" : "commits"} behind`)
      return {
        ...(branch ? { branch } : {}),
        detached,
        ...(revision ? { revision } : {}),
        dirty: changed > 0,
        changedFileCount: changed,
        ahead,
        behind,
        inline: inline.join(" · "),
        label,
        title: title.join(", "),
      }
    })) ?? null
  )
}

function parseTrack(value: string, name: string) {
  const match = value.match(new RegExp(`${name} (\\d+)`))
  return match ? Number.parseInt(match[1]!, 10) : 0
}

const nonEmpty = (value: string | undefined) => (value ? value : undefined)

export async function branches(cwd: string) {
  const local = await git(cwd, [
    "for-each-ref",
    "--sort=-committerdate",
    "--format=%(refname:short)%1f%(HEAD)%1f%(upstream:short)%1f%(upstream:track)%1f%(objectname:short)%1f%(subject)%1f%(committerdate:relative)%1f%(committerdate:iso-strict)",
    "refs/heads",
  ])
  const remote = await git(cwd, [
    "for-each-ref",
    "--sort=-committerdate",
    "--format=%(refname:short)%1f%(objectname:short)%1f%(subject)%1f%(committerdate:relative)%1f%(committerdate:iso-strict)",
    "refs/remotes",
  ])
  const localBranches = local.stdout
    .split("\n")
    .map((line) => line.split("\u001f"))
    .filter((fields) => fields.length >= 8)
    .map((fields) => ({
      name: fields[0]!,
      current: fields[1] === "*",
      upstream: nonEmpty(fields[2]),
      ahead: parseTrack(fields[3]!, "ahead"),
      behind: parseTrack(fields[3]!, "behind"),
      upstreamGone: fields[3]!.includes("gone"),
      hash: nonEmpty(fields[4]),
      subject: nonEmpty(fields[5]),
      relativeDate: nonEmpty(fields[6]),
      committerDate: nonEmpty(fields[7]),
    }))
  const remoteBranches = remote.stdout
    .split("\n")
    .map((line) => line.split("\u001f"))
    .filter((fields) => fields.length >= 5 && !fields[0]!.endsWith("/HEAD"))
    .map((fields) => ({
      name: fields[0]!,
      hash: nonEmpty(fields[1]),
      subject: nonEmpty(fields[2]),
      relativeDate: nonEmpty(fields[3]),
      committerDate: nonEmpty(fields[4]),
    }))
  return { localBranches, remoteBranches }
}

/** The answer of `/api/git-changes` for a folder without a repository. */
export const NO_CHANGES = {
  files: null,
  localBranches: null,
  remoteBranches: null,
  commits: null,
  commitsHasMore: false,
  commitsTotal: null as number | null,
  commitsLimit: 0,
  unpushedCommitHashes: null,
}

/** `/api/git-changes` with `gitScope=branches`: the other lists are empty. */
export async function branchChanges(cwd: string) {
  if (!(await insideWorkTree(cwd))) return NO_CHANGES
  return (
    (await cachedGit(`branches:${cwd}`, async () => ({
      ...NO_CHANGES,
      ...(await branches(cwd)),
      files: [],
      commits: [],
      unpushedCommitHashes: [],
    }))) ?? NO_CHANGES
  )
}

export async function checkout(
  cwd: string,
  branch: string,
  create: boolean,
  startPoint?: string,
  track?: boolean
) {
  validateRefName(branch)
  if (startPoint) validateRevision(startPoint)
  const args = ["switch"]
  if (create) args.push("-c")
  if (track) args.push("--track")
  args.push(branch)
  if (startPoint) args.push(startPoint)
  const output = await git(cwd, args, 20_000)
  clearGitCache()
  return output
}

/** Polls watched repositories and reports changes. */
export class GitWatcher {
  readonly #hub: EventHub
  readonly #watched = new Map<string, { signature: string; lastUsed: number }>()
  readonly #timer: NodeJS.Timeout
  #polling = false

  constructor(hub: EventHub) {
    this.#hub = hub
    this.#timer = setInterval(() => void this.#poll(), 1000)
    this.#timer.unref()
  }

  watch(cwd: string) {
    const watched = this.#watched.get(cwd)
    if (watched) watched.lastUsed = Date.now()
    else this.#watched.set(cwd, { signature: "", lastUsed: Date.now() })
  }

  async #poll() {
    if (this.#polling) return
    this.#polling = true
    try {
      for (const [cwd, watched] of this.#watched) {
        // Stop polling repositories no client asked about for ten minutes.
        if (Date.now() - watched.lastUsed > 10 * 60_000) {
          this.#watched.delete(cwd)
          continue
        }
        const signature = await signatureOf(cwd).catch(() => "")
        const previous = watched.signature
        watched.signature = signature
        if (!previous || previous === signature) continue
        clearGitCache()
        const root = (
          await gitAllowFailure(cwd, ["rev-parse", "--show-toplevel"], 5000)
        ).stdout.trim()
        this.#hub.push({
          type: "git_changed",
          cwd,
          ...(root ? { repositoryRoot: root } : {}),
          changedAt: Date.now(),
          scopes: ["status", "files", "refs"],
        })
      }
    } finally {
      this.#polling = false
    }
  }

  /** Report a change Smith made itself, at once. */
  mutated(cwd: string) {
    clearGitCache()
    this.#hub.push({
      type: "git_changed",
      cwd,
      repositoryRoot: cwd,
      changedAt: Date.now(),
      scopes: ["status", "files", "refs"],
    })
  }

  stop() {
    clearInterval(this.#timer)
  }
}

// One status call gives HEAD (`branch.oid`), the upstream and the ahead and
// behind counts (`branch.ab`, which changes after a push or a fetch), and the
// changed and untracked files.
async function signatureOf(cwd: string) {
  const status = await gitAllowFailure(
    cwd,
    ["status", "--porcelain=v2", "--branch", "-unormal"],
    5000
  )
  return status.stdout
}
