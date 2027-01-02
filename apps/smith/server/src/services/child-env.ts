import { spawn } from "node:child_process"
import { existsSync } from "node:fs"
import { userInfo } from "node:os"
import { delimiter, dirname, join } from "node:path"

const LAUNCHER_VARIABLES = new Set([
  "NODE",
  "INIT_CWD",
  "PNPM_SCRIPT_SRC_DIR",
  "VP_PATH_INJECTED_TOOLS",
  "SMITH_JOB",
  "SMITH_AGENT_ID",
  "SMITH_TOOL_CALL",
])

const LAUNCHER_PREFIXES = ["npm_", "pnpm_config_"]

const BASE_PATH = "/usr/local/bin:/usr/bin:/bin:/usr/sbin:/sbin"

const LOGIN_PATH_TIMEOUT_MS = 5000

const MARKER = "__SMITH_LOGIN_PATH__="

export function isLauncherVariable(key: string) {
  return (
    LAUNCHER_VARIABLES.has(key) ||
    LAUNCHER_PREFIXES.some((prefix) => key.startsWith(prefix))
  )
}

function isLauncherDir(dir: string) {
  return (
    /[/\\]node_modules[/\\]\.bin$/.test(dir) || dir.endsWith("node-gyp-bin")
  )
}

export function withoutLauncherDirs(path: string) {
  return path
    .split(delimiter)
    .filter((dir) => dir && !isLauncherDir(dir))
    .join(delimiter)
}

export function withoutLauncherVariables(source: NodeJS.ProcessEnv) {
  const env: Record<string, string> = {}
  for (const [key, value] of Object.entries(source)) {
    if (value !== undefined && !isLauncherVariable(key)) env[key] = value
  }
  return env
}

function pathShell() {
  const fromEnv = process.env.SHELL?.trim()
  if (fromEnv) return fromEnv
  try {
    const shell = userInfo().shell
    if (shell) return shell
  } catch {}
  return "/bin/sh"
}

export function resolveLoginPath(
  options: {
    shell?: string
    timeoutMs?: number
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

export function loginPath() {
  loginPathPromise ??= resolveLoginPath()
  return loginPathPromise
}

export function resetLoginPath() {
  loginPathPromise = undefined
}

function withNodeFallback(path: string) {
  const dirs = path.split(delimiter).filter(Boolean)
  if (dirs.some((dir) => existsSync(join(dir, "node")))) return path
  const own = dirname(process.execPath)
  return dirs.includes(own) ? path : [...dirs, own].join(delimiter)
}

export async function childEnvironment(
  source: NodeJS.ProcessEnv = process.env
) {
  const env = withoutLauncherVariables(source)
  env.PATH = withNodeFallback(await loginPath())
  return env
}
