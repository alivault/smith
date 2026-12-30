import { useAgentExtensions } from "@/features/smith/agent/agent-extensions"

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
