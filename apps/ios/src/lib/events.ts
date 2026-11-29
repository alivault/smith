/**
 * A small event bus between screens: the conversation stream tells the
 * Agent screen when the server says that the agent's panel state changed
 * (`agent_extensions`).
 */
type Listener = (agentId: string, kind?: string) => void

const listeners = new Set<Listener>()

export function emitAgentExtensions(agentId: string, kind?: string) {
  for (const listener of listeners) listener(agentId, kind)
}

export function onAgentExtensions(listener: Listener) {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}
