import type { AgentStatusGroup } from "@/features/smith/agent-status"

export const STRIP_STATUS_TEXT: Partial<Record<AgentStatusGroup, string>> = {
  waiting: "waits for your answer",
  done: "done",
  working: "working",
}
