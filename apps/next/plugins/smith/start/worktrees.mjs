import { execFile } from "node:child_process"
import { randomBytes } from "node:crypto"
import {
  constants,
  copyFileSync,
  lstatSync,
  mkdirSync,
  readdirSync,
  realpathSync,
} from "node:fs"
import { homedir } from "node:os"
import { basename, dirname, join, relative, sep } from "node:path"

import { promisify } from "node:util"
const run = promisify(execFile)

// Local owner only. Don't inherit a different repository/index, configured
// hooks, credential helpers or user checkout filters (including Git LFS).
async function git(cwd, ...args) {
  const { stdout } = await run(
    "git",
    [
      "-c",
      "core.hooksPath=/dev/null",
      "-c",
      "core.fsmonitor=false",
      "-c",
      "submodule.recurse=false",
      ...args,
    ],
    {
      cwd,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "pipe"],
      timeout: 120_000,
      env: {
        PATH: process.env.PATH,
        HOME: homedir(),
        GIT_CONFIG_NOSYSTEM: "1",
        GIT_CONFIG_GLOBAL: "/dev/null",
        GIT_ALLOW_PROTOCOL: "",
        GIT_NO_LAZY_FETCH: "1",
        GIT_TERMINAL_PROMPT: "0",
      },
    }
  )
  return stdout.replace(/\n$/, "")
}

function slug(text) {
  return (
    text
      .toLowerCase()
      .replace(/[^a-z0-9._-]+/g, "-")
      .replace(/\.{2,}/g, "-")
      .slice(0, 48)
      .replace(/^[-.]+|[-.]+$/g, "") || "work"
  )
}

// A tracked symlink in HEAD can differ from a real directory in the dirty
// checkout. Never follow it when recreating the agent's starting directory.
function directory(parent, part) {
  const path = join(parent, part)
  const info = lstatSync(path, { throwIfNoEntry: false })
  if (!info) mkdirSync(path, { mode: 0o700 })
  else if (!info.isDirectory()) throw new Error(`Expected a directory: ${path}`)
  return path
}

// Git leaves these out, and a project often doesn't start without them. Only
// plain files right in the top folder, never through a link, and never over a
// file that the checkout already has.
const largest = 1024 * 1024
export function copyFiles(from, to, patterns) {
  const matchers = patterns.map(
    (pattern) =>
      new RegExp(
        `^${pattern
          .replace(/[.+^${}()|[\]\\]/g, "\\$&")
          .replaceAll("*", ".*")
          .replaceAll("?", ".")}$`,
        "su"
      )
  )
  const copied = []
  for (const name of matchers.length ? readdirSync(from) : []) {
    if (name === ".git" || !matchers.some((matcher) => matcher.test(name)))
      continue
    const info = lstatSync(join(from, name), { throwIfNoEntry: false })
    if (!info?.isFile() || info.size > largest) continue
    try {
      copyFileSync(join(from, name), join(to, name), constants.COPYFILE_EXCL)
      copied.push(name)
    } catch (error) {
      if (error.code !== "EEXIST") throw error
    }
  }
  return copied
}

export async function createWorktree(
  folder,
  name = "agent",
  dataDir = join(homedir(), ".smith-next"),
  check = () => {},
  copy = []
) {
  const cwd = realpathSync(folder)
  const root = realpathSync(await git(cwd, "rev-parse", "--show-toplevel"))
  const inside = relative(root, cwd)
  if (inside === ".." || inside.startsWith(`..${sep}`))
    throw new Error("Folder is outside the Git worktree")
  const common = realpathSync(
    await git(root, "rev-parse", "--path-format=absolute", "--git-common-dir")
  )
  const main = basename(common) === ".git" ? dirname(common) : root
  const base = await git(root, "rev-parse", "--verify", "HEAD^{commit}")
  if (!/^(?:[a-f0-9]{40}|[a-f0-9]{64})$/.test(base))
    throw new Error("Invalid HEAD")
  const keys = (
    await git(root, "config", "--null", "--name-only", "--list")
  ).split("\0")
  if (keys.some((key) => /^filter\..+\.(smudge|clean|process)$/i.test(key)))
    throw new Error("Cannot run repository checkout filters")

  const data = realpathSync(dataDir)
  for (const source of [root, main]) {
    if (data === source || data.startsWith(source + sep))
      throw new Error("Worktrees must be outside the repository")
  }
  await check()
  const id = `${slug(name)}-${randomBytes(3).toString("hex")}`
  const branch = `smith/${id}`
  const parent = directory(directory(data, "worktrees"), slug(basename(main)))
  const path = join(parent, id)
  // Reserve an unused path and let -b reject existing branches. Never reset,
  // prune or remove anything, even when checkout or agent startup fails.
  mkdirSync(path, { mode: 0o700 })
  await git(
    root,
    "worktree",
    "add",
    "--no-track",
    "-b",
    branch,
    "--",
    path,
    base
  )
  return {
    folder: inside ? inside.split(sep).reduce(directory, path) : path,
    branch,
    copied: copyFiles(root, path, copy),
  }
}
