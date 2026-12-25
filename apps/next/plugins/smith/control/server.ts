import { TimerActivity } from "../timers/contract.ts"
import { answerText, controlQuestion, questionId } from "./questions.ts"
import { JobActivity } from "../jobs/contract.ts"
import { transcriptOptions, readTranscript } from "./transcript.ts"
import { selection } from "../profiles/selection.ts"
import { Profile, ProfileChoice } from "../profiles/contract.ts"
import { isAbsolute } from "node:path"
import {
  QUERY_MAX,
  bool,
  checkValue,
  contribute,
  type Ctx,
  type FacetHost,
  type JsonValue,
  lit,
  NO_TIME,
  oneOf,
  obj,
  opt,
  PI_WORKSPACE,
  type PiRoamPrincipal,
  SelectionList,
  sessionOf,
  type Static,
  str,
  TypedPath,
  union,
  until,
  uuidv7,
  Workspace,
  type WorkspaceId,
  withTicks,
} from "@earendil-works/pi-roam/v1"
import { Project } from "@earendil-works/pi-roam/v1/coding"
import {
  MachineId,
  Machines,
  ThisDevice,
} from "@earendil-works/pi-roam/v1/environments"
import {
  AssistantEntry,
  type ConversationView,
  InboxDoc,
  type InboxState,
  LiveDoc,
  type LiveState,
  OneThing,
  People,
  ServerCommands,
  ServerRuntime,
  Things,
  serveSelections,
} from "@earendil-works/pi-roam/v1/server"
import {
  AgentConversation,
  ROOT_MAIN,
  SAID_MAX,
  type SessionSummary,
  SessionWorkspace,
} from "@earendil-works/pi-roam/v1/sessions"
import {
  type ModelChoice,
  ConversationKey,
} from "@earendil-works/pi-roam/v1/harness"
import { SessionSearch } from "@earendil-works/pi-roam/v1/search"
import { SessionModels } from "@earendil-works/pi-roam/v1/providers"
import { nearestDefaults } from "@earendil-works/pi-roam/v1/server/sessions"
import { limitsAt } from "../limits/server.ts"
import { smith } from "../plugin.ts"

const id = str<WorkspaceId>({ min: 1, max: 200, pattern: "^[a-zA-Z0-9_-]+$" })
const message = str({ min: 1, max: SAID_MAX })
const Request = union([
  obj({ action: lit("machines"), workspace: opt(id) }),
  obj({ action: lit("projects"), workspace: opt(id) }),
  obj({ action: lit("sessions"), workspace: opt(id) }),
  // Which private files the command line copies into a worktree it makes.
  obj({ action: lit("worktree-files"), workspace: opt(id) }),
  obj({ action: lit("search"), query: str({ min: 1, max: QUERY_MAX }) }),
  obj({
    action: lit("read"),
    session: id,
    conversation: opt(ConversationKey),
    ...transcriptOptions,
  }),
  obj({ action: lit("show"), session: id }),
  obj({ action: lit("answer"), session: id, questionId, text: answerText }),
  obj({ action: lit("stop"), session: id }),
  obj({ action: lit("send"), session: id, message, steer: opt(bool()) }),
  obj({
    action: lit("new"),
    workspace: opt(id),
    folder: opt(TypedPath),
    machine: opt(MachineId),
    profile: opt(ProfileChoice),
    model: opt(str({ min: 3, max: 1024, pattern: "^[^/]+/.+$" })),
    message,
  }),
])
type Request = Static<typeof Request>

const projects = smith.selection("control-projects", {
  kinds: [Project],
  depth: "below",
  sort: [],
})
const sessions = smith.selection("control-sessions", {
  kinds: [SessionWorkspace],
  depth: "below",
  sort: [],
})

// Only the local OS owner's command channel. Never expose this as a page or HTTP
// method. Workspace and session access always run as that person.
export function serveControl(host: FacetHost<PiRoamPrincipal>) {
  serveSelections(host, [projects, sessions])
  contribute(host, smith.id("control-command"), (self) => {
    const runtime = self.registry(ServerRuntime)
    const things = self.get(Things, {})
    const people = self.get(People, {})
    const device = self.get(OneThing, { kind: ThisDevice.name })
    self.contribute(ServerCommands, {
      name: "smith-control",
      async run(context, args) {
        if (checkValue(Request, args) !== undefined)
          throw new Error("Invalid smith-control request")
        const request = args as Request
        if (
          "message" in request &&
          (!request.message.trim() || request.message.length > SAID_MAX)
        )
          throw new Error("Invalid message")
        if (
          request.action === "new" &&
          request.folder !== undefined &&
          (!isAbsolute(request.folder) || request.folder.includes("\0"))
        )
          throw new Error("Expected an absolute local folder")
        let created: WorkspaceId | undefined
        try {
          const { person, name } = await people.owner({}, context)
          return await runtime.value.host.root(
            async (ctx): Promise<JsonValue> => {
              if (
                request.action === "machines" ||
                (request.action === "new" && request.machine)
              ) {
                const pool = await ctx.get(Machines, {
                  workspace:
                    request.workspace ?? (await things.pi({}, context)),
                })
                const watch = await pool.machines.watch(ctx)
                try {
                  const rows = watch.value.rows
                  if (request.action === "machines")
                    return {
                      machines: rows.map((row) => ({
                        id: row.machine,
                        name: row.name,
                        access: row.access,
                        status: row.status,
                        agentsWork: row.agentsWork,
                      })),
                    }
                  if (
                    request.profile ||
                    !request.folder ||
                    !rows.some(
                      (row) =>
                        row.machine === request.machine &&
                        row.access === "use" &&
                        row.agentsWork &&
                        row.status === "ready"
                    )
                  )
                    throw new Error("Machine unavailable")
                } finally {
                  await watch.stop()
                }
              }
              if (request.action === "worktree-files") {
                const workspace =
                  request.workspace ?? (await things.pi({}, context))
                // The person has to reach the place. Its limits are the server's.
                await ctx.get(Workspace, { workspace })
                const { copy } = await runtime.value.host.root(
                  (root) => limitsAt(workspace, root),
                  context
                )
                return { copy }
              }
              if (request.action === "search") {
                const index = await ctx.get(SessionSearch, {})
                const hits = await index.search(
                  { query: request.query, limit: 50 },
                  ctx
                )
                return {
                  hits: hits.map(
                    ({
                      session,
                      conversation,
                      entry,
                      role,
                      messageAt,
                      snippet,
                      place,
                    }) => ({
                      session,
                      conversation,
                      entry,
                      role,
                      messageAt,
                      snippet,
                      title: place.title,
                      ...(String(place.placement.kind) === "archived"
                        ? { archived: true }
                        : {}),
                    })
                  ),
                }
              }
              if (
                request.action === "projects" ||
                request.action === "sessions"
              )
                return list(ctx, request)
              let session: WorkspaceId
              if (request.action === "new") {
                const place = withTicks(
                  await ctx.get(Workspace, {
                    workspace: request.workspace ?? PI_WORKSPACE,
                  }),
                  "make"
                )
                if (!place) throw new Error("Make unavailable")
                // Only after the owner has Make: ask for models offered to a new
                // session here. The owner’s make checks the choice again at commit.
                const model = await runtime.value.host.root(
                  (server) =>
                    startModel(
                      server,
                      place.info.value.workspace,
                      request.model
                    ),
                  ctx
                )
                if (!model) throw new ModelUnavailable()
                const location =
                  request.folder === undefined
                    ? undefined
                    : {
                        kind: "folder",
                        location: {
                          machine:
                            request.machine ??
                            (device.thing.value as MachineId),
                          folder: request.folder,
                        },
                      }
                const choice = request.profile
                  ? selection(runtime.value.dataDir, request.profile)
                  : undefined
                const made = await place.makeWorkspace(
                  {
                    kind: SessionWorkspace.name,
                    name: "New session",
                    input: {
                      nameFromFirstMessage: true,
                      ...(request.profile ? { shared: false } : {}),
                      model,
                      ...(location ? { location } : {}),
                    },
                  },
                  ctx
                )
                created = session = made.workspace
                if (choice) {
                  if (!location)
                    throw new Error("Profile requires local folder")
                  await runtime.value.host.root(async (server) => {
                    const policy = await server.get(Profile, {
                      session: sessionOf(made.workspace),
                    })
                    await policy.bind(
                      { ...choice, ...location.location },
                      server
                    )
                  }, ctx)
                }
              } else session = request.session
              return act(ctx, session, request, runtime.value)
            },
            context,
            { principal: { kind: "person", person, name } }
          )
        } catch (error) {
          if (error instanceof ModelUnavailable)
            throw new Error(
              "No matching model. Configure a provider or choose a unique provider/id."
            )
          // No internal exception text, input or credentials cross the CLI boundary.
          if (created)
            throw new Error(
              `Created session ${created}, but delivery was not confirmed. Check it before retrying.`
            )
          if (request.action === "answer")
            throw new Error(
              "Answer not confirmed. Check the open question, allowed options and access before retrying."
            )
          if (
            request.action === "show" ||
            request.action === "stop" ||
            request.action === "read"
          )
            throw new Error(
              `Cannot ${request.action} session. Check the session and access.`
            )
          if (request.action === "send")
            throw new Error(
              "Delivery not confirmed. Check the session and send access before retrying."
            )
          if (request.action === "new")
            throw new Error(
              "Could not confirm session creation. Check the workspace, folder and permissions."
            )
          throw new Error(
            `Cannot list ${request.action}. Check the workspace and access.`
          )
        }
      },
    })
  })
}

async function list(
  ctx: Ctx<PiRoamPrincipal>,
  request: Extract<Request, { action: "projects" | "sessions" }>
): Promise<JsonValue> {
  const selection = request.action === "projects" ? projects : sessions
  const page = await ctx.get(SelectionList, {
    selection: selection.name,
    workspace: request.workspace ?? PI_WORKSPACE,
    screen: uuidv7(),
  })
  const follow = await page.list.watch(ctx)
  follow.start(async () => {})
  try {
    while (page.list.value.moreAfter) await page.more(ctx)
    const items = page.list.value.rows.map(
      ({ row, name, parent, touchedAt, attention, summary }) => {
        const base = { id: row, name, parent, touchedAt }
        return request.action === "projects"
          ? base
          : {
              ...base,
              attention,
              run: (summary as SessionSummary | null)?.run ?? "idle",
            }
      }
    )
    return { [request.action]: items }
  } finally {
    await follow.stop()
  }
}

async function act(
  ctx: Ctx<PiRoamPrincipal>,
  workspace: WorkspaceId,
  request: Exclude<
    Request,
    { action: "projects" | "sessions" | "search" | "machines" }
  >,
  runtime: ServerRuntime
): Promise<JsonValue> {
  const place = await ctx.get(Workspace, { workspace })
  if (
    !place.info.value.present ||
    place.info.value.kind !== SessionWorkspace.name ||
    !place.activity
  )
    throw new Error("Session unavailable")
  // Follow the actual main conversation, which may have changed since creation.
  const activity = await place.activity.watch(ctx)
  await activity.stop()
  const summary = activity.value.summary as SessionSummary | null
  const conversation =
    (request.action === "read" ? request.conversation : undefined) ??
    summary?.main ??
    ROOT_MAIN
  const ref = await ctx.get(AgentConversation, {
    session: sessionOf(workspace),
    conversation,
  })
  if (request.action === "send" || request.action === "new") {
    const target = withTicks(ref, "send")
    if (!target) throw new Error("Send unavailable")
    await target.submit(
      {
        parts: [request.message],
        whenBusy:
          request.action === "send" && request.steer ? "steer" : "followUp",
        requestId: uuidv7(),
      },
      ctx
    )
    return {
      session: workspace,
      sent: true,
      before: summary?.answeredAt ?? NO_TIME,
    }
  }
  // A single committed view, read as the person. The session list's summary
  // can lag a submission; never use that summary to decide a wait is over.
  const read = withTicks(ref, "read")
  const view = read?.view.value as ConversationView | null | undefined
  if (!view) throw new Error("Conversation unavailable")
  const live = view.docs[LiveDoc.definition.kind] as LiveState | undefined
  if (request.action === "stop") {
    const stop = withTicks(ref, "stop")
    if (!stop) throw new Error("Stop unavailable")
    const stopped = live?.run !== undefined
    if (stopped) await stop.abort(ctx)
    return { session: workspace, stopped }
  }
  const info = {
    id: workspace,
    name: place.info.value.name,
    answeredAt: summary?.answeredAt ?? NO_TIME,
  }
  const scope = { session: sessionOf(workspace), conversation }
  if (request.action === "answer") {
    const accepted = await controlQuestion(ctx, ref, scope, request)
    if (!accepted || !("answered" in accepted))
      throw new Error("Answer not confirmed")
    return {
      session: workspace,
      questionId: request.questionId,
      answered: true,
      before: info.answeredAt,
    }
  }
  const open =
    conversation === (summary?.main ?? ROOT_MAIN)
      ? await controlQuestion(ctx, ref, scope)
      : undefined
  const pending =
    open && "prompt" in open ? { needsInput: true, question: open } : undefined
  if (request.action === "read") {
    const rows = await readTranscript(ctx, ref, request)
    return {
      ...info,
      conversation,
      run: live?.run ? "busy" : live?.runFailure ? "failed" : "idle",
      ...rows,
      ...pending,
    }
  }
  const inbox = view.docs[InboxDoc.definition.kind] as InboxState | undefined
  if (live?.run || inbox?.items.some((item) => item.mode !== "write"))
    return { ...info, run: "busy", ...pending }
  if (live?.runFailure) {
    const error = live.runFailure.reason
    return { ...info, run: error === "aborted" ? "stopped" : "failed", error }
  }
  const [active, scheduled] = await runtime.host.root(
    async (root) =>
      Promise.all([
        root.get(JobActivity, scope).then((port) => port.count({}, root)),
        root.get(TimerActivity, scope).then((port) => port.count({}, root)),
      ]),
    ctx
  )
  if (!withTicks(ref, "read") || ref.state.value.kind !== "live")
    throw new Error("Read unavailable")
  if (read?.view.value !== view) return { ...info, run: "busy" }
  if (active || scheduled)
    return {
      ...info,
      run: "waiting",
      ...(active ? { jobs: active } : {}),
      ...(scheduled ? { timers: scheduled } : {}),
    }
  return { ...info, run: "idle", ...latestAnswer(view) }
}

// Never search past a more recent model message or context reset. Only final
// text is CLI output: no thinking, tool input/results or transcript metadata.
function latestAnswer(view: ConversationView) {
  const last = view.entries.findLast(
    (entry) => entry.head !== undefined || entry.model?.length
  )
  if (!last || !AssistantEntry.is(last)) return
  const message = last.model?.[0]
  if (message?.role !== "assistant" || message.stopReason !== "stop") return
  const answer = message.content
    .flatMap((part) => (part.type === "text" ? [part.text] : []))
    .join("")
  if (answer.trim()) return { answer, answeredAt: message.timestamp }
}

class ModelUnavailable extends Error {}

// Match Coding's composer: a configured default wins. Otherwise use the
// first model from the nearest provider (SessionModels lists nearest last).
export async function startModel(
  ctx: Ctx<PiRoamPrincipal>,
  workspace: WorkspaceId,
  requested?: string
): Promise<ModelChoice | undefined> {
  if (requested === undefined) {
    const { model } = await nearestDefaults(workspace, ctx)
    if (model) return model
  }
  const offered = withTicks(
    await ctx.get(SessionModels, { workspace, agents: "new" }),
    "worker"
  )
  if (!offered) return
  await until(offered.complete, Boolean, ctx)
  const rows = await offered.list({}, ctx)
  if (requested === undefined) {
    const row = rows.findLast((row) => row.models.length > 0)
    return (
      row && {
        provider: row.provider,
        model: row.models[0]!.model,
        thinking: "medium",
      }
    )
  }
  // Match the whole suffix, including model IDs containing further slashes.
  const matches: ModelChoice[] = []
  for (const { provider, name, providerName, models } of rows) {
    for (const { model } of models) {
      if (requested === `${provider}/${model}`)
        return { provider, model, thinking: "medium" }
      if (
        [name, providerName].some((alias) => requested === `${alias}/${model}`)
      )
        matches.push({ provider, model, thinking: "medium" })
    }
  }
  return matches.length === 1 ? matches[0] : undefined
}
