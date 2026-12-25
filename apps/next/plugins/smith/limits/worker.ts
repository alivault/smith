import {
  type Context,
  contribute,
  type FacetHost,
  type PiRoamPrincipal,
  until,
  withTicks,
} from "@earendil-works/pi-roam/v1"
import { hook, ToolTask } from "@earendil-works/pi-roam/v1/worker"
import {
  againWhen,
  thingHarness,
} from "@earendil-works/pi-roam/v1/worker/harness"
import { smith } from "../plugin.ts"
import { LimitsKind } from "./contract.ts"
import { type Limits, Starts } from "./values.ts"

const NONE: Limits = { subagents: 0, copy: [] }
// A worker is one session's. What applies to it now, for the worktree tool too.
let current = NONE
export const limitsNow = () => current

export function serveLimitsWorker(host: FacetHost<PiRoamPrincipal>) {
  contribute(host, smith.id("limits-part"), (self) => {
    const starts = new Starts()
    thingHarness(self, LimitsKind, (things, objects) => {
      const nearest = things.at(-1)
      const use = nearest && withTicks(nearest.ref, "use")
      current = use?.values.value ?? NONE
      if (!use) return {}
      return {
        again: againWhen([use.values], (now) => now),
        hooks: [
          hook(ToolTask, {
            async beforeTool(call, _api, context: Context) {
              if (call.name !== "pi__subagents__tools__spawn") return undefined
              const { name } = call.arguments as { name?: unknown }
              const list = await until(
                objects.agent.subagents,
                () => true,
                context
              )
              // Nothing is awaited from here on: two starts can't both pass.
              const refused = starts.allow(
                String(name),
                list.rows,
                use.values.value.subagents,
                Date.now()
              )
              return refused
                ? {
                    block: `This agent already has ${refused.running} running subagents, the most allowed here. Wait for one to finish, or stop one, before starting another.`,
                  }
                : undefined
            },
          }),
        ],
      }
    })
  })
}
