import { servePush } from "../push/server.ts"
import { Phone } from "./phone.ts"
import {
  allow,
  contribute,
  deny,
  type FacetHost,
  PI_WORKSPACE,
  type PiRoamPrincipal,
  RequestInbox,
  SelectionList,
  untilAborted,
  uuidv7,
} from "@earendil-works/pi-roam/v1"
import {
  callerKey,
  OwnerAccess,
  People,
  ServerRuntime,
} from "@earendil-works/pi-roam/v1/server"
import type { SessionSummary } from "@earendil-works/pi-roam/v1/sessions"
import { smith } from "../plugin.ts"
import { Ask } from "../questions/contract.ts"
import { Delivery } from "./delivery.ts"
import { Desk, NotificationSessions } from "./sessions.ts"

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
  contribute(host, smith.id("phone-notifications"), (self) => {
    const runtime = self.registry(ServerRuntime)
    const people = self.get(People, {})
    self.onLive(async (ctx) => {
      const phone = settings(runtime.value.dataDir)
      const { person, name } = await people.owner({}, ctx)
      const stop = new AbortController()
      // Never send agent names, paths, messages, URLs or one-time sign-in links.
      function publish(key: string, at: number, body: string) {
        if (
          !delivery.shouldSend(key, at, phone.status().silencePhoneAtComputer)
        )
          return
        push(body)
        if (phone.status().ntfyEnabled)
          void phone.notify(body, stop.signal).then((ok) => {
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
            try {
              feed.start(async () => {
                for (const row of answers.list.value.rows) {
                  const summary = row.summary as SessionSummary | null
                  if (summary?.answeredAt)
                    publish(
                      row.row,
                      summary.answeredAt,
                      "An agent finished a turn."
                    )
                }
              })
              requests.start(async () => {
                const page = await inbox.actionablePage({ limit: 32 }, root)
                for (const row of page.rows)
                  if (row.type === Ask.name && row.canAnswer)
                    publish(
                      "ask:" + row.request,
                      row.raisedAt,
                      "An agent needs your input."
                    )
              })
              await untilAborted(root)
            } finally {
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
