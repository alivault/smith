import { ProjectOrder } from "../rail/order.ts"
import { createReadStream } from "node:fs"
import { join } from "node:path"
import { DatabaseSync } from "node:sqlite"
import { setTimeout as delay } from "node:timers/promises"
import {
  arr,
  bool,
  checkValue,
  contribute,
  type Ctx,
  type EpochMs,
  type FacetHost,
  int,
  type JsonValue,
  lit,
  MyMarks,
  obj,
  opt,
  PI_WORKSPACE,
  type PiRoamPrincipal,
  sessionOf,
  type Static,
  str,
  TypedPath,
  union,
  until,
  withTicks,
  Workspace,
  type WorkspaceId,
} from "@earendil-works/pi-roam/v1"
import { Project } from "@earendil-works/pi-roam/v1/coding"
import {
  type MachineId,
  ThisDevice,
} from "@earendil-works/pi-roam/v1/environments"
import {
  type InputAuthor,
  inputDraft,
  type ModelChoice,
} from "@earendil-works/pi-roam/v1/harness"
import { SessionModels } from "@earendil-works/pi-roam/v1/providers"
import {
  OneThing,
  People,
  ServerCommands,
  ServerRuntime,
  Things,
} from "@earendil-works/pi-roam/v1/server"
import { nearestDefaults } from "@earendil-works/pi-roam/v1/server/sessions"
import { ReadAt, SessionWorkspace } from "@earendil-works/pi-roam/v1/sessions"
import { startModel } from "../control/server.ts"
import { BranchWorker } from "../branches/contract.ts"
import { smith } from "../plugin.ts"
import { NewItems, Todos } from "../todos/contract.ts"

const id = str<WorkspaceId>({ min: 1, max: 200, pattern: "^[a-zA-Z0-9_-]+$" })
const Request = union([
  obj({ action: lit("order"), ids: arr(id, { max: 5000 }) }),
  // Which of these are still there: a removed one may be brought over again.
  obj({ action: lit("present"), workspaces: arr(id, { max: 5000 }) }),
  obj({
    action: lit("project"),
    folder: TypedPath,
    name: str({ min: 1, max: 100 }),
    lookupOnly: opt(bool()),
    known: arr(id, { max: 1000 }),
  }),
  obj({
    action: lit("agent"),
    workspace: id,
    // A file that the command line put into the import folder.
    file: str({ pattern: "^[0-9a-f-]{36}$" }),
    name: str({ min: 1, max: 100 }),
    folder: opt(TypedPath),
    model: opt(str({ max: 1024 })),
    thinking: opt(str({ max: 20 })),
    archived: bool(),
    // How many lines there are up to the last thing said or answered.
    turn: int({ min: 0 }),
    at: int({ min: 0 }),
    todos: NewItems,
  }),
])
type Request = Static<typeof Request>
type Call = Ctx<PiRoamPrincipal>
const pageBytes = 2_000_000

/** A line of the file: an entry, or something that was said to the agent. */
type Line = { id: number | string } & (
  | {
      kind: "said"
      said: string
      images: { type: "image"; mimeType: string; data: string }[]
      at: number
      own: boolean
    }
  | { kind: string; model?: unknown; data?: unknown; head?: unknown }
)

export function entryOf(line: Line, owner: InputAuthor) {
  if (!("said" in line)) return line
  const author: InputAuthor = line.own
    ? owner
    : { kind: "plugin", plugin: smith.name, name: "Smith" }
  const { content, entry } = inputDraft(author, line.said, [])
  return {
    id: line.id,
    kind: entry.kind,
    data: entry.data,
    model: [
      {
        role: "user",
        content: [...content, ...line.images],
        timestamp: line.at,
      },
    ],
  }
}

/** `node:readline` also ends a line at U+2028, which a message may hold. */
export async function* linesOf(chunks: AsyncIterable<string>) {
  let rest: string[] = []
  for await (const chunk of chunks) {
    const parts = chunk.split("\n")
    if (parts.length > 1) {
      yield rest.join("") + parts.shift()
      rest = []
      const last = parts.pop()!
      yield* parts
      rest.push(last)
    } else rest.push(chunk)
  }
  const last = rest.join("")
  if (last) yield last
}

/**
 * Search reads a conversation while its worker runs, and archiving stops the
 * worker. Without the index (another version, turned off) nothing is lost but
 * finding its text, so this only waits.
 */
async function indexed(file: string, session: string, head: number) {
  let db: DatabaseSync | undefined
  try {
    db = new DatabaseSync(file, { readOnly: true })
    const row = db.prepare(
      "SELECT max(through) AS through FROM cursors WHERE session = ?"
    )
    const end = performance.now() + 60_000
    while (performance.now() < end) {
      if (Number(row.get(session)?.through ?? 0) >= head) return
      await delay(50)
    }
  } catch {
    // As without it.
  } finally {
    db?.close()
  }
}

/** The same model here, whichever way it is signed in to, or the usual one. */
async function modelFor(
  workspace: WorkspaceId,
  wanted: string | undefined,
  thinking: string | undefined,
  ctx: Call
): Promise<ModelChoice | undefined> {
  const [provider, ...rest] = (wanted ?? "").split("/")
  const model = rest.join("/") as ModelChoice["model"]
  const offered = withTicks(
    await ctx.get(SessionModels, { workspace, agents: "new" }),
    "worker"
  )
  if (!offered) return
  await until(offered.complete, Boolean, ctx)
  const rows = await offered.list({}, ctx)
  const family = (name: string) => name.toLowerCase().split("-")[0]
  const found = rows.findLast(
    (row) =>
      row.models.some((each) => each.model === model) &&
      [row.name, row.providerName].some(
        (name) => family(name) === family(provider ?? "")
      )
  )
  const levels = ["off", "minimal", "low", "medium", "high", "xhigh", "max"]
  const choice = found
    ? { provider: found.provider, model }
    : await startModel(ctx, workspace)
  return (
    choice && {
      ...choice,
      thinking: (levels.includes(thinking ?? "")
        ? thinking
        : "medium") as ModelChoice["thinking"],
    }
  )
}

// Only the local OS owner's command channel, as smith-control. Workspaces are
// made, marked and archived as that person, never as the server.
export function serveImport(host: FacetHost<PiRoamPrincipal>) {
  contribute(host, smith.id("import-command"), (self) => {
    const runtime = self.registry(ServerRuntime)
    const people = self.get(People, {})
    const things = self.get(Things, {})
    const device = self.get(OneThing, { kind: ThisDevice.name })

    async function bring(
      request: Extract<Request, { action: "agent" }>,
      owner: Extract<InputAuthor, { kind: "person" }>,
      ctx: Call
    ): Promise<JsonValue> {
      const place = await ctx.get(Workspace, { workspace: request.workspace })
      const make = withTicks(place, "make")
      const move = withTicks(place, "move")
      if (!make || !move) throw new Error("Make unavailable")
      const model = await runtime.value.host.root(
        (root) =>
          modelFor(request.workspace, request.model, request.thinking, root),
        ctx
      )
      const { workspace } = await make.makeWorkspace(
        {
          kind: SessionWorkspace.name,
          name: request.name,
          input: {
            ...(model ? { model } : {}),
            ...(request.folder
              ? {
                  location: {
                    kind: "folder",
                    location: {
                      machine: device.thing.value as MachineId,
                      folder: request.folder,
                    },
                  },
                }
              : {}),
          },
        },
        ctx
      )
      const session = sessionOf(workspace)
      try {
        // Read already, before its answers arrive: no dot, sound or push.
        const marks = await ctx.get(MyMarks, {})
        await marks.set(
          {
            workspace,
            row: workspace,
            mark: ReadAt.name,
            value: request.at as EpochMs,
          },
          ctx
        )
        await runtime.value.host.root(async (root) => {
          const worker = await root.get(BranchWorker, { session })
          let page: string[] = []
          let size = 0
          const flush = async (done: boolean) => {
            await worker.paste({ entries: `[${page.join(",")}]`, done }, root)
            page = []
            size = 0
          }
          const lines = linesOf(
            createReadStream(
              join(runtime.value.dataDir, "smith-import", request.file),
              "utf8"
            )
          )
          let count = 0
          for await (const line of lines) {
            const entry = JSON.stringify(entryOf(JSON.parse(line), owner))
            if (page.length && size + entry.length > pageBytes)
              await flush(false)
            page.push(entry)
            size += entry.length
            // Roam dates a session by the newest entry of each commit, if that
            // is a message or an answer.
            if (++count === request.turn) await flush(false)
          }
          await flush(true)
          if (request.archived) {
            const { person } = owner
            const { head } = await worker.list({ person }, root)
            await indexed(
              join(runtime.value.dataDir, "server", "search.sqlite"),
              workspace,
              head
            )
          }
        }, ctx)
        if (request.todos.length) {
          const todos = withTicks(await ctx.get(Todos, { session }), "send")
          await todos?.change(
            {
              op: "set",
              items: request.todos,
            },
            ctx
          )
        }
        if (request.archived)
          await move.archiveWorkspace({ workspace, archived: true }, ctx)
      } catch (error) {
        // Half a conversation is worse than none.
        await move.removeWorkspace({ workspace }, ctx).catch(() => {})
        throw error
      }
      return { workspace, model: model !== undefined }
    }

    async function project(
      request: Extract<Request, { action: "project" }>,
      ctx: Call
    ): Promise<JsonValue> {
      for (const workspace of request.known) {
        const { location } = await runtime.value.host.root(
          (root) => nearestDefaults(workspace, root),
          ctx
        )
        if (
          location?.kind === "folder" &&
          location.location.machine === device.thing.value &&
          location.location.folder === request.folder
        )
          return { workspace, made: false }
      }
      if (request.lookupOnly) return {}
      const make = withTicks(
        await ctx.get(Workspace, { workspace: PI_WORKSPACE }),
        "make"
      )
      if (!make) throw new Error("Make unavailable")
      const { workspace } = await make.makeWorkspace(
        {
          kind: Project.name,
          name: request.name,
          input: { folder: request.folder },
        },
        ctx
      )
      return { workspace, made: true }
    }

    self.contribute(ServerCommands, {
      name: "smith-import",
      async run(context, args) {
        if (checkValue(Request, args) !== undefined)
          throw new Error("Invalid smith-import request")
        const request = args as Request
        const { person, name } = await people.owner({}, context)
        const owner = { kind: "person" as const, person, name }
        return await runtime.value.host.root(
          async (ctx): Promise<JsonValue> => {
            if (request.action === "agent") return bring(request, owner, ctx)
            if (request.action === "project") return project(request, ctx)
            if (request.action === "order") {
              const order = await ctx.get(ProjectOrder, {})
              await order.append({ ids: request.ids }, ctx)
              return {}
            }
            // Archived ones too. Only what was removed is not among them.
            const found = await things.archivedOf(
              { workspaces: request.workspaces },
              context
            )
            return { present: found.map(({ workspace }) => workspace) }
          },
          context,
          { principal: { kind: "person", person, name } }
        )
      },
    })
  })
}
