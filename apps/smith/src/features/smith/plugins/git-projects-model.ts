/**
 * The pure part of the Git facts on the Projects page: the answer of
 * `GET /api/git-overview` (server: `plugins/builtin/git/overview.ts`).
 */
import type { ProjectsColumnAnswer } from "@/features/smith/plugins/contract"

export type GitRepository = {
  /** Absent on a detached HEAD. */
  branch?: string
  /** Absent in a repository without commits. */
  revision?: string
  changedFiles: number
}

export type GitProjectFacts =
  | { state: "repository"; repository: GitRepository }
  | { state: "none" }
  | { state: "failed"; message: string }

export type GitOverviewResponse = {
  folders: Record<string, GitProjectFacts | { state: "pending" }>
}

export function gitAnswer(
  response: GitOverviewResponse
): ProjectsColumnAnswer<GitProjectFacts> {
  const answer: ProjectsColumnAnswer<GitProjectFacts> = {
    facts: {},
    pending: [],
  }
  for (const [project, facts] of Object.entries(response.folders)) {
    if (facts.state === "pending") answer.pending.push(project)
    else answer.facts[project] = facts
  }
  return answer
}

/** The branch, or the commit of a detached HEAD. */
export function gitDetails(facts: GitProjectFacts): Array<string> {
  if (facts.state === "none") return []
  if (facts.state === "failed") return ["Git does not answer"]
  const { branch, revision } = facts.repository
  return [branch ?? (revision ? `${revision} (detached)` : "No commits")]
}

export function changedFilesText(count: number) {
  return `${count} changed ${count === 1 ? "file" : "files"}`
}
