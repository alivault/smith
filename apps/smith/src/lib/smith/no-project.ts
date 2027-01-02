export const NO_PROJECT = "no-project"
export const NO_PROJECT_FEATURE = "no-project"
export const NO_PROJECT_LABEL = "No project"

export function isNoProject(project: string | undefined) {
  return project?.trim() === NO_PROJECT
}

type AgentPlace = { cwd?: string; project?: string; noProject?: boolean }

export function shownFolder({ cwd, project, noProject }: AgentPlace) {
  return noProject || isNoProject(project) ? NO_PROJECT : cwd
}

export function withShownFolder<Agent extends AgentPlace>(agent: Agent): Agent {
  const cwd = shownFolder(agent)
  return cwd === agent.cwd ? agent : { ...agent, cwd }
}

export function withShownFolders<
  Index extends { agents: ReadonlyArray<AgentPlace> },
>(indexes: Record<string, Index>): Record<string, Index> {
  const index = indexes[NO_PROJECT]
  return index
    ? {
        ...indexes,
        [NO_PROJECT]: { ...index, agents: index.agents.map(withShownFolder) },
      }
    : indexes
}
