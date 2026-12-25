import {
  allow,
  constant,
  contribute,
  type Context,
  deny,
  type FacetHost,
  forbidden,
  lit,
  type PiRoamPrincipal,
  until,
} from "@earendil-works/pi-roam/v1"
import {
  conversationId,
  conversationKey,
  inputDraft,
  type ConversationKey,
} from "@earendil-works/pi-roam/v1/harness"
import {
  type ConversationId,
  defineDoc,
  defineExtension,
  defineSignal,
  defineTask,
  type TaskId,
  type Tx,
  WorkerRuntime,
} from "@earendil-works/pi-roam/v1/worker"
import {
  defineTool,
  HarnessPlugins,
  HeldThings,
  SessionHarness,
  SessionSettings,
} from "@earendil-works/pi-roam/v1/worker/harness"
import { smith } from "../plugin.ts"
import { Gate } from "../profiles/worker.ts"
import {
  type Cancel,
  horizon,
  pendingLimit,
  rowLimit,
  TimerActivity,
  type TimerRow,
  TimerWorker,
} from "./contract.ts"
import { parse, Schedule } from "./schedule.ts"

type Row = TimerRow & { id: TaskId; call: string }
export const Timers = defineDoc<{ rows: Row[] }>({
  kind: smith.id("timers"),
  version: 1,
  scope: "conversation",
  history: "latest",
  fork: "initial",
  initial: () => ({ rows: [] }),
  checkpointWhen: () => true,
})
const kind = smith.id("timer")
const cancelled = defineSignal({
  name: smith.id("timer-cancel"),
  version: 1,
  schema: lit(true),
})
const pending = (row: TimerRow) => row.status === "pending"
const denied = () =>
  forbidden(
    "Timer unavailable. Check the current main conversation, profile and timer status."
  )
const output = (text: string) => ({ output: [{ type: "text" as const, text }] })
function end(row: TimerRow, status: "done" | "cancelled" | "skipped") {
  row.status = status
  delete row.nextAt
}

// The row is authoritative. Signal the *current* sleep in the same commit;
// a deadline may already have expired this key while its fire is still queued.
export async function cancelTimer(
  tx: Tx,
  owner: ConversationId,
  id: number,
  current: () => boolean,
  confirmed?: Cancel
) {
  const row = (await tx.doc(Timers, owner)).rows.find((r) => r.id === id)
  if (
    !row ||
    !pending(row) ||
    (confirmed &&
      (!confirmed.confirmed ||
        confirmed.createdAt !== row.createdAt ||
        confirmed.id !== id))
  )
    throw denied()
  const task = await tx.task(row.id)
  if (
    !task ||
    task.kind !== kind ||
    task.conversationId !== owner ||
    !task.background ||
    task.abortRequested ||
    task.state.status === "terminal" ||
    (task.input as { createdAt?: number })?.createdAt !== row.createdAt
  )
    throw denied()
  const result = await tx.signal(row.id, cancelled, String(row.runs), true)
  if ((result !== "delivered" && result !== "closed") || !current())
    throw denied()
  end(row, "cancelled")
}

export function main(
  settings: SessionSettings | null | undefined,
  key: ConversationKey
) {
  return (
    !!settings?.known &&
    !settings.ended &&
    settings.main === key &&
    !settings.conversations.get(key)?.archived
  )
}
type Access = {
  current: (key: ConversationKey) => boolean
  full: (ctx: Context) => Promise<boolean>
}
const complete = {
  status: "terminal",
  outcome: { status: "completed", result: null },
} as const
const sleep = (until: number, runs: number) => ({
  status: "sleeping" as const,
  until,
  signals: [cancelled.key(String(runs))],
  checkpoint: { phase: "fire" as const, runs },
})

export function timerPart(access: Access) {
  const task = defineTask<
    { createdAt: number },
    { phase: "fire"; runs: number },
    null
  >({
    name: kind,
    version: 1,
    initial: () => ({ phase: "fire", runs: 0 }),
    phases: {
      async fire(_, runtime, ctx) {
        const { conversationId: id, taskId } = runtime
        const key = conversationKey(id)
        const owner = await runtime.conversation(id, ctx)
        let allowed = false
        try {
          allowed =
            !!owner &&
            access.current(key) &&
            (await access.full(ctx)) &&
            (await runtime.agent(ctx)).tools.some((t) => t.name === "schedule")
        } catch {
          ctx.abortSignal?.throwIfAborted()
        }
        // A main change while admit awaits must roll back the submission,
        // not strand a terminal task with a still-pending row.
        const invalidated = denied()
        try {
          await runtime.commit(async (tx, active) => {
            const row = (await tx.doc(Timers, id)).rows.find(
              (r) => r.id === taskId
            )
            if (!row || !pending(row)) return complete
            const now = runtime.now()
            if (
              !owner ||
              !allowed ||
              !access.current(key) ||
              row.createdAt !== active.input.createdAt ||
              row.runs !== active.state.checkpoint.runs ||
              row.nextAt === undefined ||
              now > Math.max(row.createdAt + horizon, row.nextAt + 60000)
            ) {
              end(row, "skipped")
              return complete
            }
            if (now < row.nextAt) return sleep(row.nextAt, row.runs)
            // Admit and advance in one Durable transaction. Lost responses and restart
            // cannot dispatch twice. Never replay missed intervals in a burst.
            const run = row.runs + 1
            const text = `[Timer ${taskId}${row.everyMs ? `, run ${run}/${row.maxRuns}` : ""}] ${row.message}`
            await owner.admit(tx, {
              ...inputDraft(
                { kind: "plugin", plugin: smith.name, name: "Timers" },
                text,
                []
              ),
              whenBusy: "followUp",
              onAbort: "withdraw",
            })
            if (!access.current(key)) throw invalidated
            row.runs = run
            if (
              row.everyMs &&
              run < row.maxRuns &&
              now + row.everyMs <= row.createdAt + horizon
            ) {
              row.nextAt = now + row.everyMs
              return sleep(row.nextAt, run)
            }
            end(row, "done")
            return complete
          }, ctx)
        } catch (error) {
          if (error !== invalidated) throw error
          await runtime.commit(async (tx) => {
            const row = (await tx.doc(Timers, id)).rows.find(
              (r) => r.id === taskId
            )
            if (row && pending(row)) end(row, "skipped")
            return complete
          }, ctx)
        }
      },
    },
    async abort(_, runtime, ctx) {
      await runtime.commit(async (tx) => {
        const row = (await tx.doc(Timers, runtime.conversationId)).rows.find(
          (r) => r.id === runtime.taskId
        )
        if (row && pending(row)) end(row, "cancelled")
        return { status: "terminal", outcome: { status: "aborted" } }
      }, ctx)
    },
  })
  const tool = defineTool({
    name: "schedule",
    direct: true,
    scope: "main",
    callers: ["model"],
    executionMode: "sequential",
    replay: "unsafe",
    description:
      "Schedule a message to yourself on the current main conversation. Only on request. create (default): message, optional label, and exactly one of in (e.g. 1h30m), at (ISO time with zone or epoch ms string), every (at least 10s; requires max_runs 1–20). 1s to 30d ahead including repeats. Survives restarts; skips missed repeats. No cron. End your turn after scheduling. list shows timer IDs; cancel requires numeric id. Never put secrets in a reminder.",
    parameters: Schedule,
    async execute(args, api, ctx) {
      const key = conversationKey(api.conversationId),
        current = () => access.current(key)
      if (!current() || !(await access.full(ctx)) || !current()) throw denied()
      const request = parse(args, api.now())
      if (request.action === "list") {
        const rows =
          (await api.snapshot(Timers, api.conversationId, ctx))?.rows ?? []
        if (!current()) throw denied()
        return output(
          rows
            .map(
              (r) =>
                `${r.id} ${r.label}: ${r.status} ${r.runs}/${r.maxRuns}${r.nextAt ? ` next ${new Date(r.nextAt).toISOString()}` : ""}`
            )
            .join("\n") || "No timers."
        )
      }
      if (request.action === "cancel") {
        await api.commit(
          (tx) => cancelTimer(tx, api.conversationId, request.id, current),
          ctx
        )
        return output(
          `Cancelled timer ${request.id}. Already delivered messages remain.`
        )
      }
      const result = await api.commit(async (tx) => {
        const { rows } = await tx.doc(Timers, api.conversationId)
        if (!current()) throw denied()
        const existing = rows.find((r) => r.call === api.callId)
        if (existing)
          return `Timer ${existing.id} already recorded: ${existing.status}.`
        if (rows.filter(pending).length >= pendingLimit)
          throw new Error("Eight timers already pending. Cancel one first.")
        if (rows.length >= rowLimit)
          rows.splice(
            rows.findIndex((r) => !pending(r)),
            1
          )
        const id = await tx.createTask(
          task,
          { createdAt: request.row.createdAt },
          {
            conversationId: api.conversationId,
            ownership: { kind: "conversation" },
            background: true,
          }
        )
        if (!current()) throw denied()
        rows.push({ ...request.row, id, call: api.callId })
        return `Timer ${id} scheduled for ${new Date(request.row.nextAt!).toISOString()}. End your turn; the message starts a follow-up.`
      }, ctx)
      return output(result)
    },
  })
  return { tasks: [task], tools: [tool] }
}

const admit = (_: unknown, principal: PiRoamPrincipal) =>
  constant(
    principal.kind === "server" ? allow({}) : deny("Timers: server only")
  )
export function serveTimers(host: FacetHost<PiRoamPrincipal>) {
  contribute(host, smith.id("timer-tools"), (self) => {
    const gate = self.get(Gate, {}),
      settings = self.registry(SessionSettings),
      held = self.registry(HeldThings),
      harness = self.registry(SessionHarness)
    const part = timerPart({
      current: (key) => {
        const now = held.value,
          open = harness.value
        return (
          !!open &&
          !open.closing &&
          main(settings.value, key) &&
          now?.here.state.value.kind === "live" &&
          now.agent.state.value.kind === "live" &&
          now.agent.main.value === key
        )
      },
      full: async (ctx) => (await gate.inspect({}, ctx)).name === "full",
    })
    self.contribute(HarnessPlugins, [
      defineExtension({ name: smith.id("schedule"), ...part }),
    ])
  })
  host.serve(
    TimerActivity,
    ({ session, conversation }, _p, _a, self) => {
      const harness = self.registry(SessionHarness),
        settings = self.registry(SessionSettings),
        runtime = self.registry(WorkerRuntime)
      return {
        count: async (_, ctx) => {
          const open = await until(harness, (v) => v !== undefined, ctx)
          const known = await until(settings, (v) => v !== undefined, ctx)
          if (!open || open.closing || runtime.value.session !== session)
            throw denied()
          if (!main(known, conversation)) return 0
          const doc = await open.durable.snapshot(
            Timers,
            conversationId(conversation),
            ctx
          )
          if (
            open.closing ||
            harness.value !== open ||
            !main(settings.value, conversation)
          )
            throw denied()
          return doc?.rows.filter(pending).length ?? 0
        },
      }
    },
    { admit }
  )
  host.serve(
    TimerWorker,
    ({ session, conversation }, _p, _a, self) => {
      const harness = self.registry(SessionHarness),
        settings = self.registry(SessionSettings),
        runtime = self.registry(WorkerRuntime)
      const id = conversationId(conversation)
      async function ready(ctx: Context) {
        const open = await until(harness, (v) => v !== undefined, ctx)
        await until(settings, (v) => v !== undefined, ctx)
        const current = () =>
          !ctx.abortSignal?.aborted &&
          Number.isSafeInteger(id) &&
          id > 0 &&
          String(id) === conversation &&
          !!open &&
          !open.closing &&
          harness.value === open &&
          runtime.value.session === session &&
          main(settings.value, conversation)
        if (!open || !current()) throw denied()
        return { open, current }
      }
      return {
        list: async (_, ctx) => {
          const { open, current } = await ready(ctx)
          const rows =
            (await open.durable.snapshot(Timers, id, ctx))?.rows ?? []
          if (!current()) throw denied()
          return rows.map(({ call: _, ...row }) => row)
        },
        cancel: async (args, ctx) => {
          const { open, current } = await ready(ctx)
          await open.durable.commit(
            (tx) => cancelTimer(tx, id, args.id, current, args),
            ctx
          )
          return null
        },
      }
    },
    { admit }
  )
}
