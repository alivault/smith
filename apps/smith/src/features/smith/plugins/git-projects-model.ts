/**
 * The pure part of the Git column of the Projects page: the answer of
 * `GET /api/git-overview` (server: `plugins/builtin/git/overview.ts`).
 */
import type { ProjectsColumnAnswer } from "@/features/smith/plugins/contract"

export type GitRepository = {
  /** Absent on a detached HEAD. */
  branch?: string
  /** Absent in a repository without commits. */
  revision?: string
  changedFiles: number
  /** Absent for a branch without an upstream. */
  upstream?: { name: string; ahead: number; behind: number }
  lastCommit?: { subject: string; time: string }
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

export const repositoryOf = (facts: GitProjectFacts) =>
  facts.state === "repository" ? facts.repository : undefined

/** The branch, or the commit of a detached HEAD. */
export function headLabel({ branch, revision }: GitRepository) {
  return branch ?? (revision ? `${revision} (detached)` : "No commits")
}

export function changedFilesText(count: number) {
  return `${count} changed ${count === 1 ? "file" : "files"}`
}

export function upstreamText(upstream: GitRepository["upstream"]) {
  if (!upstream) return ""
  const { ahead, behind, name } = upstream
  const parts = [
    ...(ahead > 0 ? [`${ahead} ahead`] : []),
    ...(behind > 0 ? [`${behind} behind`] : []),
  ]
  return parts.length > 0 ? `${parts.join(", ")} of ${name}` : ""
}

export function gitSummary(facts: ReadonlyArray<GitProjectFacts>) {
  const changed = facts.filter((fact) => repositoryOf(fact)?.changedFiles)
  if (changed.length === 0) return []
  return [
    changed.length === 1
      ? "1 project has uncommitted changes"
      : `${changed.length} projects have uncommitted changes`,
  ]
}
