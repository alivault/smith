import { setTimeout as delay } from "node:timers/promises"
import { execFile } from "node:child_process"
import { realpathSync, readFileSync } from "node:fs"
import { isAbsolute, resolve } from "node:path"

export const usage = `  machine list [--workspace ID] [--json]
  project list [--json]
  agent list [--workspace ID] [--json]
  agent start [FOLDER] MESSAGE [--worktree] [--profile NAME] [--workspace ID] [--machine ID] [--model PROVIDER/ID] [--wait] [--json]
  agent send ID MESSAGE [--steer] [--wait] [--json]
  agent answer ID QUESTION_ID TEXT [--wait] [--timeout SECONDS] [--json]
  agent search QUERY [--json]
  agent show|stop ID [--json]
  agent read ID [--conversation KEY] [--last N] [--entry N] [--include-tools] [--json]
  agent wait ID [--timeout SECONDS] [--json]

  Use - for MESSAGE or TEXT to read from stdin. Answer by exact option label,
  a JSON array of labels for multi, or allowed free text. Never send secrets.
  Start uses the current directory
  unless --workspace supplies the project defaults. Send queues a follow-up.`

export function controlArgs(
  [kind, verb, ...args],
  flags,
  read = () => readFileSync(0, "utf8")
) {
  if (flags.steer && (kind !== "agent" || verb !== "send"))
    throw new Error("Use --steer with agent send")
  const { workspace, model, profile, machine } = flags
  if (
    machine !== undefined &&
    (verb !== "start" ||
      !machine.trim() ||
      flags.worktree ||
      (profile && profile !== "full") ||
      args.length !== 2 ||
      !isAbsolute(args[0]))
  )
    throw new Error(
      "Use --machine with an absolute folder on the target machine, without worktree or restricted profile"
    )
  if (
    profile !== undefined &&
    (verb !== "start" ||
      (![
        "full",
        "builder",
        "read-only",
        "reviewer",
        "researcher",
        "researcher-web",
      ].includes(profile) &&
        !/^preset:[a-z][a-z0-9-]{0,47}$/.test(profile)))
  )
    throw new Error(
      "Supported start profiles: full, builder, read-only, reviewer, researcher, researcher-web, preset:NAME"
    )
  if (
    model !== undefined &&
    (verb !== "start" || !/^[^/\s]+\/\S+$/.test(model))
  )
    throw new Error("Use --model PROVIDER/ID with agent start")
  if (
    flags.port !== undefined ||
    (flags.wait !== undefined &&
      (!["send", "start", "answer"].includes(verb) || flags.wait !== true)) ||
    workspace?.trim() === ""
  )
    throw new Error(usage)
  const { last, entry, conversation, "include-tools": includeTools } = flags
  if (verb === "read" && kind === "agent" && args.length === 1 && !workspace) {
    if (
      (last !== undefined && !/^(?:[1-9]|[1-4]\d|50)$/.test(last)) ||
      (entry !== undefined &&
        (!/^[1-9]\d*$/.test(entry) || !Number.isSafeInteger(Number(entry)))) ||
      (conversation !== undefined && !/^[1-9]\d{0,19}$/.test(conversation))
    )
      throw new Error("Use --last 1..50 and positive entry or conversation IDs")
    return {
      action: "read",
      session: args[0],
      conversation,
      last: last === undefined ? undefined : Number(last),
      entry: entry === undefined ? undefined : Number(entry),
      includeTools,
    }
  }
  if (
    [last, entry, conversation, includeTools].some(
      (value) => value !== undefined
    )
  )
    throw new Error(usage)
  if (
    kind === "agent" &&
    verb === "search" &&
    args.length === 1 &&
    args[0].trim() &&
    !workspace
  )
    return { action: "search", query: args[0].trim() }
  if (verb === "list" && args.length === 0) {
    if (kind === "machine") return { action: "machines", workspace }
    if (kind === "project" && !workspace) return { action: "projects" }
    if (kind === "agent") return { action: "sessions", workspace }
  }
  if (
    kind === "agent" &&
    ["show", "stop", "wait"].includes(verb) &&
    args.length === 1 &&
    !workspace
  )
    return { action: verb === "wait" ? "show" : verb, session: args[0] }
  if (kind === "agent" && verb === "answer") {
    if (
      workspace ||
      args.length !== 3 ||
      !args.slice(0, 2).every((value) => /^[A-Za-z0-9_-]{1,200}$/.test(value))
    )
      throw new Error(usage)
    const [session, questionId, input] = args
    const text = input === "-" ? read().replace(/\r?\n$/, "") : input
    if (!text.trim() || text.length > 4000)
      throw new Error("Answer must contain 1–4000 characters.")
    return { action: "answer", session, questionId, text }
  }
  if (kind !== "agent" || (verb !== "send" && verb !== "start"))
    throw new Error(usage)
  const prompt = args.pop()
  if (
    !prompt ||
    args.length > 1 ||
    (verb === "send" && (!args[0] || workspace))
  )
    throw new Error(usage)
  const message = prompt === "-" ? read() : prompt
  if (!message.trim()) throw new Error("Message cannot be empty")
  if (verb === "send")
    return {
      action: "send",
      session: args[0],
      message,
      ...(flags.steer ? { steer: true } : {}),
    }
  const folder = args[0] ?? (workspace ? undefined : process.cwd())
  return {
    action: "new",
    workspace,
    ...(model ? { model } : {}),
    ...(machine ? { machine } : {}),
    ...(profile && profile !== "full" ? { profile } : {}),
    folder: machine
      ? folder
      : folder === undefined
        ? undefined
        : resolve(folder),
    message,
  }
}

// Keep MCP cancellation and concurrent requests responsive during individual
// calls. A killed local transport says nothing about a submitted command's
// outcome; only read-only status polls may be reported as wait timeouts.
function call(cli, request, payload, signal, timeout) {
  signal?.throwIfAborted()
  return new Promise((resolve, reject) => {
    const failed = () =>
      reject(
        new Error(
          `Could not confirm ${payload.action}. Check the server before retrying.`
        )
      )
    const child = execFile(
      process.execPath,
      [cli, ...request.argv],
      { encoding: "utf8", maxBuffer: 8 * 1024 * 1024, timeout, signal },
      (error, stdout, stderr) => {
        if (signal?.aborted) return reject(signal.reason)
        if (
          error?.killed &&
          error.signal === "SIGTERM" &&
          timeout &&
          payload.action === "show"
        )
          return resolve({ id: payload.session, run: "timeout" })
        if (error) {
          if (!request.mcp && payload.action !== "answer" && stderr)
            process.stderr.write(stderr)
          return failed()
        }
        try {
          resolve(JSON.parse(stdout))
        } catch {
          failed()
        }
      }
    )
    child.stdin?.on("error", failed)
    child.stdin?.end(JSON.stringify(payload))
  })
}

export function settled(view, before, answered) {
  if (view.needsInput)
    return answered && view.question?.id === answered ? undefined : 2
  if (view.run === "timeout") return 3
  if (["failed", "stopped"].includes(view.run)) return 1
  if (view.run === "idle" && (before === undefined || view.answeredAt > before))
    return 0
}

export async function executeControl(cli, request, signal) {
  signal?.throwIfAborted()
  const { payload } = request
  let worktree
  if (request.worktree) {
    if (!payload.folder)
      throw new Error(
        "Pass the local project folder with --workspace and --worktree"
      )
    // Check the running server before changing anything on disk.
    await call(
      cli,
      request,
      { action: "projects", workspace: payload.workspace },
      signal
    )
    const { copy } = await call(
      cli,
      request,
      {
        action: "worktree-files",
        ...(payload.workspace ? { workspace: payload.workspace } : {}),
      },
      signal
    )
    const { createWorktree } =
      await import("../plugins/smith/start/worktrees.mjs")
    worktree = await createWorktree(
      payload.folder,
      "agent",
      request.dir,
      () => signal?.throwIfAborted(),
      copy
    )
    payload.folder = worktree.folder
    signal?.throwIfAborted()
    console.error("Worktree:", JSON.stringify(worktree.folder), worktree.branch)
  }
  if (payload.profile) {
    if (!payload.folder)
      throw new Error("Restricted profiles require a local project folder")
    payload.folder = realpathSync(payload.folder)
  }
  const first =
    payload.action === "show" && request.wait
      ? undefined
      : await call(cli, request, payload, signal)
  let answer = first
  if (request.wait) {
    const session = payload.session ?? first.session
    const until = request.timeout
      ? performance.now() + request.timeout * 1000
      : Infinity
    for (;;) {
      signal?.throwIfAborted()
      const left = until - performance.now()
      answer =
        left <= 0
          ? { id: session, run: "timeout" }
          : await call(
              cli,
              request,
              { action: "show", session },
              signal,
              Number.isFinite(left) ? Math.ceil(left) : undefined
            )
      const code = settled(
        answer,
        first?.before ?? request.before,
        first?.questionId ?? request.questionId
      )
      if (code !== undefined) {
        return { answer: worktree ? { ...answer, worktree } : answer, code }
      }
      await delay(
        Math.min(600, Math.max(0, until - performance.now())),
        undefined,
        { signal }
      )
    }
  }
  return { answer: worktree ? { ...answer, worktree } : answer, code: 0 }
}
export async function control(cli, request) {
  const { answer, code } = await executeControl(cli, request)
  process.exitCode = code
  if (request.json) return console.log(JSON.stringify(answer))
  if (answer.session) return console.log(answer.session)
  if (answer.id) {
    if (!request.wait)
      console.log(answer.id, answer.run, JSON.stringify(answer.name))
    for (const row of answer.messages ?? [])
      console.log(row.entry, row.role, JSON.stringify(row.text))
    if (answer.truncated) console.error("[truncated]")
    if (answer.question)
      console.log("Question:", JSON.stringify(answer.question))
    if (answer.answer) console.log(answer.answer)
    if (process.exitCode || answer.error)
      console.error(
        answer.id,
        answer.needsInput ? "Waiting for input" : (answer.error ?? answer.run)
      )
    return
  }
  if (answer.hits) {
    for (const hit of answer.hits)
      console.log(
        hit.session,
        hit.entry,
        hit.role,
        ...(hit.archived ? ["[archived]"] : []),
        JSON.stringify(hit.snippet)
      )
    return
  }
  for (const row of answer.sessions ?? answer.projects ?? answer.machines) {
    console.log(
      [row.id, row.run ?? row.status, JSON.stringify(row.name)]
        .filter(Boolean)
        .join("\t")
    )
  }
}
