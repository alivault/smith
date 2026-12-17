/**
 * The Linear agent session bridge with a fake backend and a fake Linear
 * service: events become agent actions, and agent states become
 * activities.
 */
import assert from "node:assert/strict"
import { join } from "node:path"
import { test } from "node:test"

import type {
  AgentBackend,
  PromptInput,
  SpawnInput,
  WaitResult,
} from "../src/control/agent-route.ts"
import type { LinearIssue } from "../src/services/linear.ts"
import {
  LinearSessions,
  parseSessionEvent,
  questionText,
} from "../src/services/linear-sessions.ts"
import type { LinearConfig } from "../src/services/linear-store.ts"
import { verifyWebhook, signWebhook } from "../src/services/linear-webhook.ts"
import { tempDir } from "./support.ts"

const ISSUE: LinearIssue = {
  id: "issue-1",
  identifier: "ENG-1",
  title: "Fix it",
  url: "https://linear.app/acme/issue/ENG-1",
  branchName: "ali/eng-1-fix-it",
  priority: 0,
  priorityLabel: "",
  updatedAt: "",
  state: null,
  team: { id: "team-eng", key: "ENG", name: "Engineering" },
  project: null,
  assignee: null,
  delegate: null,
  labels: [],
  description: "The bug.",
  comments: [],
}

function event(
  action: "created" | "prompted",
  extra: { body?: string; signal?: string; activityId?: string } = {}
) {
  return {
    type: "AgentSessionEvent",
    action,
    appUserId: "app-1",
    organizationId: "org-1",
    webhookTimestamp: Date.now(),
    agentSession: {
      id: "session-1",
      issueId: ISSUE.id,
      issue: { id: ISSUE.id, identifier: ISSUE.identifier },
      comment: { body: "@Smith please fix" },
    },
    ...(action === "prompted"
      ? {
          agentActivity: {
            id: extra.activityId ?? "act-1",
            content: { type: "prompt", body: extra.body ?? "" },
            ...(extra.signal ? { signal: extra.signal } : {}),
          },
        }
      : {}),
  }
}

/** A scripted agent: each wait returns the next state. */
function fakeAgent(states: Array<Partial<WaitResult>>) {
  const calls: Array<{ op: string; input?: unknown }> = []
  const base = { agentId: "s1", title: "", cwd: "/repo", busy: false }
  let current: Partial<WaitResult> = { idle: false, state: "working" }
  const next = () => {
    if (states.length > 0) current = states.shift()!
    return { ...base, needsInput: false, idle: true, ...current } as WaitResult
  }
  const backend = {
    calls,
    async spawn(input: SpawnInput) {
      calls.push({ op: "spawn", input })
      return { ...base, needsInput: false, request: "spawn:1" }
    },
    async prompt(input: PromptInput) {
      calls.push({ op: "prompt", input })
      return { ...base, needsInput: false, request: `hub:${input.requestId}` }
    },
    async wait(input: { timeoutMs: number }) {
      if (input.timeoutMs === 0)
        return {
          ...base,
          needsInput: current.state === "needs_input",
          idle: true,
          ...current,
        } as WaitResult
      return next()
    },
    async read() {
      return {
        ...base,
        needsInput: false,
        text: "gh pr create … https://github.com/acme/app/pull/7",
      }
    },
    async stop(id: string) {
      calls.push({ op: "stop", input: id })
      return { ...base, needsInput: false }
    },
  }
  return backend as unknown as AgentBackend & { calls: typeof calls }
}

async function bridge(backend: AgentBackend, mapped = true) {
  const dir = await tempDir("smith-linear-sessions-")
  const activities: Array<Record<string, unknown>> = []
  const urls: Array<{ label: string; url: string }> = []
  const config: LinearConfig = {
    appUser: { id: "app-1", name: "Smith" },
    workspace: { id: "org-1", name: "Acme", urlKey: "acme" },
    mappings: mapped
      ? [
          {
            kind: "team",
            id: "team-eng",
            name: "ENG",
            machineId: "local",
            cwd: "/repo",
          },
        ]
      : [],
  }
  const sessions = new LinearSessions({
    file: join(dir, "linear-sessions.json"),
    service: {
      activity: async (_id, content) => {
        activities.push(content)
      },
      addSessionUrls: async (_id, added) => {
        urls.push(...added)
      },
      issue: async () => ISSUE,
    },
    config: () => config,
    backendFor: () => backend,
    agentUrl: (machine, agent) => `https://hub/?agent=${agent}&m=${machine}`,
    pollMs: 5,
    retryMs: 5,
  })
  return {
    sessions,
    activities,
    urls,
    config,
    file: join(dir, "linear-sessions.json"),
  }
}

/** Wait until `check` is true; the bridge works in the background. */
async function until(check: () => boolean) {
  for (let i = 0; i < 400 && !check(); i++)
    await new Promise((done) => setTimeout(done, 5))
  assert.ok(check(), "timed out")
}

void test("webhook signatures and timestamps are checked", () => {
  const body = JSON.stringify({ webhookTimestamp: 1_000_000 })
  const signature = signWebhook(body, "secret")
  assert.equal(
    verifyWebhook(Buffer.from(body), signature, "secret", 1_000_500).ok,
    true
  )
  assert.equal(
    verifyWebhook(Buffer.from(body), signature, "other", 1_000_500).ok,
    false
  )
  assert.equal(verifyWebhook(Buffer.from(body), undefined, "secret").ok, false)
  assert.equal(verifyWebhook(Buffer.from(body), "zz", "secret").ok, false)
  const old = verifyWebhook(
    Buffer.from(body),
    signature,
    "secret",
    1_000_000 + 61_000
  )
  assert.equal(old.ok, false)
  assert.equal(!old.ok && old.reason, "Old webhook timestamp")
  assert.equal(
    verifyWebhook(Buffer.from(body), signature, "", 1_000_000).ok,
    false
  )
  const noTime = JSON.stringify({ a: 1 })
  assert.equal(
    verifyWebhook(Buffer.from(noTime), signWebhook(noTime, "s"), "s").ok,
    false
  )
})

void test("session events parse; other events do not", () => {
  const parsed = parseSessionEvent(
    event("prompted", { body: "hi", signal: "stop" })
  )
  assert.equal(parsed?.action, "prompted")
  assert.equal(parsed?.body, "hi")
  assert.equal(parsed?.signal, "stop")
  assert.equal(
    parseSessionEvent({ type: "Issue", action: "create" }),
    undefined
  )
  assert.equal(
    questionText({
      agentId: "s1",
      title: "",
      cwd: "",
      busy: true,
      needsInput: true,
      idle: false,
      question: { id: "q", prompt: "Which?", options: ["A", "B"] },
    }),
    "Which?\n\n- A\n- B\n\nReply here to answer."
  )
})

void test("created starts an agent; a question and the answer go to Linear", async () => {
  const backend = fakeAgent([
    {
      idle: false,
      needsInput: true,
      state: "needs_input",
      question: { id: "q1", prompt: "Which retry count?" },
    },
    {
      idle: false,
      needsInput: true,
      state: "needs_input",
      question: { id: "q1", prompt: "Which retry count?" },
    },
    { idle: true, state: "done", answer: "Done with 5.", answerId: 9 },
  ])
  const { sessions, activities, urls, file } = await bridge(backend)
  await sessions.handle(event("created"))
  // The thought comes first.
  assert.deepEqual(activities[0], {
    type: "thought",
    body: "Starting a Smith agent…",
  })
  const spawn = backend.calls[0]!.input as SpawnInput
  assert.equal(spawn.cwd, "/repo")
  assert.deepEqual(spawn.worktree, { branch: "ali/eng-1-fix-it" })
  assert.equal(spawn.linearIssue?.identifier, "ENG-1")
  assert.match(spawn.goal, /@Smith please fix/)
  assert.equal(urls[0]?.url, "https://hub/?agent=s1&m=local")
  await until(() => activities.some((a) => a.type === "response"))
  // One elicitation for one question.
  assert.deepEqual(
    activities.filter((a) => a.type === "elicitation").map((a) => a.body),
    ["Which retry count?\n\nReply here to answer."]
  )
  assert.deepEqual(activities.at(-1), {
    type: "response",
    body: "Done with 5.",
  })
  assert.ok(urls.some((u) => u.url === "https://github.com/acme/app/pull/7"))
  assert.equal(sessions.get("session-1")?.state, "done")
  assert.equal(sessions.get("session-1")?.agentId, "s1")
  // The same delivery again does nothing.
  assert.equal(sessions.handle(event("created")), undefined)
  // The map survives a restart.
  const again = new LinearSessions({
    file,
    service: {
      activity: async () => {},
      addSessionUrls: async () => {},
      issue: async () => ISSUE,
    },
    config: () => ({ mappings: [] }),
    backendFor: () => backend,
    agentUrl: () => "",
  })
  assert.equal(again.get("session-1")?.agentId, "s1")
  sessions.close()
})

void test("a reply answers the question with a steer, else it is a follow-up", async () => {
  const backend = fakeAgent([
    {
      idle: false,
      needsInput: true,
      state: "needs_input",
      question: { id: "q1", prompt: "Q?" },
    },
  ])
  const { sessions, activities } = await bridge(backend)
  await sessions.handle(event("created"))
  await until(() => activities.some((a) => a.type === "elicitation"))
  await sessions.handle(event("prompted", { body: "5", activityId: "a1" }))
  const steer = backend.calls.find((c) => c.op === "prompt")!
    .input as PromptInput
  assert.equal(steer.mode, "steer")
  assert.equal(steer.message, "5")
  sessions.close()

  const idle = fakeAgent([
    { idle: true, state: "done", answer: "ok", answerId: 1 },
  ])
  const second = await bridge(idle)
  await second.sessions.handle(event("created"))
  await until(() => second.activities.some((a) => a.type === "response"))
  await second.sessions.handle(
    event("prompted", { body: "more", activityId: "a2" })
  )
  const follow = idle.calls.find((c) => c.op === "prompt")!.input as PromptInput
  assert.equal(follow.mode, "followUp")
  second.sessions.close()
})

void test("the stop signal stops the agent and says so", async () => {
  const backend = fakeAgent([{ idle: false, state: "working" }])
  const { sessions, activities } = await bridge(backend)
  await sessions.handle(event("created"))
  await sessions.handle(
    event("prompted", { signal: "stop", activityId: "stop-1" })
  )
  assert.deepEqual(backend.calls.find((c) => c.op === "stop")?.input, "s1")
  assert.equal(activities.at(-1)?.type, "response")
  assert.match(String(activities.at(-1)?.body), /Stopped/)
  assert.equal(sessions.get("session-1")?.state, "stopped")
  sessions.close()
})

void test("without a mapping, an elicitation asks for one; a reply then starts", async () => {
  const backend = fakeAgent([{ idle: false, state: "working" }])
  const { sessions, activities, config } = await bridge(backend, false)
  await sessions.handle(event("created"))
  assert.equal(activities.at(-1)?.type, "elicitation")
  assert.match(String(activities.at(-1)?.body), /Settings → Linear/)
  assert.equal(backend.calls.length, 0)
  assert.equal(sessions.get("session-1")?.state, "unmapped")
  config.mappings = [
    {
      kind: "team",
      id: "team-eng",
      name: "",
      machineId: "local",
      cwd: "/repo",
    },
  ]
  await sessions.handle(event("prompted", { body: "done", activityId: "a9" }))
  assert.equal(backend.calls[0]?.op, "spawn")
  assert.match((backend.calls[0]!.input as SpawnInput).goal, /done/)
  sessions.close()
})

void test("events of another app user are ignored", async () => {
  const backend = fakeAgent([])
  const { sessions, activities } = await bridge(backend)
  assert.equal(
    sessions.handle({ ...event("created"), appUserId: "other" }),
    undefined
  )
  assert.equal(activities.length, 0)
  sessions.close()
})
