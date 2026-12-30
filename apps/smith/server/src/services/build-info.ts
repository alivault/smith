import { readFileSync, statSync } from "node:fs"
import { dirname, join, resolve } from "node:path"
import { fileURLToPath } from "node:url"

import { VERSION } from "../config.ts"

export type ServerUpdate = {
  available: boolean
  version?: string
}

function mtime(path: string) {
  try {
    return statSync(path).mtimeMs
  } catch {
    return undefined
  }
}

const script = join(dirname(fileURLToPath(import.meta.url)), "smith-server.mjs")
const packageFile = resolve(dirname(script), "..", "..", "package.json")
const startedWith = mtime(script)

function diskVersion() {
  try {
    const { version } = JSON.parse(readFileSync(packageFile, "utf8")) as {
      version?: unknown
    }
    return typeof version === "string" ? version : undefined
  } catch {
    return undefined
  }
}

export function serverUpdate(): ServerUpdate {
  const version = diskVersion()
  const now = mtime(script)
  const rebuilt =
    startedWith !== undefined && now !== undefined && now !== startedWith
  const newVersion = version !== undefined && version !== VERSION
  return {
    available: rebuilt || newVersion,
    ...(newVersion ? { version } : {}),
  }
}

export function webBuildId(webDir: string | undefined) {
  if (!webDir) return undefined
  const time = mtime(join(webDir, "index.html"))
  return time === undefined ? undefined : String(Math.round(time))
}
