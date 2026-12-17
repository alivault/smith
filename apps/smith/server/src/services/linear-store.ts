/**
 * The Linear settings of the hub, in `<data>/linear.json` (mode 0600): the
 * OAuth app of the user (client ID and secret), the webhook signing secret,
 * the tokens of the app user, the workspace, and the mappings from Linear
 * teams and projects to Smith projects. The secrets and tokens never go to
 * the web client: `publicStatus` in `linear-routes.ts` leaves them out.
 */
import { mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs"
import { dirname } from "node:path"

/** A Linear team or project, and the Smith project that its issues use. */
export type LinearMapping = {
  kind: "team" | "project"
  /** The ID of the Linear team or project. */
  id: string
  /** Its name, to show. */
  name: string
  machineId: string
  /** The project folder on that machine. */
  cwd: string
}

export type LinearTokens = {
  accessToken: string
  refreshToken?: string
  /** Milliseconds since the epoch. */
  expiresAt: number
  scope?: string
}

export type LinearConfig = {
  clientId?: string
  clientSecret?: string
  /** The signing secret of the app's webhook. */
  webhookSecret?: string
  /** The port of the webhook listener on this machine. */
  webhookPort?: number
  /** The HTTPS port of Tailscale Funnel: 443, 8443, or 10000. */
  funnelPort?: number
  /** The redirect URL of the last install; the code exchange needs it. */
  redirectUrl?: string
  /** The origin of the hub that the user connected from, for links. */
  hubUrl?: string
  tokens?: LinearTokens
  workspace?: { id: string; name: string; urlKey: string }
  /** The app user: Smith in the workspace. */
  appUser?: { id: string; name: string }
  /** The Linear user of the person who uses Smith ("My issues"). */
  me?: { id: string; name: string }
  mappings: LinearMapping[]
}

export const DEFAULT_WEBHOOK_PORT = 3151
export const DEFAULT_FUNNEL_PORT = 8443
export const FUNNEL_PORTS = [443, 8443, 10000]

export class LinearStore {
  readonly #file: string
  #data: LinearConfig

  constructor(file: string) {
    this.#file = file
    this.#data = this.#read()
  }

  #read(): LinearConfig {
    try {
      const raw = JSON.parse(readFileSync(this.#file, "utf8")) as LinearConfig
      return {
        ...raw,
        mappings: Array.isArray(raw.mappings) ? raw.mappings : [],
      }
    } catch {
      return { mappings: [] }
    }
  }

  get data(): Readonly<LinearConfig> {
    return this.#data
  }

  /** Change some fields; `undefined` removes a field. */
  update(patch: Partial<LinearConfig>) {
    const next: Record<string, unknown> = { ...this.#data }
    for (const [key, value] of Object.entries(patch)) {
      if (value === undefined) delete next[key]
      else next[key] = value
    }
    this.#data = next as LinearConfig
    this.#write()
    return this.#data
  }

  #write() {
    mkdirSync(dirname(this.#file), { recursive: true })
    const temporary = `${this.#file}.tmp`
    writeFileSync(temporary, JSON.stringify(this.#data, null, 2), {
      mode: 0o600,
    })
    renameSync(temporary, this.#file)
  }

  get webhookPort() {
    return this.#data.webhookPort ?? DEFAULT_WEBHOOK_PORT
  }

  get funnelPort() {
    return this.#data.funnelPort ?? DEFAULT_FUNNEL_PORT
  }

  get connected() {
    return Boolean(this.#data.tokens?.accessToken)
  }
}

/**
 * The Smith project of an issue: the mapping of its Linear project, else
 * the mapping of its team.
 */
export function mappingFor(
  mappings: readonly LinearMapping[],
  issue: { team?: { id: string } | null; project?: { id: string } | null }
) {
  const projectId = issue.project?.id
  const teamId = issue.team?.id
  return (
    (projectId
      ? mappings.find(
          (mapping) => mapping.kind === "project" && mapping.id === projectId
        )
      : undefined) ??
    (teamId
      ? mappings.find(
          (mapping) => mapping.kind === "team" && mapping.id === teamId
        )
      : undefined)
  )
}

/** Clean mappings from a request; throws on a bad entry. */
export function parseMappings(value: unknown): LinearMapping[] {
  if (!Array.isArray(value)) throw new Error("mappings must be a list")
  const seen = new Set<string>()
  const mappings: LinearMapping[] = []
  for (const item of value as Array<Record<string, unknown>>) {
    const kind = item?.kind
    const id = typeof item?.id === "string" ? item.id.trim() : ""
    const cwd = typeof item?.cwd === "string" ? item.cwd.trim() : ""
    const machineId =
      typeof item?.machineId === "string" && item.machineId.trim()
        ? item.machineId.trim()
        : "local"
    if (kind !== "team" && kind !== "project")
      throw new Error("A mapping's kind must be team or project")
    if (!id) throw new Error("A mapping needs the ID of a team or project")
    if (!cwd.startsWith("/") && !cwd.startsWith("~"))
      throw new Error("A mapping needs the absolute path of a project folder")
    const key = `${kind}:${id}`
    if (seen.has(key)) continue
    seen.add(key)
    mappings.push({
      kind,
      id,
      name: typeof item.name === "string" ? item.name.trim() : "",
      machineId,
      cwd,
    })
  }
  return mappings
}
