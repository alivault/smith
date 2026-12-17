/**
 * A fake Linear for tests and local trials: OAuth (authorize, token,
 * revoke) and the GraphQL operations that Smith sends, with a small
 * workspace. It records the mutations, and it signs webhooks as Linear
 * does.
 *
 * Run it alone: `node test/fixtures/fake-linear.ts <port>`. Then
 * `GET /__mutations` lists the recorded mutations.
 */
import { createHmac } from "node:crypto"
import { createServer, type Server } from "node:http"
import type { AddressInfo } from "node:net"
import { fileURLToPath } from "node:url"

type Person = { id: string; name: string; displayName: string }

export const ORG = { id: "org-1", name: "Acme", urlKey: "acme" }
export const APP_USER: Person = {
  id: "app-smith",
  name: "Smith",
  displayName: "Smith",
}
export const ME: Person = {
  id: "user-ali",
  name: "Ali Abbas",
  displayName: "ali",
}
const SAM: Person = { id: "user-sam", name: "Sam Lee", displayName: "sam" }
export const TEAMS = [
  { id: "team-eng", key: "ENG", name: "Engineering" },
  { id: "team-des", key: "DES", name: "Design" },
]
export const PROJECTS = [
  {
    id: "proj-checkout",
    name: "Checkout",
    teams: { nodes: [{ id: "team-eng" }] },
  },
]
const STATES = {
  todo: { id: "st-todo", name: "Todo", type: "unstarted", color: "#e2e2e2" },
  progress: {
    id: "st-prog",
    name: "In Progress",
    type: "started",
    color: "#f2c94c",
  },
  review: {
    id: "st-review",
    name: "In Review",
    type: "started",
    color: "#0f783c",
  },
  backlog: {
    id: "st-backlog",
    name: "Backlog",
    type: "backlog",
    color: "#bec2c8",
  },
  done: { id: "st-done", name: "Done", type: "completed", color: "#5e6ad2" },
}

export type FakeIssue = {
  id: string
  identifier: string
  number: number
  title: string
  description: string
  branchName: string
  priority: number
  priorityLabel: string
  state: (typeof STATES)[keyof typeof STATES]
  team: (typeof TEAMS)[number]
  project: { id: string; name: string } | null
  assignee: Person | null
  delegate: Person | null
  labels: Array<{ name: string; color: string }>
  comments: Array<{ id: string; body: string; createdAt: string; user: Person }>
  updatedAt: string
}

function makeIssues(): FakeIssue[] {
  const issue = (
    team: (typeof TEAMS)[number],
    number: number,
    rest: Partial<FakeIssue> & { title: string }
  ): FakeIssue => {
    const identifier = `${team.key}-${number}`
    return {
      id: `issue-${identifier.toLowerCase()}`,
      identifier,
      number,
      description: "",
      branchName: `ali/${identifier.toLowerCase()}-${rest.title
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, "-")
        .replace(/^-|-$/g, "")
        .slice(0, 30)}`,
      priority: 3,
      priorityLabel: "Medium",
      state: STATES.todo,
      team,
      project: null,
      assignee: ME,
      delegate: null,
      labels: [],
      comments: [],
      updatedAt: new Date(Date.UTC(2026, 4, 20 - number)).toISOString(),
      ...rest,
    }
  }
  const [eng, des] = TEAMS as [(typeof TEAMS)[0], (typeof TEAMS)[1]]
  return [
    issue(eng, 12, {
      title: "Checkout button does nothing in Safari",
      description:
        "In Safari 18 the **Pay now** button on `/checkout` does not respond.\n\n- Steps: add an item, open checkout, click *Pay now*.\n- Expected: the payment sheet opens.\n\nSee also ENG-15.",
      state: STATES.progress,
      priority: 1,
      priorityLabel: "Urgent",
      project: { id: "proj-checkout", name: "Checkout" },
      labels: [{ name: "Bug", color: "#eb5757" }],
      comments: [
        {
          id: "c-1",
          body: "I can reproduce this on iOS too.",
          createdAt: "2026-05-18T09:30:00.000Z",
          user: SAM,
        },
        {
          id: "c-2",
          body: "Probably the `pointerdown` handler. @Smith can you look?",
          createdAt: "2026-05-18T10:05:00.000Z",
          user: ME,
        },
      ],
    }),
    issue(eng, 15, {
      title: "Add retries to the payment webhook",
      description: "Retry failed webhook deliveries three times with backoff.",
      delegate: APP_USER,
      assignee: ME,
      project: { id: "proj-checkout", name: "Checkout" },
      labels: [{ name: "Feature", color: "#bb87fc" }],
    }),
    issue(eng, 9, {
      title: "Upgrade the build to Vite 7",
      state: STATES.backlog,
      priority: 4,
      priorityLabel: "Low",
    }),
    issue(des, 3, {
      title: "New empty state for the cart",
      state: STATES.review,
      description: "Use the illustration from the design file.",
    }),
    issue(eng, 4, {
      title: "Remove the old feature flags",
      state: STATES.done,
    }),
    issue(eng, 21, {
      title: "Sam's issue",
      assignee: SAM,
    }),
  ]
}

type Filter = Record<string, unknown>

function compare(value: unknown, comparator: Record<string, unknown>): boolean {
  for (const [op, expected] of Object.entries(comparator)) {
    if (op === "eq" && value !== expected) return false
    if (op === "neq" && value === expected) return false
    if (op === "in" && !(expected as unknown[]).includes(value)) return false
    if (op === "nin" && (expected as unknown[]).includes(value)) return false
    if (
      op === "containsIgnoreCase" &&
      !(typeof value === "string" ? value : "")
        .toLowerCase()
        .includes(String(expected).toLowerCase())
    )
      return false
  }
  return true
}

function matches(issue: FakeIssue, filter: Filter | null | undefined): boolean {
  if (!filter) return true
  for (const [key, value] of Object.entries(filter)) {
    const sub = value as Filter
    if (key === "and" && !(value as Filter[]).every((f) => matches(issue, f)))
      return false
    if (key === "or" && !(value as Filter[]).some((f) => matches(issue, f)))
      return false
    if (key === "assignee" && !compare(issue.assignee?.id, sub.id as Filter))
      return false
    if (key === "delegate" && !compare(issue.delegate?.id, sub.id as Filter))
      return false
    if (key === "team" && !compare(issue.team.id, sub.id as Filter))
      return false
    if (key === "state" && !compare(issue.state.type, sub.type as Filter))
      return false
    if (key === "title" && !compare(issue.title, sub)) return false
    if (key === "number" && !compare(issue.number, sub)) return false
  }
  return true
}

function issueJson(issue: FakeIssue, base: string) {
  return {
    id: issue.id,
    identifier: issue.identifier,
    title: issue.title,
    url: `${base}/${ORG.urlKey}/issue/${issue.identifier}/${issue.branchName.split("/")[1]?.replace(/^[a-z]+-\d+-/, "")}`,
    branchName: issue.branchName,
    priority: issue.priority,
    priorityLabel: issue.priorityLabel,
    updatedAt: issue.updatedAt,
    state: issue.state,
    team: issue.team,
    project: issue.project,
    assignee: issue.assignee,
    delegate: issue.delegate,
    labels: { nodes: issue.labels },
    description: issue.description,
    comments: {
      nodes: issue.comments.map((comment) => ({
        id: comment.id,
        body: comment.body,
        createdAt: comment.createdAt,
        url: `${base}/${ORG.urlKey}/issue/${issue.identifier}#comment-${comment.id}`,
        user: comment.user,
        botActor: null,
        externalUser: null,
      })),
    },
  }
}

export type Mutation = { operation: string; variables: Record<string, unknown> }

export type FakeLinear = {
  server: Server
  url: string
  issues: FakeIssue[]
  mutations: Mutation[]
  /** The tokens that it gave; a test can expire them. */
  tokens: Set<string>
  /** Wait until a mutation matches. */
  waitFor(
    test: (mutation: Mutation) => boolean,
    timeoutMs?: number
  ): Promise<Mutation>
  close(): Promise<void>
}

export async function startFakeLinear(
  options: { port?: number; host?: string } = {}
): Promise<FakeLinear> {
  const issues = makeIssues()
  const mutations: Mutation[] = []
  const tokens = new Set<string>()
  const waiters: Array<{
    test: (m: Mutation) => boolean
    done: (m: Mutation) => void
  }> = []
  let counter = 0
  let base = ""

  const record = (mutation: Mutation) => {
    mutations.push(mutation)
    for (const waiter of waiters.slice()) {
      if (waiter.test(mutation)) {
        waiters.splice(waiters.indexOf(waiter), 1)
        waiter.done(mutation)
      }
    }
  }

  const findIssue = (id: string) =>
    issues.find(
      (issue) => issue.id === id || issue.identifier === id.toUpperCase()
    )

  const graphql = (
    query: string,
    variables: Record<string, unknown>
  ): { data?: unknown; errors?: unknown[] } => {
    const operation = /(?:query|mutation)\s+(\w+)/.exec(query)?.[1] ?? ""
    switch (operation) {
      case "SmithWorkspace":
        return { data: { viewer: APP_USER, organization: ORG } }
      case "SmithDirectory":
        return {
          data: {
            teams: { nodes: TEAMS },
            projects: { nodes: PROJECTS },
            users: {
              nodes: [ME, SAM, { ...APP_USER, app: true }].map((user) => ({
                ...user,
                active: true,
              })),
            },
          },
        }
      case "SmithIssues": {
        const list = issues
          .filter((issue) => matches(issue, variables.filter as Filter))
          .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
          .slice(0, Number(variables.first ?? 50))
        return {
          data: {
            issues: { nodes: list.map((issue) => issueJson(issue, base)) },
          },
        }
      }
      case "SmithIssue":
      case "SmithIssueCard": {
        const issue = findIssue(String(variables.id))
        if (!issue)
          return {
            errors: [
              {
                message: "Entity not found",
                extensions: { code: "INVALID_INPUT" },
              },
            ],
          }
        return { data: { issue: issueJson(issue, base) } }
      }
      case "SmithActivity":
        record({ operation, variables })
        return { data: { agentActivityCreate: { success: true } } }
      case "SmithSessionUrls":
        record({ operation, variables })
        return { data: { agentSessionUpdate: { success: true } } }
      default:
        return { errors: [{ message: `Unknown operation ${operation}` }] }
    }
  }

  const server = createServer((request, response) => {
    const url = new URL(request.url ?? "/", "http://localhost")
    let raw = ""
    request.on("data", (chunk) => (raw += chunk))
    request.on("end", () => {
      const json = (status: number, body: unknown) => {
        response.writeHead(status, { "content-type": "application/json" })
        response.end(JSON.stringify(body))
      }
      if (url.pathname === "/oauth/authorize") {
        // Approve at once: back to the app with a code.
        const redirect = new URL(url.searchParams.get("redirect_uri") ?? "")
        redirect.searchParams.set("code", "fake-code")
        redirect.searchParams.set("state", url.searchParams.get("state") ?? "")
        response.writeHead(302, { location: redirect.toString() })
        response.end()
        return
      }
      if (url.pathname === "/oauth/token") {
        const form = new URLSearchParams(raw)
        const grant = form.get("grant_type")
        if (
          (grant === "authorization_code" &&
            form.get("code") === "fake-code") ||
          (grant === "refresh_token" &&
            form.get("refresh_token")?.startsWith("refresh-"))
        ) {
          counter += 1
          const token = `access-${counter}`
          tokens.add(token)
          json(200, {
            access_token: token,
            refresh_token: `refresh-${counter}`,
            expires_in: 86399,
            token_type: "Bearer",
            scope: "read write app:assignable app:mentionable",
          })
        } else json(400, { error: "invalid_grant" })
        return
      }
      if (url.pathname === "/oauth/revoke") {
        tokens.delete(new URLSearchParams(raw).get("token") ?? "")
        json(200, {})
        return
      }
      if (url.pathname === "/__mutations") {
        json(200, mutations)
        return
      }
      if (url.pathname === "/graphql" && request.method === "POST") {
        const token = (request.headers.authorization ?? "").replace(
          /^Bearer /,
          ""
        )
        if (!tokens.has(token)) {
          json(401, {
            errors: [
              {
                message: "Authentication required",
                extensions: { code: "AUTHENTICATION_ERROR" },
              },
            ],
          })
          return
        }
        const body = JSON.parse(raw || "{}") as {
          query?: string
          variables?: Record<string, unknown>
        }
        json(200, graphql(body.query ?? "", body.variables ?? {}))
        return
      }
      json(404, { error: "not found" })
    })
  })
  await new Promise<void>((done) =>
    server.listen(options.port ?? 0, options.host ?? "127.0.0.1", done)
  )
  const port = (server.address() as AddressInfo).port
  base = `http://127.0.0.1:${port}`
  return {
    server,
    url: base,
    issues,
    mutations,
    tokens,
    waitFor(test, timeoutMs = 10_000) {
      const found = mutations.find(test)
      if (found) return Promise.resolve(found)
      return new Promise((resolve, reject) => {
        const timer = setTimeout(() => {
          waiters.splice(waiters.indexOf(waiter), 1)
          reject(
            new Error(
              `No matching mutation in ${timeoutMs} ms: ${JSON.stringify(mutations)}`
            )
          )
        }, timeoutMs)
        const waiter = {
          test,
          done: (mutation: Mutation) => {
            clearTimeout(timer)
            resolve(mutation)
          },
        }
        waiters.push(waiter)
      })
    },
    async close() {
      server.closeAllConnections()
      await new Promise<void>((done) => server.close(() => done()))
    },
  }
}

/** A signed agent session webhook, as Linear sends it. */
export function agentSessionEvent(input: {
  action: "created" | "prompted"
  sessionId: string
  issue: FakeIssue
  body?: string
  signal?: string
  activityId?: string
  timestamp?: number
}) {
  const now = input.timestamp ?? Date.now()
  return {
    type: "AgentSessionEvent",
    action: input.action,
    createdAt: new Date(now).toISOString(),
    organizationId: ORG.id,
    oauthClientId: "client-1",
    appUserId: APP_USER.id,
    webhookId: "webhook-1",
    webhookTimestamp: now,
    agentSession: {
      id: input.sessionId,
      appUserId: APP_USER.id,
      organizationId: ORG.id,
      status: "pending",
      type: "issue",
      createdAt: new Date(now).toISOString(),
      updatedAt: new Date(now).toISOString(),
      issueId: input.issue.id,
      issue: {
        id: input.issue.id,
        identifier: input.issue.identifier,
        title: input.issue.title,
        url: `https://linear.app/${ORG.urlKey}/issue/${input.issue.identifier}`,
        teamId: input.issue.team.id,
        team: input.issue.team,
        description: input.issue.description,
      },
    },
    ...(input.action === "created"
      ? {
          promptContext: `<issue identifier="${input.issue.identifier}"><title>${input.issue.title}</title><description>${input.issue.description}</description></issue>`,
        }
      : {
          agentActivity: {
            id: input.activityId ?? `activity-${now}`,
            agentSessionId: input.sessionId,
            content: { type: "prompt", body: input.body ?? "" },
            ...(input.signal ? { signal: input.signal } : {}),
            createdAt: new Date(now).toISOString(),
            updatedAt: new Date(now).toISOString(),
            userId: ME.id,
            user: { id: ME.id, name: ME.name },
          },
        }),
  }
}

/** Post a webhook body to a listener, signed with `secret`. */
export async function postWebhook(
  url: string,
  secret: string,
  payload: unknown,
  options: { signature?: string } = {}
) {
  const body = JSON.stringify(payload)
  const signature =
    options.signature ?? createHmac("sha256", secret).update(body).digest("hex")
  return fetch(url, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      "linear-signature": signature,
      "linear-event": "AgentSessionEvent",
    },
    body,
  })
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const port = Number(process.argv[2] ?? 0)
  const fake = await startFakeLinear({ port })
  console.log(`fake Linear on ${fake.url}`)
}
