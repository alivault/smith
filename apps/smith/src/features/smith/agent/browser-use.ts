import { useAgentExtensions } from "@/features/smith/agent/agent-extensions"

/**
 * Whether the agent used its browser (it has saved tabs), and whether it
 * waits for the user there (a handoff question).
 */
export function useAgentBrowserUse(viewerContextId: string, agentId?: string) {
  const state = useAgentExtensions(viewerContextId, agentId).data
  const browser = state?.browser as { tabs?: Array<unknown> } | undefined
  const questions = state?.questions
  return {
    used: (browser?.tabs?.length ?? 0) > 0,
    handoff:
      Array.isArray(questions) &&
      questions.some(
        (question) =>
          Boolean(question) &&
          typeof question === "object" &&
          (question as { browser?: unknown }).browser === true
      ),
  }
}
