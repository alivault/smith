import { homedir } from "node:os"
import { join, resolve } from "node:path"

declare const SMITH_VERSION: string

export const VERSION: string =
  typeof SMITH_VERSION === "string" ? SMITH_VERSION : "0.0.0-dev"

export const API_CONTRACT_VERSION = 2

export const SERVER_PROTOCOL_VERSION = 3

export const DEFAULT_PORT = 3141

export type ServerPaths = {
  dataDir: string
  database: string
  searchIndex: string
  settingsFile: string
  sidebarFile: string
  viewersFile: string
  stateFile: string
  lockFile: string
  logFile: string
  machinesFile: string
  machinesDir: string
  webDir: string | undefined
}

export function defaultDataDir() {
  const fromEnv = process.env.SMITH_HOME?.trim()
  return fromEnv ? resolve(fromEnv) : join(homedir(), ".smith")
}

export function serverPaths(dataDir: string, webDir?: string): ServerPaths {
  return {
    dataDir,
    database: join(dataDir, "smith.sqlite"),
    searchIndex: join(dataDir, "search.sqlite"),
    settingsFile: join(dataDir, "settings.json"),
    sidebarFile: join(dataDir, "sidebar.json"),
    viewersFile: join(dataDir, "viewers.json"),
    stateFile: join(dataDir, "server.json"),
    lockFile: join(dataDir, "server.lock"),
    logFile: join(dataDir, "server.log"),
    machinesFile: join(dataDir, "machines.json"),
    machinesDir: join(dataDir, "machines"),
    webDir,
  }
}
