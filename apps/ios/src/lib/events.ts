/**
 * A small event bus between screens. The conversation stream tells the
 * other screens of the agent what the server says:
 *
 * - `agent_extensions`: the Agent panel state changed.
 * - `git_changed`: a repository changed (the Changes screen loads again).
 * - `open_file`: the agent's `open_file` tool sent a file to the viewer.
 */
type Listener<T extends unknown[]> = (...args: T) => void

function channel<T extends unknown[]>() {
  const listeners = new Set<Listener<T>>()
  return {
    emit: (...args: T) => {
      for (const listener of listeners) listener(...args)
    },
    on: (listener: Listener<T>) => {
      listeners.add(listener)
      return () => {
        listeners.delete(listener)
      }
    },
  }
}

const extensions = channel<[agentId: string, kind?: string]>()
export const emitAgentExtensions = extensions.emit
export const onAgentExtensions = extensions.on

const git = channel<[cwd: string, root?: string]>()
export const emitGitChanged = git.emit
export const onGitChanged = git.on

export type OpenFileEvent = {
  agentId: string
  cwd: string
  path: string
  line?: number
  endLine?: number
  note?: string
  callId: string
}
const openFile = channel<[event: OpenFileEvent]>()
export const emitOpenFile = openFile.emit
export const onOpenFile = openFile.on
