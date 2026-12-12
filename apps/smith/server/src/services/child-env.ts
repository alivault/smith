/**
 * The environment of the user's commands: the agents' bash calls, background
 * jobs, and terminal tabs.
 *
 * Smith often starts from a package manager (`pnpm start`, a vite-plus or
 * pnpm bin shim). These put their own variables (`npm_*`, `NODE`,
 * `INIT_CWD`, ...) into the server's environment, and put Smith's own Node,
 * pnpm's `node-gyp-bin`, and `node_modules/.bin` first in `PATH`. A command
 * in another repository must not get them: it must run the Node and pnpm
 * that the repository pins. So the children get the `PATH` of the user's
 * login shell (found one time, as for remote machines in
 * `machines/remote.ts`), and none of the launcher's variables.
 *
 * Smith's own helpers (the pty-host, self-update) do not use this: they
 * start `process.execPath` with the server's environment.
 */
import { spawn } from "node:child_process"
import { existsSync } from "node:fs"
import { userInfo } from "node:os"
import { delimiter, dirname, join } from "node:path"

/** Variables that the launcher sets; the user's commands do not get them. */
const LAUNCHER_VARIABLES = new Set([
  "NODE",
  "INIT_CWD",
  "PNPM_SCRIPT_SRC_DIR",
  "VP_PATH_INJECTED_TOOLS",
  // Smith's own markers, when Smith itself runs in a Smith job or bash call.
  "SMITH_JOB",
  "SMITH_AGENT_ID",
  "SMITH_TOOL_CALL",
])

/** Prefixes of launcher variables (`npm_config_*`, `npm_package_*`, ...). */
const LAUNCHER_PREFIXES = ["npm_", "pnpm_config_"]

/** The PATH that the login shell starts from, so it cannot keep Smith's. */
const BASE_PATH = "/usr/local/bin:/usr/bin:/bin:/usr/sbin:/sbin"

const LOGIN_PATH_TIMEOUT_MS = 5000

const MARKER = "__SMITH_LOGIN_PATH__="

export function isLauncherVariable(key: string) {
  return (
    LAUNCHER_VARIABLES.has(key) ||
    LAUNCHER_PREFIXES.some((prefix) => key.startsWith(prefix))
  )
}

/** The folders that a package manager puts into PATH for its scripts. */
function isLauncherDir(dir: string) {
  return (
    /[/\\]node_modules[/\\]\.bin$/.test(dir) || dir.endsWith("node-gyp-bin")
  )
}

/** `PATH` without the folders of a package manager's script runner. */
export function withoutLauncherDirs(path: string) {
  return path
    .split(delimiter)
    .filter((dir) => dir && !isLauncherDir(dir))
    .join(delimiter)
}

/** A copy of `source` without the launcher's variables and undefined values. */
export function withoutLauncherVariables(source: NodeJS.ProcessEnv) {
  const env: Record<string, string> = {}
  for (const [key, value] of Object.entries(source)) {
    if (value !== undefined && !isLauncherVariable(key)) env[key] = value
  }
  return env
}

/** The shell whose login PATH the children get: `$SHELL`, then the account's. */
function pathShell() {
  const fromEnv = process.env.SHELL?.trim()
  if (fromEnv) return fromEnv
  try {
    const shell = userInfo().shell
    if (shell) return shell
  } catch {
    // Fall through.
  }
  return "/bin/sh"
}

/**
 * The PATH of a login shell: `shell -l -c 'printf ... "$PATH"'`. The shell
 * starts from a basic PATH, so a profile that adds to `$PATH` does not keep
 * Smith's folders. Without an answer within `timeoutMs` (a shell that waits,
 * a broken profile, a shell without `printf`), the fallback is the server's
 * PATH without the package manager's folders.
 */
export function resolveLoginPath(
  options: {
    shell?: string
    timeoutMs?: number
    /** The PATH to fall back to (default: the server's). */
    fallback?: string
  } = {}
): Promise<string> {
  const fallback = withoutLauncherDirs(
    options.fallback ?? process.env.PATH ?? BASE_PATH
  )
  const shell = options.shell ?? pathShell()
  return new Promise((resolve) => {
    let done = false
    let stdout = ""
    const finish = (path: string | undefined) => {
      if (done) return
      done = true
      clearTimeout(timer)
      resolve(path || fallback)
    }
    const timer = setTimeout(() => {
      child.kill("SIGKILL")
      finish(undefined)
    }, options.timeoutMs ?? LOGIN_PATH_TIMEOUT_MS)
    const child = spawn(
      shell,
      ["-l", "-c", `printf '\\n${MARKER}%s\\n' "$PATH"`],
      {
        stdio: ["ignore", "pipe", "ignore"],
        env: { ...withoutLauncherVariables(process.env), PATH: BASE_PATH },
      }
    )
    child.on("error", () => finish(undefined))
    child.stdout.setEncoding("utf8")
    child.stdout.on("data", (chunk: string) => {
      if (stdout.length < 256 * 1024) stdout += chunk
    })
    child.on("close", (code) => {
      if (code !== 0) return finish(undefined)
      const line = stdout
        .split(/\r?\n/)
        .reverse()
        .find((item) => item.startsWith(MARKER))
      const path = line?.slice(MARKER.length).trim()
      finish(path?.includes("/") ? path : undefined)
    })
  })
}

let loginPathPromise: Promise<string> | undefined

/** The login shell's PATH, found at the first call and kept. */
export function loginPath() {
  loginPathPromise ??= resolveLoginPath()
  return loginPathPromise
}

/** Find the login PATH again at the next call (for tests). */
export function resetLoginPath() {
  loginPathPromise = undefined
}

/**
 * `path`, with the folder of Smith's own Node at the end when `path` has no
 * `node` (a remote machine whose Node is only in an interactive shell's
 * PATH): then a command finds some `node`, but never before the user's.
 */
function withNodeFallback(path: string) {
  const dirs = path.split(delimiter).filter(Boolean)
  if (dirs.some((dir) => existsSync(join(dir, "node")))) return path
  const own = dirname(process.execPath)
  return dirs.includes(own) ? path : [...dirs, own].join(delimiter)
}

/**
 * The environment of a command of the user or an agent: the server's,
 * without the launcher's variables, with the login shell's PATH. This is
 * the one place for it: the bash tool, jobs, and terminal tabs use it.
 */
export async function childEnvironment(
  source: NodeJS.ProcessEnv = process.env
) {
  const env = withoutLauncherVariables(source)
  env.PATH = withNodeFallback(await loginPath())
  return env
}
