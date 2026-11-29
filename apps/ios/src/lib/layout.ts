/**
 * Whether the app shows the iPad split view: the agents in a sidebar
 * column, and the screens in the detail column. The sidebar opens an agent
 * at the root of the detail stack, so the stack does not grow with each
 * agent.
 */
import { createContext, useContext } from "react"
import { router } from "expo-router"

export const SplitContext = createContext(false)

export function useIsSplit() {
  return useContext(SplitContext)
}

let splitActive = false

export function setSplitActive(active: boolean) {
  splitActive = active
}

/** Open an agent: pushed on iPhone, the root of the detail on iPad. */
export function navigateToAgent(params: Record<string, string>) {
  const href = {
    pathname: "/agent/[id]" as const,
    params: params as { id: string },
  }
  if (!splitActive) {
    router.push(href)
    return
  }
  // The agent takes the place of the root: no back button to the empty
  // detail.
  if (router.canDismiss()) router.dismissAll()
  router.replace(href)
}
