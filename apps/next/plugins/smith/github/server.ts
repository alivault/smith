import {
  allow,
  callerKeyOf,
  type Context,
  type Ctx,
  deny,
  type FacetHost,
  forbidden,
  invalid,
  type PiRoamPrincipal,
} from "@earendil-works/pi-roam/v1"
import {
  callerOfPrincipal,
  type ExecutionEnv,
  givesTo,
  OwnerAccess,
  Things,
} from "@earendil-works/pi-roam/v1/server"
import {
  MachineConnections,
  reachMachine,
} from "@earendil-works/pi-roam/v1/server/environments"
import { placeReachNow } from "@earendil-works/pi-roam/v1/server/files"
import { GitHub, messages, type Query, type Result } from "./contract.ts"

import { userGit } from "../history/user-git.ts"
import { files, inspect } from "./inspect.ts"
import { actOnPull, draftPull, jobLog, readPull, Refused } from "./pulls.ts"
import { machineRun } from "./run.ts"
import { account, apply, origin, repository, view } from "./issues.ts"
export { repository } from "./issues.ts"

const present = allow({})
const denied = deny("github: no access", messages.message("denied"))

const denial = () =>
  forbidden("github: owner required", { message: messages.message("denied") })
async function told<T>(work: Promise<T>) {
  try {
    return await work
  } catch (error) {
    if (!(error instanceof Refused)) throw error
    throw invalid("args", "github refused", {
      message: messages.message("refused", error.message),
    })
  }
}

export function serveGitHub(host: FacetHost<PiRoamPrincipal>) {
  host.serve(
    GitHub,
    ({ session }, principal, _admitted, self) => {
      const things = self.get(Things, {})
      const machines = self.registry(MachineConnections)
      async function check(machine: Query["at"]["machine"], ctx: Ctx) {
        // gh uses the machine account's credentials. Folder Read alone is never enough.
        const reach = await placeReachNow(
          things,
          { workspace: session, machine },
          callerOfPrincipal(principal),
          ctx
        )
        if (principal.kind !== "person" || reach.kind !== "use") {
          throw forbidden("github: machine use required", {
            message: messages.message("denied"),
          })
        }
      }
      async function connect(at: Query["at"], ctx: Ctx) {
        await check(at.machine, ctx)
        return reachMachine(things, machines.value, session, at.machine, ctx)
      }
      /** The person themself, at this machine, and an owner. */
      async function own(at: Query["at"], ctx: Ctx) {
        if (
          ctx.principal?.kind !== "person" ||
          !ctx.principal.signIn ||
          principal.kind !== "person" ||
          ctx.principal.person !== principal.person
        )
          throw denial()
        const on = await connect(at, ctx)
        if (!on)
          throw forbidden("github: machine unreachable", {
            message: messages.message("unavailable"),
          })
        const may = async () => {
          await check(at.machine, ctx)
          const access = await ctx.get(OwnerAccess, {
            callerKey: callerKeyOf(callerOfPrincipal(principal)),
          })
          ctx.abortSignal?.throwIfAborted()
          if (!access.owner.value) throw denial()
        }
        await may()
        return { run: machineRun(on.env, at.folder, ctx), env: on.env, may }
      }
      return {
        async pull({ at, repo, number }, ctx) {
          const { run } = await own(at, ctx)
          return told(readPull(run, repo, number))
        },
        async draft({ at }, ctx) {
          const { run } = await own(at, ctx)
          return told(draftPull(run))
        },
        async log({ at, repo, job, failed }, ctx) {
          const { run } = await own(at, ctx)
          return told(jobLog(run, repo, job, failed))
        },
        async act({ at, repo, account: actor, act }, ctx) {
          const { run, env, may } = await own(at, ctx)
          return told(
            actOnPull(run, repo, actor, act, {
              may,
              push: () => userGit(env, at.folder, ctx).act({ kind: "push" }),
            })
          )
        },
        async list(query, ctx) {
          const on = await connect(query.at, ctx)
          if (!on) return unavailable("This machine is unavailable.")
          return list(
            on.env,
            query,
            ctx,
            ctx.principal?.kind === "person" && !!ctx.principal.signIn
          )
        },
        async inspect({ at, repo, kind, id }, ctx) {
          if (
            ctx.principal?.kind !== "person" ||
            !ctx.principal.signIn ||
            principal.kind !== "person" ||
            ctx.principal.person !== principal.person
          )
            return {}
          const on = await connect(at, ctx)
          if (!on) return {}
          try {
            const detail = await inspect(
              runner(on.env, at, ctx),
              repo,
              kind,
              id
            )
            if (!detail) return {}
            await check(at.machine, ctx)
            const access = await ctx.get(OwnerAccess, {
              callerKey: callerKeyOf(callerOfPrincipal(principal)),
            })
            ctx.abortSignal?.throwIfAborted()
            return access.owner.value ? { detail } : {}
          } catch {
            return {}
          }
        },
        async files({ at, repo, number, revision, page }, ctx) {
          if (
            ctx.principal?.kind !== "person" ||
            !ctx.principal.signIn ||
            principal.kind !== "person" ||
            ctx.principal.person !== principal.person
          )
            return {}
          try {
            const access = await ctx.get(OwnerAccess, {
              callerKey: callerKeyOf(callerOfPrincipal(principal)),
            })
            const on = await connect(at, ctx)
            if (!on) return {}
            const run = runner(on.env, at, ctx)
            async function authorize() {
              await check(at.machine, ctx)
              ctx.abortSignal?.throwIfAborted()
              if (!access.owner.value) throw forbidden("github: owner required")
            }
            const rows = await files(
              async (argv) => {
                await authorize()
                return run(argv)
              },
              repo,
              number,
              revision,
              page
            )
            await authorize()
            return rows ? { files: rows } : {}
          } catch {
            return {}
          }
        },
        async issue({ at, repo, number }, ctx) {
          const on = await connect(at, ctx)
          if (!on) return {}
          try {
            const detail = await view(runner(on.env, at, ctx), repo, number)
            return detail ? { detail } : {}
          } catch {
            return {}
          }
        },
        async applyIssue({ at, repo, account: actor, change, confirmed }, ctx) {
          if (
            !confirmed ||
            ctx.principal?.kind !== "person" ||
            !ctx.principal.signIn ||
            principal.kind !== "person" ||
            ctx.principal.person !== principal.person
          )
            return { outcome: "blocked" }
          const on = await connect(at, ctx)
          if (!on) return { outcome: "blocked" }
          try {
            return await apply(
              runner(on.env, at, ctx),
              repo,
              actor,
              change,
              async () => {
                await check(at.machine, ctx)
                const access = await ctx.get(OwnerAccess, {
                  callerKey: callerKeyOf(callerOfPrincipal(principal)),
                })
                if (!access.owner.value)
                  throw forbidden("github: owner required")
                ctx.abortSignal?.throwIfAborted()
              }
            )
          } catch {
            return { outcome: "blocked" }
          }
        },
      }
    },
    {
      admit({ session }, principal, self) {
        // Keep both checks live: losing ownership or session access revokes
        // the hold, even if the caller still has Use on the machine.
        const caller = callerOfPrincipal(principal)
        const answers = givesTo(self, session, caller)
        const { owner } = self.get(OwnerAccess, {
          callerKey: callerKeyOf(caller),
        })
        return self.derive([answers, owner], ([given, isOwner]) =>
          principal.kind === "person" &&
          isOwner &&
          Object.hasOwn(given, session)
            ? present
            : denied
        )
      },
    }
  )
}

function unavailable(notice: string, repo = ""): Result {
  return { repo, notice, rows: [] }
}

const common = "number,title,author,updatedAt,state,labels,body"
function command({ segment, state }: Query): string[] {
  if (segment === "actions") {
    const filter = state === "all" ? [] : ["--status", state]
    return [
      "run",
      "list",
      ...filter,
      "--json",
      "databaseId,number,displayTitle,workflowName,headBranch,headSha,event,status,conclusion,updatedAt",
    ]
  }
  const pr = segment === "prs"
  return [
    pr ? "pr" : "issue",
    "list",
    "--state",
    state,
    "--json",
    pr
      ? `${common},isDraft,headRefName,baseRefName,additions,deletions`
      : common,
  ]
}

const text = (field: unknown) => (typeof field === "string" ? field : "")
function login(author: unknown) {
  return author && typeof author === "object" && "login" in author
    ? text(author.login)
    : ""
}

export function project(output: string): Result["rows"] {
  const rows: unknown = JSON.parse(output)
  if (!Array.isArray(rows)) throw new Error("Not a list")
  return rows.map((item: Record<string, unknown>) => {
    const number = Number(item.number)
    const id = Number(item.databaseId ?? number)
    if (![number, id].every((n) => Number.isSafeInteger(n) && n > 0))
      throw new Error("Invalid item")
    const draft = item.isDraft && item.state === "OPEN"
    const branch =
      text(item.headBranch) ||
      (item.headRefName
        ? `${text(item.headRefName)} → ${text(item.baseRefName)}`
        : "")
    const labels = Array.isArray(item.labels)
      ? item.labels.map((label) => text(label.name))
      : []
    if (typeof item.additions === "number")
      labels.push(`+${item.additions} −${Number(item.deletions)}`)
    const body = item.databaseId
      ? `${text(item.event)} · ${text(item.headSha).slice(0, 8)}`
      : text(item.body)
    return {
      number,
      id,
      branch,
      labels,
      title: text(item.title ?? item.displayTitle),
      updated: text(item.updatedAt),
      status: draft
        ? "draft"
        : (
            text(item.state) ||
            text(item.conclusion) ||
            text(item.status)
          ).toLowerCase(),
      author: login(item.author) || text(item.workflowName),
      body: body.length > 6000 ? `${body.slice(0, 6000)}…` : body,
    }
  })
}

function runner(env: ExecutionEnv, at: Query["at"], ctx: Context) {
  const run = machineRun(env, at.folder, ctx)
  return async (argv: string[]) => (await run(argv)).out
}
async function list(
  env: ExecutionEnv,
  query: Query,
  ctx: Context,
  signedIn: boolean
): Promise<Result> {
  const capture = runner(env, query.at, ctx)
  const repo = repository(await capture(origin))
  if (!repo)
    return unavailable("Select a Git repository with a github.com origin.")
  const output = await capture([
    "gh",
    ...command(query),
    "--repo",
    `github.com/${repo}`,
    "--limit",
    "50",
  ])
  if (!output)
    return unavailable(
      "Check that GitHub CLI is installed on this machine and signed in with access to this repository (gh auth login).",
      repo
    )
  try {
    const actor = signedIn ? await account(capture).catch(() => "") : ""
    return { repo, rows: project(output), ...(actor ? { account: actor } : {}) }
  } catch {
    return unavailable("GitHub CLI returned an unexpected response.", repo)
  }
}
