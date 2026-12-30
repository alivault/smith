export type ProjectMoveResult = {
  from: string
  to: string
  documents: number
  tasks: number
  files: Array<string>
  worktrees: Array<{ path: string; ok: boolean; error?: string }>
}

export function projectName(path: string) {
  const parts = path.replace(/\/+$/, "").split("/")
  return parts.at(-1) || path
}

export function moveResultText(result: ProjectMoveResult) {
  const failed = result.worktrees.filter((worktree) => !worktree.ok)
  const repaired = result.worktrees.length - failed.length
  const parts = [`Moved ${projectName(result.from)} to ${result.to}.`]
  if (repaired)
    parts.push(`Repaired ${repaired} worktree${repaired === 1 ? "" : "s"}.`)
  if (failed.length)
    parts.push(
      `Could not repair ${failed.length} worktree${failed.length === 1 ? "" : "s"}: ${failed[0]!.error ?? "unknown error"}`
    )
  return parts.join(" ")
}
