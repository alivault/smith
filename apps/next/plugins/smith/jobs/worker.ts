import {
  allow,
  constant,
  deny,
  until,
  uuidv7,
  bool,
  contribute,
  type Context,
  type FacetHost,
  forbidden,
  int,
  obj,
  opt,
  type PiRoamPrincipal,
  type Reference,
  str,
  withTicks,
} from "@earendil-works/pi-roam/v1"
import {
  AgentTools,
  conversationKey,
  conversationId,
  inputDraft,
  type Location,
} from "@earendil-works/pi-roam/v1/harness"
import { CodingToolsKind } from "@earendil-works/pi-roam/v1/tools"
import {
  defineDoc,
  WorkerRuntime,
  defineTask,
  type TaskId,
  type ToolExecutionApi,
} from "@earendil-works/pi-roam/v1/worker"
import {
  againWhen,
  defineTool,
  HeldThings,
  type Holding,
  type OpenHarness,
  SessionHarness,
  SessionSettings,
  thingHarness,
} from "@earendil-works/pi-roam/v1/worker/harness"
import {
  JobWorker,
  JobActivity,
  type JobRow,
  type Scope,
  type StopRequest,
} from "./contract.ts"
import {
  type Bridge,
  nativeBridge,
  permitted,
  terminalEnabled,
} from "./kept.ts"
import { smith } from "../plugin.ts"

// No alternate machine or cwd. These are non-interactive
// commands with exactly the calling conversation's working location.
type Input = {
  command: string
  location: Location
  notify: boolean
  timeout: number
  kept?: { terminal: string; deadline: number }
}
type Job = JobRow & {
  notify?: boolean
  id: TaskId
  machine?: Location["machine"]
}
export const Jobs = defineDoc<{ rows: Job[] }>({
  kind: smith.id("jobs"),
  version: 1,
  scope: "conversation",
  history: "latest",
  fork: "initial",
  initial: () => ({ rows: [] }),
  checkpointWhen: () => true,
})
const active = (job: Job) => job.status === "running" || job.status === "queued"
function describe(job: Job) {
  return `${job.id} ${job.name}: ${job.status}${job.exitCode === undefined ? "" : ` (${job.exitCode})`}${job.status === "lost" ? "; execution interrupted, outcome unknown. Check before retrying." : ""}`
}

// Smaller than even the minimum configurable bash limits (100 lines, 4 KiB).
export function tailOf(text: string) {
  return text
    .slice(-1024)
    .split("\n")
    .slice(-60)
    .join("\n")
    .replace(/[\p{Cc}\p{Cf}]/gu, (c) => (c === "\n" || c === "\t" ? c : ""))
}
function coding(held: Holding | null | undefined) {
  if (
    held?.here.state.value.kind !== "live" ||
    held.agent.state.value.kind !== "live"
  )
    return
  const nearest = held.things.get(CodingToolsKind.name)?.at(-1)
  if (nearest?.kind !== CodingToolsKind.name || !nearest.granted.has("use"))
    return
  // A kind's slot holds only references to that kind's contract.
  const ref = nearest.ref as unknown as Reference<
    typeof CodingToolsKind.contract
  >
  return ref.state.value.kind === "live" ? withTicks(ref, "use") : undefined
}
function output(text: string) {
  return { output: [{ type: "text" as const, text }] }
}
type Sources = {
  open: () => OpenHarness | undefined
  enabled: () => boolean
  bridge?: Bridge | undefined
}

export function jobPart(sources: Sources, live = new Map<TaskId, string>()) {
  function allowed() {
    const open = sources.open()
    if (!open || open.closing || !sources.enabled())
      throw forbidden("Jobs require enabled coding tools with bash access")
    return open
  }
  async function check(api: ToolExecutionApi, ctx: Context) {
    if (
      !api.env ||
      !(await api.agent(ctx)).tools.some((t) => t.name === "bash")
    )
      throw forbidden("Jobs require bash in this conversation")
    return allowed()
  }
  const task = defineTask<Input, { phase: "run" }, null>({
    name: smith.id("job"),
    version: 1,
    initial: () => ({ phase: "run" }),
    phases: {
      async run({ input }, runtime, ctx) {
        const { taskId: id, conversationId } = runtime
        // Persist intent BEFORE dispatch. A phase resumed after that commit can
        // never know whether the external command ran, so never dispatch it again.
        let dispatch = false
        await runtime.commit(async (tx) => {
          const job = (await tx.doc(Jobs, conversationId)).rows.find(
            (j) => j.id === id
          )
          if (job?.status === "queued") {
            job.status = "running"
            dispatch = true
          }
          return undefined
        }, ctx)
        let status: Job["status"] = "lost",
          exitCode: number | undefined
        if (input.kept) {
          const { terminal, deadline } = input.kept
          const target = {
            terminal,
            location: input.location,
            conversation: conversationKey(conversationId),
          }
          // Only the invocation that persisted queued -> running can open. A
          // worker restart or lost response is a lookup by exact id, never a
          // second start, even after the supervisor's call cache expires.
          let sent = !dispatch
          try {
            const open = allowed()
            const agent = await runtime.agent(ctx)
            const bridge = sources.bridge
            if (
              !bridge ||
              !permitted(agent) ||
              !agent.tools.some((t) => t.name === "bash") ||
              !agent.tools.some((t) => t.name === "job_start")
            )
              throw forbidden("Job terminal access denied")
            const here = await open.location(
              conversationKey(conversationId),
              ctx
            )
            if (
              here?.machine !== input.location.machine ||
              here.folder !== input.location.folder ||
              !(await open.env(here, ctx)) ||
              allowed() !== open
            )
              throw forbidden("Job location changed")
            const result = await bridge(target, ctx, async (port, call) => {
              if (dispatch) {
                if (runtime.now() >= deadline)
                  return { status: "timeout" as const }
                sent = true
                await port.start({ command: input.command }, call)
              }
              const state = await port.status({}, call)
              if (state.output) live.set(id, tailOf(state.output))
              if (state.kind === "ended" && state.exitCode !== undefined)
                return { status: "exited" as const, exitCode: state.exitCode }
              if (state.kind !== "running") return { status: "lost" as const }
              if (runtime.now() < deadline)
                return { status: "running" as const }
              await port.stop({}, call)
              return { status: "timeout" as const }
            })
            status = result.status
            exitCode = result.exitCode
          } catch {
            ctx.abortSignal?.throwIfAborted()
            status = !sent
              ? "failed"
              : runtime.now() < deadline && sources.bridge
                ? "running"
                : "lost"
          }
          if (status === "running")
            return runtime.sleepUntil(
              Math.min(deadline, runtime.now() + 2000),
              { phase: "run" },
              ctx
            )
        } else if (dispatch) {
          let launched = false
          try {
            const open = allowed()
            const here = await open.location(
              conversationKey(conversationId),
              ctx
            )
            if (
              here?.machine !== input.location.machine ||
              here.folder !== input.location.folder
            )
              throw forbidden("Job location changed")
            const agent = await runtime.agent(ctx)
            const env = await open.env(input.location, ctx)
            if (
              !env ||
              !agent.tools.some((t) => t.name === "bash") ||
              !agent.tools.some((t) => t.name === "job_start") ||
              allowed() !== open
            )
              throw forbidden("Job permission changed")
            ctx.abortSignal?.throwIfAborted()
            launched = true
            const result = await env.exec(
              input.command,
              {
                timeout: input.timeout,
                onOutput: (text) => {
                  live.set(id, tailOf((live.get(id) ?? "") + text))
                },
              },
              ctx
            )
            if (result.ok) {
              exitCode = result.value.exitCode
              status = "exited"
            } else
              status =
                result.error.code === "timeout"
                  ? "timeout"
                  : result.error.code === "spawn_error"
                    ? "failed"
                    : "lost"
          } catch {
            status = launched ? "lost" : "failed"
          }
        }
        const tail = live.get(id) ?? ""
        // An explicit stop runs the task's abort phase after this invocation.
        // Keep its tail until then; shutdown discards the worker-local map.
        ctx.abortSignal?.throwIfAborted()
        live.delete(id)
        const owner = input.notify
          ? await runtime.conversation(conversationId, ctx)
          : undefined
        await runtime.commit(async (tx) => {
          const job = (await tx.doc(Jobs, conversationId)).rows.find(
            (j) => j.id === id
          )
          if (job && active(job)) {
            job.status = status
            job.endedAt = runtime.now()
            job.tail = tail
            if (exitCode !== undefined) job.exitCode = exitCode
            // Never inject shell output into a follow-up. The gated output tool
            // remains the only way to read the tail, even after a permission change.
            if (owner)
              await owner.admit(
                tx,
                inputDraft(
                  { kind: "plugin", plugin: smith.name, name: "Jobs" },
                  `Background job ${describe(job)}`,
                  []
                )
              )
          }
          return {
            status: "terminal",
            outcome: { status: "completed", result: null },
          }
        }, ctx)
      },
    },
    abort: async ({ input }, runtime, ctx) => {
      let stopped = true
      if (input.kept) {
        const row = (
          await runtime.snapshot(Jobs, runtime.conversationId, ctx)
        )?.rows.find((j) => j.id === runtime.taskId)
        if (row?.status === "running") {
          stopped = false
          try {
            if (sources.bridge) {
              await sources.bridge(
                {
                  terminal: input.kept.terminal,
                  location: input.location,
                  conversation: conversationKey(runtime.conversationId),
                },
                ctx,
                (port, call) => port.stop({}, call)
              )
              stopped = true
            }
          } catch {
            ctx.abortSignal?.throwIfAborted()
          }
        }
      }
      await runtime.commit(async (tx) => {
        const row = (await tx.doc(Jobs, runtime.conversationId)).rows.find(
          (j) => j.id === runtime.taskId
        )
        if (row && active(row)) {
          row.tail = live.get(runtime.taskId) ?? ""
          row.status = stopped ? "stopped" : "lost"
          row.endedAt = runtime.now()
        }
        return { status: "terminal", outcome: { status: "aborted" } }
      }, ctx)
      live.delete(runtime.taskId)
    },
  })
  const direct = {
    direct: true,
    scope: "main",
    executionMode: "sequential",
  } as const
  const byId = obj({ id: int({ min: 1 }) })
  const tools = [
    defineTool({
      ...direct,
      name: "job_start",
      description:
        "Run a noninteractive build or test in the background in this conversation folder. Returns a job ID. End your turn to get an exit message (notify_on_exit defaults true). Timeout in seconds, default 1800. Worker restart can lose an ordinary job; never retry blindly. Only on explicit request set kept=true for a POSIX /bin/sh job in a SHARED native terminal: machine readers can see output, users with Use can type, and timeout enforcement pauses during downtime. Use Terminals for interactive programs and servers.",
      parameters: obj({
        command: str({ min: 1, max: 16384 }),
        name: opt(str({ min: 1, max: 80 })),
        notify_on_exit: opt(bool()),
        kept: opt(bool()),
        timeout: opt(int({ min: 1, max: 86400 })),
      }),
      replay: "unsafe",
      async execute(args, api, ctx) {
        const open = await check(api, ctx)
        const location = await open.location(
          conversationKey(api.conversationId),
          ctx
        )
        if (!location || !args.command.trim())
          throw new Error(
            "A working location and nonempty command are required"
          )
        if (args.command.includes("\0")) throw new Error("Invalid command")
        if (args.kept && (!sources.bridge || !permitted(await api.agent(ctx))))
          throw forbidden(
            "Kept jobs require native terminal support, a profile allowing jobs and terminal open, read and close"
          )
        const kept = args.kept
          ? {
              terminal: `sj-${uuidv7()}` as NonNullable<JobRow["terminal"]>,
              deadline: api.now() + (args.timeout ?? 1800) * 1000,
            }
          : undefined
        const id = await api.commit(async (tx) => {
          const jobs = await tx.doc(Jobs, api.conversationId)
          if (jobs.rows.filter(active).length >= 8)
            throw new Error("Eight jobs already running")
          if (jobs.rows.length >= 38)
            jobs.rows.splice(
              jobs.rows.findIndex((row) => !active(row)),
              1
            )
          const id = await tx.createTask(
            task,
            {
              command: args.command,
              location,
              notify: args.notify_on_exit ?? true,
              ...(kept ? { kept } : {}),
              timeout: args.timeout ?? 1800,
            },
            {
              conversationId: api.conversationId,
              ownership: { kind: "conversation" },
              background: true,
            }
          )
          jobs.rows.push({
            id,
            machine: location.machine,
            notify: args.notify_on_exit ?? true,
            ...(kept ? { terminal: kept.terminal } : {}),
            name: args.name?.trim() || "command",
            startedAt: api.now(),
            status: "queued",
            tail: "",
          })
          return id
        }, ctx)
        return output(
          `Job ${id} queued${kept ? ` · Terminals: Smith job ${kept.terminal.slice(-8)}` : ""}`
        )
      },
    }),
    defineTool({
      ...direct,
      name: "job_list",
      description:
        "List background commands of this conversation, with status and exit codes.",
      parameters: obj({}),
      replay: "safe",
      async execute(_, api, ctx) {
        await check(api, ctx)
        const jobs = await api.snapshot(Jobs, api.conversationId, ctx)
        return output(jobs?.rows.map(describe).join("\n") || "No jobs")
      },
    }),
    defineTool({
      ...direct,
      name: "job_output",
      description:
        "Read one job status and recent stdout/stderr (up to 60 lines and 1024 characters).",
      parameters: byId,
      replay: "safe",
      async execute({ id }, api, ctx) {
        await check(api, ctx)
        const row = (
          await api.snapshot(Jobs, api.conversationId, ctx)
        )?.rows.find((j) => j.id === id)
        if (!row) throw new Error("Unknown job")
        if (row.terminal && !permitted(await api.agent(ctx)))
          throw forbidden("Kept job output requires terminal access")
        return output(`${describe(row)}\n${live.get(row.id) ?? row.tail}`)
      },
    }),
    defineTool({
      ...direct,
      name: "job_stop",
      description:
        "Request cancellation of a running background command in this conversation.",
      parameters: byId,
      replay: "unsafe",
      async execute({ id }, api, ctx) {
        const open = await check(api, ctx)
        const row = (
          await api.snapshot(Jobs, api.conversationId, ctx)
        )?.rows.find((j) => j.id === id)
        if (!row) throw new Error("Unknown job")
        if (!active(row)) return output(describe(row))
        if (row.terminal && !permitted(await api.agent(ctx)))
          throw forbidden("Stopping a kept job requires terminal access")
        await open.durable.abortTask(row.id, ctx)
        return output(`Stop requested for job ${id}`)
      },
    }),
  ]
  return { tasks: [task], tools }
}

export function serveJobs(host: FacetHost<PiRoamPrincipal>) {
  const live = new Map<TaskId, string>()
  serveJobWorker(host, live)
  host.serve(
    JobActivity,
    ({ session, conversation }, _principal, _admitted, self) => {
      const harness = self.registry(SessionHarness),
        runtime = self.registry(WorkerRuntime)
      return {
        count: async (_, ctx) => {
          const open = await until(harness, (v) => v !== undefined, ctx)
          if (!open || open.closing || session !== runtime.value.session)
            throw changed()
          const doc = await open.durable.snapshot(
            Jobs,
            conversationId(conversation),
            ctx
          )
          return (
            doc?.rows.filter((job) => active(job) && job.notify !== false)
              .length ?? 0
          )
        },
      }
    },
    {
      admit: (_, principal) =>
        constant(
          principal.kind === "server" ? allow({}) : deny("Jobs: server only")
        ),
    }
  )
  contribute(host, smith.id("job-tools"), (self) => {
    const held = self.registry(HeldThings),
      harness = self.registry(SessionHarness)
    const part = jobPart(
      {
        open: () => harness.value,
        bridge: nativeBridge(
          self.registry(WorkerRuntime).value.session,
          () =>
            coding(held.value)?.disabled.value.includes("bash") === false &&
            terminalEnabled(held.value)
        ),
        enabled: () =>
          coding(held.value)?.disabled.value.includes("bash") === false,
      },
      live
    )
    // Add an interface-wide part, never replace pi.tools' coding kind part.
    thingHarness(self, AgentTools, () => {
      const use = coding(held.value)
      if (!use) return { tasks: part.tasks }
      return {
        tasks: part.tasks,
        tools: use.disabled.value.includes("bash") ? [] : part.tools,
        again: againWhen([use.disabled], (off) => off.includes("bash")),
      }
    })
  })
}

const changed = () =>
  forbidden(
    "Jobs: conversation, machine or job changed. Refresh and try again."
  )
// Job IDs are Durable task IDs. Never turn an arbitrary number received from
// the page into a task handle. Resolve it through this conversation's rows,
// and verify the immutable launch target on the actual task before stopping.
export async function paneJobs(
  open: OpenHarness,
  scope: Scope,
  live: ReadonlyMap<TaskId, string>,
  current: () => boolean,
  ctx: Context,
  stop?: StopRequest
) {
  const owner = conversationId(scope.conversation)
  const check = () => {
    ctx.abortSignal?.throwIfAborted()
    if (open.closing || !current() || !Number.isSafeInteger(owner))
      throw changed()
  }
  check()
  const here = await open.location(scope.conversation, ctx)
  if (here?.machine !== scope.machine) throw changed()
  const doc = await open.durable.snapshot(Jobs, owner, ctx)
  const rows: JobRow[] = []
  for (const job of doc?.rows ?? []) {
    if (stop && job.id !== stop.id) continue
    if (job.machine !== undefined && job.machine !== scope.machine) continue
    // Older rows did not store the machine. Even terminal tasks retain input.
    if (stop || job.machine === undefined) {
      const task = await open.durable.getTask(job.id, ctx)
      if (
        !task ||
        task.kind !== smith.id("job") ||
        task.conversationId !== owner ||
        !task.background ||
        (task.input as Input)?.location?.machine !== scope.machine
      )
        continue
      if (stop) {
        if (
          stop.confirmed !== true ||
          stop.startedAt !== job.startedAt ||
          !active(job) ||
          task.state.status === "terminal" ||
          task.abortRequested
        )
          throw changed()
        check()
        await open.durable.abortTask(job.id, ctx)
        return []
      }
    }
    rows.push({
      id: job.id,
      name: job.name,
      ...(job.terminal ? { terminal: job.terminal } : {}),
      startedAt: job.startedAt,
      status: job.status,
      tail: live.get(job.id) ?? job.tail,
      ...(job.exitCode !== undefined ? { exitCode: job.exitCode } : {}),
      ...(job.endedAt !== undefined ? { endedAt: job.endedAt } : {}),
    })
  }
  check()
  if (stop) throw changed()
  return rows.reverse()
}

function serveJobWorker(
  host: FacetHost<PiRoamPrincipal>,
  live: ReadonlyMap<TaskId, string>
) {
  host.serve(
    JobWorker,
    (scope, _principal, _admitted, self) => {
      const harness = self.registry(SessionHarness),
        settings = self.registry(SessionSettings),
        runtime = self.registry(WorkerRuntime)
      async function run(ctx: Context, stop?: StopRequest) {
        const open = await until(harness, (v) => v !== undefined, ctx)
        const known = await until(settings, (v) => v !== undefined, ctx)
        if (
          !open ||
          !known?.known ||
          known.ended ||
          runtime.value.session !== scope.session
        )
          throw changed()
        if (
          known.main !== scope.conversation &&
          !known.conversations.has(scope.conversation)
        )
          throw changed()
        return paneJobs(
          open,
          scope,
          live,
          () => settings.value === known && harness.value === open,
          ctx,
          stop
        )
      }
      return {
        list: (_, ctx) => run(ctx),
        stop: async (args, ctx) => {
          await run(ctx, args)
          return null
        },
      }
    },
    {
      admit: (_, principal) =>
        constant(
          principal.kind === "server" ? allow({}) : deny("Jobs: server only")
        ),
    }
  )
}
