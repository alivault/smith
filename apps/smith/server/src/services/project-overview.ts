/**
 * What this machine knows of its projects beyond its agent list, for the
 * Projects page: whether the folder exists, the number of agents, the latest
 * one, the running jobs, the worktrees that Smith made, and the dev servers
 * that run. It all comes from memory and a few `stat` calls: it reads no
 * transcript and runs no command. The git facts are in the Git plugin
 * (`plugins/builtin/git/overview.ts`).
 */
import { stat } from "node:fs/promises"
import { setTimeout as delay } from "node:timers/promises"

import type { AgentJob } from "../core/agent-features.ts"

/** A folder on a network disk that is away can hang: do not wait for it. */
const STAT_TIMEOUT_MS = 2000
/** The most jobs that one project lists. */
const MAX_JOBS = 50

/** What the agent list knows of a project (`Agents.projectFacts`). */
export type ProjectAgentFacts = {
  /** The agents that show in the sidebar, without subagents. */
  agentCount: number
  /** The agent with the latest activity, without subagents. */
  latest?: { id: string; title: string; time: number }
  /** The jobs that run now, also those of archived agents and subagents. */
  jobs: Array<AgentJob & { agentId: string; agentTitle: string }>
  /** The folders of the worktrees that Smith made for the project. */
  worktreePaths: string[]
}

export type ProjectOverview = {
  /** `unknown`: the disk does not answer. */
  folder: "ok" | "missing" | "unknown"
  agentCount: number
  latest?: ProjectAgentFacts["latest"]
  jobs: ProjectAgentFacts["jobs"]
  worktrees: number
  servers: Array<{ port: number; label?: string; agentId?: string }>
}

type Sources = {
  agents: {
    projectFacts(projects: readonly string[]): Map<string, ProjectAgentFacts>
    has(id: string): boolean
    projectOf(id: string): string
  }
  servers: {
    list(): Promise<
      Array<{
        port: number
        cwd: string
        agentId?: string
        label?: string
        listening: boolean
      }>
    >
  }
}

async function folderState(path: string): Promise<ProjectOverview["folder"]> {
  const timeout = new AbortController()
  try {
    return await Promise.race([
      stat(path).then(
        (info) => (info.isDirectory() ? "ok" : "missing"),
        (error: NodeJS.ErrnoException) =>
          error.code === "ENOENT" || error.code === "ENOTDIR"
            ? "missing"
            : "unknown"
      ),
      delay(STAT_TIMEOUT_MS, "unknown" as const, { signal: timeout.signal }),
    ])
  } finally {
    timeout.abort()
  }
}

const inside = (path: string, folder: string) =>
  path === folder || path.startsWith(folder.replace(/\/*$/, "/"))

export async function projectsOverview(
  projects: readonly string[],
  { agents, servers }: Sources
): Promise<Record<string, ProjectOverview>> {
  const facts = agents.projectFacts(projects)
  const running = (await servers.list()).filter((server) => server.listening)
  /** The project of the agent that started it, else the closest folder. */
  const projectOfServer = (server: (typeof running)[number]) => {
    if (server.agentId && agents.has(server.agentId))
      return agents.projectOf(server.agentId)
    return projects
      .filter((project) => inside(server.cwd, project))
      .sort((left, right) => right.length - left.length)[0]
  }
  const entries = await Promise.all(
    projects.map(async (project): Promise<[string, ProjectOverview]> => {
      const { agentCount, latest, jobs, worktreePaths } = facts.get(project)!
      const [folder, ...worktrees] = await Promise.all(
        [project, ...worktreePaths].map(folderState)
      )
      return [
        project,
        {
          folder: folder!,
          agentCount,
          ...(latest ? { latest } : {}),
          jobs: jobs.slice(0, MAX_JOBS),
          worktrees: worktrees.filter((state) => state === "ok").length,
          servers: running
            .filter((server) => projectOfServer(server) === project)
            .map(({ port, label, agentId }) => ({
              port,
              ...(label ? { label } : {}),
              ...(agentId && agents.has(agentId) ? { agentId } : {}),
            })),
        },
      ]
    })
  )
  return Object.fromEntries(entries)
}
