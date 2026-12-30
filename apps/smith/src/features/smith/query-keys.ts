export function smithAgentScopeKey(agentLike: {
  draft?: boolean
  agentFile?: string
  agentId?: string
  cwd?: string
}) {
  if (agentLike.draft) {
    return `draft:${agentLike.cwd || ""}`
  }

  return agentLike.agentFile || agentLike.agentId || ""
}

export const smithQueryKeys = {
  piPerformance: (viewerContextId: string) =>
    ["smith", "pi-performance", viewerContextId] as const,
  archivedAgents: (viewerContextId: string) =>
    ["smith", "archived-agents", viewerContextId] as const,
  projectAgentsIndex: (viewerContextId: string, project: string) =>
    ["smith", "project-agents-index", viewerContextId, project] as const,
  gitStatus: (viewerContextId: string, cwd: string) =>
    ["smith", "git-status", viewerContextId, cwd] as const,
  gitChanges: (viewerContextId: string, cwd: string) =>
    ["smith", "git-changes", viewerContextId, cwd] as const,
  gitFiles: (viewerContextId: string, cwd: string) =>
    ["smith", "git-files", viewerContextId, cwd] as const,
  gitFileDiffs: (viewerContextId: string, cwd: string) =>
    ["smith", "git-file-diffs", viewerContextId, cwd] as const,
  gitFileDiff: (
    viewerContextId: string,
    cwd: string,
    path: string,
    base = ""
  ) => ["smith", "git-file-diffs", viewerContextId, cwd, path, base] as const,
  gitFileReviews: (viewerContextId: string, cwd: string) =>
    ["smith", "git-file-reviews", viewerContextId, cwd] as const,
  gitFileReview: (
    viewerContextId: string,
    cwd: string,
    path: string,
    previousPath = "",
    base = ""
  ) =>
    [
      "smith",
      "git-file-reviews",
      viewerContextId,
      cwd,
      path,
      previousPath,
      base,
    ] as const,
  // In the list of the file reviews: what makes those old makes this old.
  gitBranchFiles: (viewerContextId: string, cwd: string) =>
    [
      "smith",
      "git-file-reviews",
      viewerContextId,
      cwd,
      { list: "branch" },
    ] as const,
  gitBranches: (viewerContextId: string, cwd: string) =>
    ["smith", "git-branches", viewerContextId, cwd] as const,
  gitCommits: (viewerContextId: string, cwd: string) =>
    ["smith", "git-commits", viewerContextId, cwd] as const,
  gitCommitsSearch: (
    viewerContextId: string,
    cwd: string,
    mode: string,
    query: string,
    limit: number
  ) =>
    [
      "smith",
      "git-commits",
      viewerContextId,
      cwd,
      "search",
      mode,
      query,
      limit,
    ] as const,
  gitCommitDiff: (
    viewerContextId: string,
    cwd: string,
    commit: string,
    mode: string,
    path = "",
    previousPath = ""
  ) =>
    [
      "smith",
      "git-commit-diff",
      viewerContextId,
      cwd,
      commit,
      mode,
      path,
      previousPath,
    ] as const,
  ghRepo: (viewerContextId: string, cwd: string) =>
    ["smith", "gh-repo", viewerContextId, cwd] as const,
  ghLabels: (viewerContextId: string, cwd: string) =>
    ["smith", "gh-labels", viewerContextId, cwd] as const,
  ghIssues: (viewerContextId: string, cwd: string) =>
    ["smith", "gh-issues", viewerContextId, cwd] as const,
  ghIssueList: (
    viewerContextId: string,
    cwd: string,
    state: string,
    label: string,
    search: string
  ) =>
    [
      "smith",
      "gh-issues",
      viewerContextId,
      cwd,
      "list",
      state,
      label,
      search,
    ] as const,
  ghIssue: (viewerContextId: string, cwd: string, number: number) =>
    ["smith", "gh-issues", viewerContextId, cwd, "issue", number] as const,
  ghPrs: (viewerContextId: string, cwd: string) =>
    ["smith", "gh-prs", viewerContextId, cwd] as const,
  ghPrList: (
    viewerContextId: string,
    cwd: string,
    filter: string,
    search: string
  ) =>
    ["smith", "gh-prs", viewerContextId, cwd, "list", filter, search] as const,
  ghPr: (viewerContextId: string, cwd: string, number: number) =>
    ["smith", "gh-prs", viewerContextId, cwd, "pr", number] as const,
  ghPrDiff: (viewerContextId: string, cwd: string, number: number) =>
    ["smith", "gh-prs", viewerContextId, cwd, "diff", number] as const,
  ghPrCheckLog: (
    viewerContextId: string,
    cwd: string,
    number: number,
    check: string
  ) => ["smith", "gh-prs", viewerContextId, cwd, "log", number, check] as const,
  ghBranchPrs: (viewerContextId: string, cwd: string, branches: string) =>
    ["smith", "gh-branch-prs", viewerContextId, cwd, branches] as const,
  ghRuns: (viewerContextId: string, cwd: string) =>
    ["smith", "gh-runs", viewerContextId, cwd] as const,
  ghRunList: (viewerContextId: string, cwd: string, branch: string) =>
    ["smith", "gh-runs", viewerContextId, cwd, "list", branch] as const,
  ghRun: (viewerContextId: string, cwd: string, id: number) =>
    ["smith", "gh-runs", viewerContextId, cwd, "run", id] as const,
  // Not under "gh-runs": a job log does not change, so a `github_changed`
  // event does not load it again.
  ghRunLog: (viewerContextId: string, cwd: string, id: number, job: number) =>
    ["smith", "gh-run-logs", viewerContextId, cwd, id, job] as const,
  gitCommitFiles: (viewerContextId: string, cwd: string, commit: string) =>
    ["smith", "git-commit-files", viewerContextId, cwd, commit] as const,
  gitCommitBody: (viewerContextId: string, cwd: string, commit: string) =>
    ["smith", "git-commit-body", viewerContextId, cwd, commit] as const,
  gitAction: (
    viewerContextId: string,
    cwd: string,
    action: "push" | "force-push" | "pull" | "fetch"
  ) => ["smith", "git-action", viewerContextId, cwd, action] as const,
  projectFileTree: (viewerContextId: string, cwd: string) =>
    ["smith", "project-file-tree", viewerContextId, cwd] as const,
  projectFileList: (viewerContextId: string, dir: string) =>
    ["smith", "project-file-list", viewerContextId, dir] as const,
  projectFileRead: (viewerContextId: string, cwd: string, path: string) =>
    ["smith", "project-file-read", viewerContextId, cwd, path] as const,
  agentTree: (viewerContextId: string, agentScopeKey: string) =>
    ["smith", "agent-tree", viewerContextId, agentScopeKey] as const,
  forkableMessages: (viewerContextId: string, agentScopeKey: string) =>
    ["smith", "forkable-messages", viewerContextId, agentScopeKey] as const,
  /** The start of the keys of all that tells about the context of an agent. */
  agentContext: (viewerContextId: string, agentId: string) =>
    ["smith", "agent-context", viewerContextId, agentId] as const,
  providerUsageAll: () => ["smith", "provider-usage"] as const,
  providerUsage: (viewerContextId: string, agentId: string, provider: string) =>
    ["smith", "provider-usage", viewerContextId, agentId, provider] as const,
} as const
