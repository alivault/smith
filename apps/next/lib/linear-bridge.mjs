import { DatabaseSync } from "node:sqlite"
import { lstatSync, openSync, closeSync } from "node:fs"
import { join } from "node:path"
import { createInterface } from "node:readline/promises"
import { executeControl } from "./control.mjs"

const valid = (id) =>
  typeof id === "string" && /^[A-Za-z0-9_-]{1,200}$/.test(id)
// Treat both the issue and the model response as untrusted terminal input.
function display(text) {
  return String(text ?? "").replace(/[\p{Cc}\p{Cf}]/gu, (c) =>
    c === "\n" ? "\n│ " : " "
  )
}
function bounded(text, size) {
  return typeof text === "string" ? text.slice(0, size) : ""
}
function journal(dir) {
  const file = join(dir, "smith-linear-events.sqlite")
  if (!lstatSync(file, { throwIfNoEntry: false }))
    closeSync(openSync(file, "wx", 0o600))
  const info = lstatSync(file)
  if (
    !info.isFile() ||
    info.nlink !== 1 ||
    info.mode & 0o077 ||
    (process.getuid && process.getuid() !== info.uid)
  )
    throw new Error("Expected private Linear event journal")
  const db = new DatabaseSync(file)
  db.exec(`PRAGMA trusted_schema=OFF;
 CREATE TABLE IF NOT EXISTS events (key TEXT PRIMARY KEY, state TEXT NOT NULL);
 CREATE TABLE IF NOT EXISTS agents (key TEXT PRIMARY KEY, issue TEXT NOT NULL, workspace TEXT NOT NULL, session TEXT NOT NULL);`)
  return db
}

// No bot-controlled URLs, tool grants or working directories. Only the mapping
// selected on the host can choose a project. Never reuse an existing chat based
// on an issue title, project name or Linear-provided Smith session ID.
export function createBridge({
  dir,
  service,
  invoke,
  approve,
  active,
  signal,
  report,
}) {
  const db = journal(dir)
  const waiting = new Map(),
    stops = new Set()
  let tail = Promise.resolve(),
    pending = 0,
    closed = false
  const current = () => {
    signal?.throwIfAborted()
    if (closed || !active()) throw new Error("Stopped")
  }
  const update = (key, state) =>
    db.prepare("UPDATE events SET state=? WHERE key=?").run(state, key)
  async function run(event, key, binding) {
    current()
    const { sessionId, action } = event
    let existing = db.prepare("SELECT * FROM agents WHERE key=?").get(binding)
    if (existing && action === "created") return "duplicate"
    if (!existing && action !== "created") return "unknown"
    if (existing && event.issueId && existing.issue !== event.issueId)
      return "mismatch"
    const issue = await service.issue(existing?.issue ?? event.issueId)
    current()
    if (issue?.id !== (existing?.issue ?? event.issueId)) return "mismatch"
    const workspace = service.workspaceFor(issue)
    if (!valid(workspace) || (existing && existing.workspace !== workspace))
      return "unmapped"
    const project = (await invoke({ action: "projects" })).projects.find(
      (p) => p.id === workspace
    )
    if (!project) return "unavailable"
    const title = `${issue.identifier} · ${issue.title} → ${project.name} (${workspace})`
    const reply = bounded(event.body, 8000).trim()
    let request, question
    if (existing) {
      if (event.signal === "stop")
        request = { action: "stop", session: existing.session }
      else {
        if (!reply || event.signal) return "unsupported"
        const status = await invoke({
          action: "show",
          session: existing.session,
        })
        if (status.needsInput) {
          if (!status.question?.id) return "open-in-smith"
          question = status.question
          request = {
            action: "answer",
            session: existing.session,
            questionId: status.question.id,
            text: reply,
          }
        } else
          request = {
            action: "send",
            session: existing.session,
            message: reply,
          }
      }
    } else {
      if (event.signal) return "unsupported"
      const message = [
        `Linear ${bounded(issue.identifier, 100)}: ${bounded(issue.title, 500)}`,
        bounded(issue.description, 6000),
        bounded(event.comment, 4000),
      ]
        .filter(Boolean)
        .join("\n\n")
      request = { action: "new", workspace, message }
    }
    current()
    const context = question
      ? `\nQuestion: ${question.prompt}\nOptions: ${JSON.stringify(question.options ?? [])}`
      : ""
    const preview = `${title}${context}\nAction: ${request.action} ${request.session ?? ""}\n${request.message ?? request.text ?? ""}`
    if (
      !(await approve(
        "Allow this Linear request with full project tools?",
        display(preview)
      ))
    )
      return "declined"
    current()
    if (!existing) {
      await service.activity(sessionId, {
        type: "thought",
        body: "Starting work in Smith.",
      })
      current()
    }
    // Claim the event before the first effect. An uncertain dispatch stays
    // claimed across restart; never retry a write or post on transport failure.
    update(key, "dispatching")
    const result = await invoke(request)
    if (request.action === "stop") return "stopped"
    if (!existing) {
      if (!valid(result.session)) return "unknown-outcome"
      db.prepare("INSERT INTO agents VALUES(?,?,?,?)").run(
        binding,
        issue.id,
        workspace,
        result.session
      )
      existing = { session: result.session }
    }
    current()
    update(key, "working")
    // Stop requests interrupt an outstanding read-only poll for their own
    // session only. Never cancel a submitted action or skip stop approval.
    if (stops.has(binding)) return "check-in-smith"
    const controller = new AbortController()
    waiting.set(binding, controller)
    let view
    try {
      view = await invoke(
        { action: "show", session: existing.session },
        { wait: true, before: result.before, questionId: result.questionId },
        controller.signal
      )
    } catch (error) {
      if (controller.signal.aborted) return "check-in-smith"
      throw error
    } finally {
      waiting.delete(binding)
    }
    current()
    const options = view.question?.options
    const prompt = view.question?.prompt
    const body = view.needsInput
      ? ((prompt && options?.length
          ? `${prompt}\n\n${options.join(" · ")}`
          : prompt) ?? "The agent needs your input. Answer in Smith.")
      : view.run === "idle"
        ? view.answer
        : undefined
    if (!body || typeof body !== "string") return "check-in-smith"
    const content = {
      type: view.needsInput ? "elicitation" : "response",
      // Never submit terminal-hidden characters the operator could not review.
      body: bounded(body, 8000).replace(/[\p{Cc}\p{Cf}]/gu, (c) =>
        c === "\n" ? c : " "
      ),
    }
    if (
      !(await approve(
        "Post this text to Linear?",
        display(`${title}\n${content.body}`)
      ))
    )
      return "private"
    current()
    await service.activity(sessionId, content)
    return "sent"
  }
  function accept(event) {
    if (closed || pending >= 32 || signal?.aborted || !active()) return
    const account = service.status()
    if (
      !account.connected ||
      !valid(event.organizationId) ||
      !valid(event.appUserId) ||
      event.organizationId !== account.organizationId ||
      event.appUserId !== account.appUserId ||
      !valid(event.sessionId) ||
      !["created", "prompted"].includes(event.action)
    )
      return
    if (
      event.action === "created"
        ? !valid(event.issueId)
        : !valid(event.activityId)
    )
      return
    const installation = service.installation()
    if (!valid(installation)) return
    const binding = JSON.stringify([
      installation,
      event.organizationId,
      event.appUserId,
      event.sessionId,
    ])
    const key = JSON.stringify([
      binding,
      event.action,
      event.action === "created" ? "" : event.activityId,
    ])
    const claim = db
      .prepare("INSERT OR IGNORE INTO events VALUES(?,'queued')")
      .run(key)
    if (!claim.changes) return
    pending++
    if (event.action === "prompted" && event.signal === "stop") {
      stops.add(binding)
      waiting.get(binding)?.abort()
    }
    // Serialize human approval prompts. Do not print untrusted exception
    // bodies, payloads, callback URLs, or account credentials.
    tail = tail
      .then(async () => {
        let state = "unknown-outcome"
        try {
          state = await run(event, key, binding)
        } catch {}
        try {
          update(key, state)
          report(event.sessionId, state)
        } finally {
          if (event.signal === "stop") stops.delete(binding)
          pending--
        }
      })
      .catch(() => report(event.sessionId, "check-in-smith"))
    return tail
  }
  return {
    accept,
    async close() {
      closed = true
      for (const controller of waiting.values()) controller.abort()
      await tail
      db.close()
    },
  }
}

export async function listenLinear(cli, request) {
  if (!process.stdin.isTTY || !process.stdout.isTTY)
    throw new Error("Linear requires an interactive terminal for approvals")
  const { createLinear } = await import("./linear/index.mjs")
  const service = createLinear(request.dir)
  const controller = new AbortController(),
    { signal } = controller
  const stop = () => controller.abort()
  const consoleInput = createInterface({
    input: process.stdin,
    output: process.stdout,
  })
  consoleInput.on("SIGINT", stop)
  consoleInput.on("close", stop)
  process.once("SIGTERM", stop)
  let listener
  const bridge = createBridge({
    dir: request.dir,
    service,
    signal,
    active: () => !!listener?.active(),
    report: (id, state) => console.log(`Linear ${id}: ${state}`),
    invoke: async (payload, options = {}, poll) =>
      (
        await executeControl(
          cli,
          { ...request, payload, ...options, timeout: 60 },
          poll ? AbortSignal.any([signal, poll]) : signal
        )
      ).answer,
    approve: async (label, text) => {
      console.log("\n│ " + text)
      const answer = await consoleInput.question(
        `\n${label} Type yes to confirm: `,
        { signal }
      )
      return answer === "yes"
    },
  })
  try {
    listener = await service.listen((event) => bridge.accept(event), stop)
    console.log(
      `Linear listening on 127.0.0.1:${listener.port}. Review each request here. Ctrl+C stops listening.`
    )
    if (!signal.aborted)
      await new Promise((resolve) =>
        signal.addEventListener("abort", resolve, { once: true })
      )
  } finally {
    stop()
    consoleInput.close()
    process.off("SIGTERM", stop)
    await listener?.close()
    await bridge.close()
  }
}
