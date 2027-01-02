export const NO_PROJECT = "no-project"

export const NO_PROJECT_LABEL = "No project"

export function isNoProject(project: string | undefined) {
  return project?.trim() === NO_PROJECT
}
