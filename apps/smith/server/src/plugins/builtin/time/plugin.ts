/**
 * The timers plugin: durable timers and watches, their shared document, the
 * Agent-panel state, and cancelling from the web client.
 */
import { PluginCommandError, type SmithPlugin } from "../../contract.ts"
import { timeHost } from "./host.ts"
import { createScheduleExtension } from "./schedule.ts"
import {
  cancelPendingTimers,
  MAX_PENDING,
  TimersDoc,
  timersState,
  timersWaiting,
  type TimersState,
} from "./timers.ts"
import { createWatchExtension } from "./watch.ts"

export const timersPlugin: SmithPlugin = {
  manifest: {
    id: "timers",
    title: "Timers and watches",
    version: "1.0.0",
    configuration: [
      {
        key: "maxPending",
        title: "Maximum pending timers and watches",
        description:
          "How many timers and watches one agent may wait on at the same time.",
        type: "number",
        default: MAX_PENDING,
        minimum: 1,
        maximum: 200,
      },
    ],
  },
  contribute(contributions) {
    const host = timeHost(contributions.services)
    const maxPending = () => {
      const value = contributions.services.config.get().maxPending
      return typeof value === "number" &&
        Number.isInteger(value) &&
        value >= 1 &&
        value <= 200
        ? value
        : MAX_PENDING
    }
    contributions.extension(createScheduleExtension(host, maxPending))
    contributions.extension(createWatchExtension(host, maxPending))
    contributions.state(timersState)
    contributions.agentFeature({
      id: "timers",
      order: 10,
      kinds: ["smith.timers"],
      read: (reader, conversationId, context) =>
        reader.snapshot(TimersDoc, conversationId, context),
      waiting: (state) => timersWaiting(state as TimersState | undefined),
      archive: async ({ state, context }) => {
        await cancelPendingTimers(
          state as TimersState | undefined,
          contributions.services.tasks.cancel,
          context
        )
      },
    })
    contributions.command("cancel", {
      async run(input, services, context) {
        const id = typeof input.body.id === "string" ? input.body.id.trim() : ""
        if (!id) throw new PluginCommandError("id is required")
        const state = await services.documents.read(
          TimersDoc,
          input.conversationId,
          context
        )
        const item = state?.items[id]
        if (item?.status === "pending")
          await services.tasks.cancel(item.id, context)
        return { ok: true }
      },
    })
  },
}
