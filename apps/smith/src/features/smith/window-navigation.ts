import type { WindowPageId } from "@/features/smith/window-pages"

/**
 * Where the window is, and how it goes to another place (the pure part of
 * the navigation in `routes/index.tsx`). The URL holds the place: the machine,
 * its agent, and the page of the window in front of them, if any.
 */
export type WindowPlace = {
  machineId: string
  /** The agent of the machine's shell; undefined for a new agent. */
  agentId?: string
  /** The page that covers the shell (`window-pages.tsx`). */
  page?: WindowPageId
}

/** An entry for the browser history: a new one, or in place of this one. */
export type WindowStep = { place: WindowPlace; replace: boolean }

/**
 * The steps that show an agent (or a new agent) of a machine. This ends the
 * page in front of the shell. Back then returns to the page, so its entry
 * gets the agent that opened: the page is over the agent that the user saw
 * last, and Back loads no other conversation.
 *
 * With `replace`, the shell follows its own agent: a draft became an agent,
 * or its agent is archived. The user did not ask to see it, so the page stays.
 */
export function stepsToAgent(
  current: WindowPlace,
  next: { machineId: string; agentId?: string },
  { replace = false } = {}
): Array<WindowStep> {
  const same =
    current.machineId === next.machineId && current.agentId === next.agentId
  const place = { machineId: next.machineId, agentId: next.agentId }
  if (replace)
    return same
      ? []
      : [{ place: { ...place, page: current.page }, replace: true }]
  if (!current.page) return same ? [] : [{ place, replace: false }]
  return [
    ...(next.agentId && !same
      ? [{ place: { ...place, page: current.page }, replace: true }]
      : []),
    { place, replace: false },
  ]
}

/** The steps that put a page of the window in front of the shell. */
export function stepsToPage(
  current: WindowPlace,
  page: WindowPageId
): Array<WindowStep> {
  return current.page === page
    ? []
    : [{ place: { ...current, page }, replace: false }]
}
