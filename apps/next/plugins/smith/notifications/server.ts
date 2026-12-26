import { servePush } from "../push/server.ts"
import { Phone } from "./phone.ts"
import {
  allow,
  contribute,
  type Ctx,
  deny,
  type FacetHost,
  PI_WORKSPACE,
  type PiRoamPrincipal,
  RequestInbox,
  SelectionList,
  type SessionId,
  sessionOf,
  untilAborted,
  uuidv7,
  withTicks,
  type WorkspaceId,
} from "@earendil-works/pi-roam/v1"
import {
  callerKey,
  OwnerAccess,
  People,
  ServerRuntime,
} from "@earendil-works/pi-roam/v1/server"
import {
  AgentConversation,
  type SessionSummary,
} from "@earendil-works/pi-roam/v1/sessions"
import type { ConversationKey } from "@earendil-works/pi-roam/v1/harness"
import { JobActivity } from "../jobs/contract.ts"
import { TimerActivity } from "../timers/contract.ts"
import { smith } from "../plugin.ts"
import { Ask } from "../questions/contract.ts"
import { Delivery } from "./delivery.ts"
import { Desk, NotificationSessions, Waiting } from "./sessions.ts"
import { Turns } from "./turns.ts"
import { type Kind, tagOf } from "./words.ts"

const person = (yes: boolean) => (yes ? allow({}) : deny("Smith: people only"))
const generic: Record<Kind, string> = {
  finished: "An agent finished a turn.",
  failed: "An agent stopped with an error.",
  question: "An agent needs your input.",
}

/** Asks the agent's own worker, as the server. */
async function waits(
  root: Ctx<PiRoamPrincipal>,
  scope: { session: SessionId; conversation: ConversationKey }
) {
  const counts = await Promise.all([
    root.get(JobActivity, scope).then((port) => port.count({}, root)),
    root.get(TimerActivity, scope).then((port) => port.count({}, root)),
  ])
  return counts.some((count) => count > 0)
}

export function serveNotifications(host: FacetHost<PiRoamPrincipal>) {
  const delivery = new Delivery()
  let phone: Phone | undefined
  const settings = (dir: string) => (phone ??= new Phone(dir))
  const push = servePush(host, settings)
  host.serve(
    Desk,
    () => ({
      input: async ({ age }) => {
        delivery.input(age)
        return null
      },
    }),
    {
      admit(_args, principal, self) {
        const owner = self.get(OwnerAccess, { callerKey: callerKey(principal) })
        return self.derive([owner.owner], ([yes]) =>
          principal.kind === "person" && yes
            ? allow({})
            : deny("Smith: owner input only")
        )
      },
    }
  )
  host.serve(
    Waiting,
    (_args, _principal, _admitted, self) => {
      const runtime = self.registry(ServerRuntime)
      return {
        ask: async (scope, ctx) => {
          // Only about a conversation the person may read.
          const ref = await ctx.get(AgentConversation, scope)
          const readable = withTicks(ref, "read") !== undefined
          ref.release()
          return (
            readable &&
            (await runtime.value.host.root((root) => waits(root, scope), ctx))
          )
        },
      }
    },
    {
      admit: (_args, principal, self) =>
        self.derive([], () =>
          principal.kind === "person" ? allow({}) : deny("Smith: people only")
        ),
    }
  )
  contribute(host, smith.id("phone-notifications"), (self) => {
    const runtime = self.registry(ServerRuntime)
    const people = self.get(People, {})
    self.onLive(async (ctx) => {
      const phone = settings(runtime.value.dataDir)
      const { person, name } = await people.owner({}, ctx)
      const stop = new AbortController()
      // A push is encrypted for the browser it goes to, and names the agent.
      // ntfy is not, so its topic only learns that something happened.
      function publish(
        kind: Kind,
        about: { session: string; name: string },
        key: string,
        at: number
      ) {
        const wants = phone.status()
        if (
          !delivery.isNew(key, at) ||
          !(kind === "question" ? wants.needsInput : wants.turnDone) ||
          (wants.silencePhoneAtComputer && delivery.atComputer())
        )
          return
        push(kind, about)
        if (wants.ntfyEnabled)
          void phone.notify(generic[kind], stop.signal).then((ok) => {
            if (!ok && !stop.signal.aborted)
              console.warn("Smith: phone delivery failed")
          })
      }
      try {
        await runtime.value.host.root(
          async (root) => {
            const answers = await root.get(SelectionList, {
              selection: NotificationSessions.name,
              screen: uuidv7(),
              workspace: PI_WORKSPACE,
            })
            const inbox = await root.get(RequestInbox, {})
            const feed = await answers.list.watch(root)
            const requests = await inbox.revision.watch(root)
            const names = new Map<string, string>()
            type Row = (typeof answers.list.value.rows)[number]
            const turns = new Turns<Row>({
              waiting: async ({ row, summary }) =>
                runtime.value.host.root(
                  (server) =>
                    waits(server, {
                      session: sessionOf(row as WorkspaceId),
                      conversation: (summary as SessionSummary).main,
                    }),
                  root
                ),
              tell: ({ row, outcome, at }) =>
                publish(
                  outcome,
                  { session: row.row, name: row.name },
                  tagOf("turn", row.row),
                  // A failure has no time of its own.
                  outcome === "failed" ? Date.now() : at
                ),
            })
            try {
              feed.start(async () => {
                const { rows } = answers.list.value
                for (const row of rows) names.set(row.row, row.name)
                turns.take(rows)
              })
              requests.start(async () => {
                const page = await inbox.actionablePage({ limit: 32 }, root)
                for (const row of page.rows)
                  if (row.type === Ask.name && row.canAnswer) {
                    const session = row.conversation?.session ?? ""
                    publish(
                      "question",
                      { session, name: names.get(session) ?? "" },
                      "ask:" + row.request,
                      row.raisedAt
                    )
                  }
              })
              await untilAborted(root)
            } finally {
              turns.end()
              await Promise.all([feed.stop(), requests.stop()])
            }
          },
          ctx,
          { principal: { kind: "person", person, name } }
        )
      } finally {
        stop.abort()
      }
    })
  })
}
