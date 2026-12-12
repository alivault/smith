import { useAgentExtensions } from "@/features/smith/agent/agent-extensions"

/**
 * Whether the agent used its browser (it has saved tabs), and whether it
 * waits for the user there (a handoff question).
 */
export function useAgentBrowserUse(viewerContextId: string, agentId?: string) {
  const state = useAgentExtensions(viewerContextId, agentId).data
  const browser = state?.browser as
    | { tabs?: Array<{ id?: string; favicon?: string }>; active?: string }
    | undefined
  const questions = state?.questions
  const tabs = browser?.tabs ?? []
  const activeTab = tabs.find((tab) => tab?.id === browser?.active) ?? tabs[0]
  const favicon = activeTab?.favicon
  return {
    used: tabs.length > 0,
    /** The icon of the shown page, as a data URL. */
    favicon:
      typeof favicon === "string" && favicon.startsWith("data:image/")
        ? favicon
        : undefined,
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
