/**
 * Linear data for the web and the agent session bridge: the workspace, its
 * teams, projects and users, issues, and the agent activities of Smith.
 * The requests go through `LinearClient` (`linear-api.ts`) as the app user.
 *
 * Small answers that many views ask for (the workspace, the issue cards of
 * hover cards) stay in a short cache.
 */
import { badRequest } from "../http.ts"
import type { LinearClient } from "./linear-api.ts"

export type LinearState = {
  id: string
  name: string
  /** triage, backlog, unstarted, started, completed, canceled. */
  type: string
  color: string
}

export type LinearPerson = { id: string; name: string }

export type LinearIssueSummary = {
  id: string
  identifier: string
  title: string
  url: string
  branchName: string
  priority: number
  priorityLabel: string
  updatedAt: string
  state: LinearState | null
  team: { id: string; key: string; name: string } | null
  project: { id: string; name: string } | null
  assignee: LinearPerson | null
  delegate: LinearPerson | null
  labels: Array<{ name: string; color: string }>
}

export type LinearComment = {
  id: string
  body: string
  author: string
  createdAt: string
  url: string
}

export type LinearIssue = LinearIssueSummary & {
  description: string
  comments: LinearComment[]
}

export type LinearWorkspace = {
  viewer: { id: string; name: string }
  organization: { id: string; name: string; urlKey: string }
}

export type LinearTeam = { id: string; key: string; name: string }

const SUMMARY_FIELDS = `
  id identifier title url branchName priority priorityLabel updatedAt
  state { id name type color }
  team { id key name }
  project { id name }
  assignee { id name displayName }
  delegate { id name displayName }
  labels(first: 10) { nodes { name color } }
`

type RawPerson = { id: string; name?: string; displayName?: string } | null
type RawIssue = {
  id: string
  identifier?: string
  title?: string
  url?: string
  branchName?: string
  priority?: number
  priorityLabel?: string
  updatedAt?: string
  state?: LinearState | null
  team?: { id: string; key: string; name: string } | null
  project?: { id: string; name: string } | null
  assignee?: RawPerson
  delegate?: RawPerson
  labels?: { nodes?: Array<{ name: string; color: string }> }
  description?: string | null
  comments?: {
    nodes?: Array<{
      id: string
      body?: string
      createdAt?: string
      url?: string
      user?: RawPerson
      botActor?: { name?: string | null } | null
      externalUser?: { name?: string | null } | null
    }>
  }
}

function person(raw: RawPerson | undefined): LinearPerson | null {
  if (!raw) return null
  return { id: raw.id, name: raw.displayName || raw.name || "" }
}

function summary(raw: RawIssue): LinearIssueSummary {
  return {
    id: raw.id,
    identifier: raw.identifier ?? "",
    title: raw.title ?? "",
    url: raw.url ?? "",
    branchName: raw.branchName ?? "",
    priority: raw.priority ?? 0,
    priorityLabel: raw.priorityLabel ?? "",
    updatedAt: raw.updatedAt ?? "",
    state: raw.state ?? null,
    team: raw.team ?? null,
    project: raw.project ?? null,
    assignee: person(raw.assignee),
    delegate: person(raw.delegate),
    labels: raw.labels?.nodes ?? [],
  }
}

function issueOf(raw: RawIssue): LinearIssue {
  return {
    ...summary(raw),
    description: raw.description ?? "",
    comments: (raw.comments?.nodes ?? [])
      .map((comment) => ({
        id: comment.id,
        body: comment.body ?? "",
        author:
          comment.user?.displayName ||
          comment.user?.name ||
          comment.botActor?.name ||
          comment.externalUser?.name ||
          "",
        createdAt: comment.createdAt ?? "",
        url: comment.url ?? "",
      }))
      .sort((left, right) => left.createdAt.localeCompare(right.createdAt)),
  }
}

/** An issue identifier such as ABC-123, or a Linear issue URL. */
export function issueRef(value: unknown) {
  const text = typeof value === "string" ? value.trim() : ""
  const fromUrl = /\/issue\/([A-Za-z][A-Za-z0-9_]*-\d+)/.exec(text)?.[1]
  const ref = fromUrl ?? text
  if (!/^[A-Za-z][A-Za-z0-9_]*-\d+$/.test(ref) && !/^[0-9a-f-]{36}$/i.test(ref))
    throw badRequest("A Linear issue ID such as ABC-123 is required")
  return /^[0-9a-f-]{36}$/i.test(ref) ? ref : ref.toUpperCase()
}

export const STATE_TYPES = [
  "triage",
  "backlog",
  "unstarted",
  "started",
  "completed",
  "canceled",
]

type Cached<T> = { at: number; value: Promise<T> }

/** The Linear operations of the hub, with a short cache. */
export class LinearService {
  readonly client: LinearClient
  readonly #cache = new Map<string, Cached<unknown>>()

  constructor(client: LinearClient) {
    this.client = client
  }

  /** Forget cached answers, for example after a new connection. */
  clear() {
    this.#cache.clear()
  }

  #cached<T>(key: string, ttlMs: number, load: () => Promise<T>) {
    const hit = this.#cache.get(key) as Cached<T> | undefined
    if (hit && Date.now() - hit.at < ttlMs) return hit.value
    const value = load()
    this.#cache.set(key, { at: Date.now(), value })
    value.catch(() => {
      if (this.#cache.get(key)?.value === value) this.#cache.delete(key)
    })
    if (this.#cache.size > 500) {
      const oldest = this.#cache.keys().next().value
      if (oldest !== undefined) this.#cache.delete(oldest)
    }
    return value
  }

  /** The app user and its workspace. */
  async workspace(): Promise<LinearWorkspace> {
    const data = await this.client.graphql<{
      viewer: { id: string; name?: string; displayName?: string }
      organization: { id: string; name: string; urlKey: string }
    }>(`query SmithWorkspace {
      viewer { id name displayName }
      organization { id name urlKey }
    }`)
    return {
      viewer: {
        id: data.viewer.id,
        name: data.viewer.displayName || data.viewer.name || "Smith",
      },
      organization: data.organization,
    }
  }

  /** Teams, projects and people, for the settings and the filters. */
  directory() {
    return this.#cached("directory", 60_000, async () => {
      const data = await this.client.graphql<{
        teams: { nodes: LinearTeam[] }
        projects: {
          nodes: Array<{
            id: string
            name: string
            teams?: { nodes: Array<{ id: string }> }
          }>
        }
        users: {
          nodes: Array<{
            id: string
            name?: string
            displayName?: string
            active?: boolean
            app?: boolean
          }>
        }
      }>(`query SmithDirectory {
        teams(first: 100) { nodes { id key name } }
        projects(first: 200) { nodes { id name teams(first: 10) { nodes { id } } } }
        users(first: 250) { nodes { id name displayName active app } }
      }`)
      return {
        teams: [...data.teams.nodes].sort((a, b) => a.key.localeCompare(b.key)),
        projects: data.projects.nodes
          .map((project) => ({
            id: project.id,
            name: project.name,
            teamIds: project.teams?.nodes.map((team) => team.id) ?? [],
          }))
          .sort((a, b) => a.name.localeCompare(b.name)),
        users: data.users.nodes
          .filter((user) => user.active !== false && !user.app)
          .map((user) => ({
            id: user.id,
            name: user.displayName || user.name || "",
          }))
          .sort((a, b) => a.name.localeCompare(b.name)),
      }
    })
  }

  /** The team keys of the workspace, for links in messages. */
  async teamKeys() {
    return (await this.directory()).teams.map((team) => team.key)
  }

  /**
   * Issues: `mine` (assigned to `meId`, or delegated to Smith) or `all`,
   * with filters by team, state type, and text.
   */
  async listIssues(options: {
    scope?: string
    meId?: string
    appUserId?: string
    teamId?: string
    stateType?: string
    search?: string
    limit?: number
  }) {
    const filters: Array<Record<string, unknown>> = []
    if (options.scope !== "all") {
      const who: Array<Record<string, unknown>> = []
      if (options.meId) who.push({ assignee: { id: { eq: options.meId } } })
      if (options.appUserId)
        who.push({ delegate: { id: { eq: options.appUserId } } })
      if (options.scope === "assigned" && options.meId)
        filters.push({ assignee: { id: { eq: options.meId } } })
      else if (options.scope === "delegated" && options.appUserId)
        filters.push({ delegate: { id: { eq: options.appUserId } } })
      else if (who.length > 0) filters.push({ or: who })
    }
    if (options.teamId) filters.push({ team: { id: { eq: options.teamId } } })
    if (options.stateType && STATE_TYPES.includes(options.stateType))
      filters.push({ state: { type: { eq: options.stateType } } })
    else if (options.stateType === "open")
      filters.push({
        state: { type: { nin: ["completed", "canceled"] } },
      })
    const search = options.search?.trim()
    if (search) {
      const number = /^(?:[A-Za-z][A-Za-z0-9_]*-)?(\d+)$/.exec(search)?.[1]
      filters.push({
        or: [
          { title: { containsIgnoreCase: search } },
          ...(number ? [{ number: { eq: Number(number) } }] : []),
        ],
      })
    }
    const limit = Math.min(100, Math.max(1, Math.floor(options.limit ?? 50)))
    const data = await this.client.graphql<{
      issues: { nodes: RawIssue[] }
    }>(
      `query SmithIssues($filter: IssueFilter, $first: Int) {
        issues(filter: $filter, first: $first, orderBy: updatedAt) {
          nodes { ${SUMMARY_FIELDS} }
        }
      }`,
      { filter: filters.length > 0 ? { and: filters } : null, first: limit }
    )
    return data.issues.nodes.map(summary)
  }

  /** An issue with its description and comments. */
  async issue(id: string): Promise<LinearIssue> {
    const data = await this.client.graphql<{ issue: RawIssue }>(
      `query SmithIssue($id: String!) {
        issue(id: $id) {
          ${SUMMARY_FIELDS}
          description
          comments(first: 100) {
            nodes {
              id body createdAt url
              user { id name displayName }
              botActor { name }
              externalUser { name }
            }
          }
        }
      }`,
      { id }
    )
    return issueOf(data.issue)
  }

  /** The short card of an issue for a hover card, cached for a minute. */
  card(id: string) {
    return this.#cached(`card:${id}`, 60_000, async () => {
      const data = await this.client.graphql<{ issue: RawIssue }>(
        `query SmithIssueCard($id: String!) {
          issue(id: $id) { ${SUMMARY_FIELDS} }
        }`,
        { id }
      )
      return summary(data.issue)
    })
  }

  /** Post an agent activity to a session. */
  async activity(
    sessionId: string,
    content: Record<string, unknown>,
    options: { ephemeral?: boolean } = {}
  ) {
    await this.client.graphql(
      `mutation SmithActivity($input: AgentActivityCreateInput!) {
        agentActivityCreate(input: $input) { success }
      }`,
      {
        input: {
          agentSessionId: sessionId,
          content,
          ...(options.ephemeral ? { ephemeral: true } : {}),
        },
      }
    )
  }

  /** Add links to the session (the Smith agent, a pull request). */
  async addSessionUrls(
    sessionId: string,
    urls: Array<{ label: string; url: string }>
  ) {
    if (urls.length === 0) return
    await this.client.graphql(
      `mutation SmithSessionUrls($id: String!, $input: AgentSessionUpdateInput!) {
        agentSessionUpdate(id: $id, input: $input) { success }
      }`,
      { id: sessionId, input: { addedExternalUrls: urls } }
    )
  }
}

/** The first prompt of an agent for an issue. */
export function issuePrompt(issue: LinearIssue, extra?: string) {
  const lines = [
    `Work on the Linear issue ${issue.identifier}: ${issue.title}`,
    issue.url,
  ]
  const meta = [
    issue.state ? `Status: ${issue.state.name}` : "",
    issue.team ? `Team: ${issue.team.name}` : "",
    issue.project ? `Project: ${issue.project.name}` : "",
    issue.labels.length > 0
      ? `Labels: ${issue.labels.map((label) => label.name).join(", ")}`
      : "",
  ].filter(Boolean)
  if (meta.length > 0) lines.push("", ...meta)
  lines.push("", "## Description", "", issue.description.trim() || "(none)")
  if (issue.comments.length > 0) {
    lines.push("", "## Comments")
    for (const comment of issue.comments)
      lines.push(
        "",
        `**${comment.author || "Someone"}** (${comment.createdAt.slice(0, 10)}):`,
        "",
        comment.body.trim()
      )
  }
  if (extra?.trim()) lines.push("", extra.trim())
  return lines.join("\n")
}
